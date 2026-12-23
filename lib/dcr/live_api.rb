# frozen_string_literal: true

require 'json'
require 'uri'
require_relative 'titles'
require_relative 'agent_catalog'
require_relative 'emojis'
require_relative 'github'
require_relative 'github_draft'
require_relative 'github_inbox'
require_relative 'jevmypr'
require_relative 'page'
require_relative 'pr_context'
require_relative 'progress_archive'
require_relative 'review_report'
require_relative 'second_opinion'
require_relative 'settings'
require_relative 'state'

module DCR
  # The JSON routes the served review uses. The HTTP server owns sockets, Host/Origin
  # and token checks; this class only maps a request to a state change and a response.
  class LiveAPI
    POLL_SECONDS = 10 # below the server's per-connection timeout
    BODY_LIMIT = 4 * 1024 * 1024

    # evidence: callable taking the request hash, for attaching a recording to the series.
    # catalog: callable(fresh) listing the agent CLIs here. ask_adversaries: callable(key, id, text)
    # that has the reviewer's adversaries answer a question in the background. jevmypr: the client
    # for the outside verdict, asked only for a repository whose reviewer turned it on.
    # draft: callable(context:, opinions:, voice:, author:, adversaries:, repo:) returning [text, agent],
    # which writes a comment in the reviewer's voice for GitHub. ask_again: callable(key, id, agent) that
    # asks one adversary again, in the background, where it did not answer.
    def initialize(directory, settings: Settings.new, evidence: nil, github: GitHub.new(directory), catalog: nil, ask_adversaries: nil, jevmypr: JevMyPR.new, draft: GitHubDraft.method(:write), titler: nil, ask_again: nil)
      @draft = draft
      @jevmypr = jevmypr
      @state = State.new(directory)
      @settings = settings
      @evidence = evidence
      @github = github
      @catalog = catalog || ->(fresh) { AgentCatalog.list(fresh: fresh) }
      @ask_adversaries = ask_adversaries || method(:question_in_background)
      @ask_again = ask_again || method(:again_in_background)
      @titler = titler || lambda do |text|
        agent = Titles.writer(@state.listener) or raise ArgumentError, 'No agent CLI on this computer can write a title'
        Titles.make(text, agent: agent)
      end
      @titling = {}
      @code_lock = Mutex.new # one at a time: what brings the review to the code, and a fix asked for
    end

    attr_reader :state

    # Saved browser progress and display settings by storage key, for the served page to seed
    # before the review script runs, so the server's copy wins over a stale browser one; a save the
    # browser could not send (marked dcr-unsent:KEY, see LiveTools.progressSync) is kept and sent instead.
    def progress
      carry_forward
      state = @state.read
      blobs = state['blobs'].dup
      # A browser that held a revision before it moved (State#rekey) gets the current copy under the
      # old key too, so the stale one it kept is not taken for progress the server never had.
      (state['moved'] || {}).each do |from, to|
        blobs.keys.select { |name| name == to || name.start_with?("#{to}:") }.each { |name| blobs[from + name.delete_prefix(to)] ||= blobs[name] }
      end
      saved = @settings.read
      blobs[Settings::KEY] = saved unless saved.empty?
      blobs
    end

    # Returns [status, body_hash]. body is a callable returning the raw request body.
    def call(method, path, body)
      uri = URI(path)
      query = URI.decode_www_form(uri.query.to_s).to_h
      key = current(query['key'])
      case [method, uri.path]
      when ['GET', '/api/state'] then [200, snapshot(key)]
      when ['GET', '/api/poll'] then [200, poll(key, Integer(query.fetch('since', '-1')))]
      when ['POST', '/api/state']
        input = json(body)
        merged = @state.save_blob(input['key'], input['blob'], input['base'])
        archive&.save(input['key'], merged)
        [200, {'ok' => true, 'blob' => merged}]
      when ['GET', '/api/emojis'] then [200, {'emojis' => Emojis.list}]
      when ['GET', '/api/settings'] then [200, @settings.read]
      when ['POST', '/api/settings'] then [200, @settings.write(json(body))]
      when ['GET', '/api/lens'] then [200, Lenses.choices(@settings.review_lens, @settings.review_effort)]
      when ['POST', '/api/lens'] then [200, save_lens(json(body))]
      when ['POST', '/api/evidence']
        raise ArgumentError, 'Attaching recordings is not available here' unless @evidence
        [200, @evidence.call(json(body))]
      when ['GET', '/api/preview'] then [200, preview_html(key, query['path'])]
      when ['POST', '/api/preview'] then (input = json(body); [200, {'entry' => @state.request_preview(input['key'], input['path'])}])
      when ['POST', '/api/send'] then send_items(json(body))
      when ['POST', '/api/message'] then message(json(body))
      when ['POST', '/api/title'] then [200, title(json(body))]
      when ['POST', '/api/fix'] then [200, fix(json(body))]
      when ['POST', '/api/closure'] then (input = json(body); [200, {'closed' => @state.closed(input['key'], input['id'].to_s, input['side'].to_s)}])
      when ['GET', '/api/screenshot'] then [200, screenshot(key, query['id'])]
      when ['GET', '/api/sync'] then (look_at_github; [200, stale])
      when ['POST', '/api/sync'] then (input = json(body); [200, @code_lock.synchronize { wait_for_fix; sync(input) }])
      when ['POST', '/api/switch'] then [200, @code_lock.synchronize { wait_for_fix; switch }]
      when ['POST', '/api/risk-ranking'] then (@state.request_risk_ranking(json(body)['key']); [200, {'requested' => true}])
      when ['GET', '/api/adversaries'] then [200, adversaries]
      when ['GET', '/api/agents'] then [200, adversaries.merge('agents' => @catalog.call(query['fresh'] == '1'))]
      when ['POST', '/api/agents'] then [200, save_adversaries(json(body))]
      when ['POST', '/api/verdict'] then [200, verdict(json(body))]
      when ['POST', '/api/opinion/check'] then [200, check_comment(json(body))]
      when ['POST', '/api/opinion/again'] then [200, ask_again(json(body))]
      when ['POST', '/api/finish'] then [200, {'entry' => @state.finish(json(body)['key'])}]
      when ['GET', '/api/github'] then [200, @github.status(key)]
      when ['GET', '/api/github/me'] then [200, @github.me]
      when ['POST', '/api/github/comment'] then github_comment(json(body))
      when ['POST', '/api/github/pending'] then (input = json(body); [200, @state.github_pending(input['key'], input['id'], input['pending'] == true, input['body'])])
      when ['POST', '/api/github/draft'] then [200, github_draft(json(body))]
      when ['POST', '/api/github/delete'] then [200, github_delete(json(body))]
      when ['GET', '/api/github/voice'] then [200, github_voice]
      when ['POST', '/api/github/voice'] then (input = json(body); @settings.save_github_voice(GitHubDraft.own_voice(input['voice']), input['emojis']); [200, github_voice])
      when ['POST', '/api/github/review'] then github_review(json(body))
      when ['GET', '/api/publish'] then [200, publish_check(key, fresh: query['fresh'] == '1')]
      when ['POST', '/api/publish'] then [200, publish(json(body)['key'])]
      else [404, {'error' => 'Not found'}]
      end
    rescue ArgumentError, KeyError, JSON::ParserError, TypeError => error
      [400, {'error' => error.message}]
    rescue GitHub::Error => error
      [502, {'error' => error.message}]
    end

    private

    def adversaries
      @settings.adversary_preferences.merge('author' => @state.listener, 'decided' => @settings.adversaries_decided?,
                                            'extras' => @settings.adversary_list(@state.read['additional_adversaries']))
    end

    def save_adversaries(input)
      if input.key?('extras')
        extras = @settings.adversary_list(input['extras'], strict: true)
        previous = @state.read['additional_adversaries'] || []
        (extras - previous).each do |entry|
          unless entry['agent'] == @state.listener && Agents.distinct?(entry, @state.listener_model)
            raise ArgumentError, 'Choose a different model or effort from the listening agent.'
          end
        end
      end
      @settings.save_adversaries(input['adversaries'], enabled: input.fetch('enabled', true), mains: input.fetch('mains', {}))
      @state.update { |state| state['additional_adversaries'] = extras } if extras && extras != previous
      adversaries
    end

    # With adversaries ticked, they answer what the review's agent was sent, beside it.
    def send_items(input)
      queued = @state.send_items(input['key'], input['items'])
      input['items'].each { |item| @ask_adversaries.call(input['key'], item['id'].to_s, item['text'].to_s) } if input['adversaries'] == true
      [200, {'queued' => queued.length}]
    end

    def message(input)
      message = @state.user_message(input['key'], input['id'], input['body'])
      @ask_adversaries.call(input['key'], input['id'].to_s, SecondOpinion.follow_up(@state.read, input['key'], input['id'].to_s)) if input['adversaries'] == true
      [200, {'message' => message}]
    end

    ASKING_SECONDS = 180 # a request still out after this was lost (the server stopped mid-call)
    RETRY_SECONDS = 120  # JevMyPR takes one call every two minutes

    # The page's one call about JevMyPR: {key}, with enabled: true/false when the reviewer turns it
    # on or off, and again: true for Try again. It is on until the reviewer turns it off for this
    # repository: a diff with no verdict yet is sent, once, in the background; the answer reaches
    # every open page through the poll. Returns where it stands.
    def verdict(input)
      key = input['key']
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      fingerprint = key.split(':')[1].to_s
      repo = manifest['repo'] || Dir.pwd
      @settings.save_jevmypr(repo, input['enabled']) if input.key?('enabled')
      enabled = @settings.jevmypr(repo) != false # on unless the reviewer turned it off for this repository
      saved = @state.read['verdicts'][fingerprint]
      saved = ask_jevmypr(key, fingerprint) if enabled == true && due?(saved, input['again'] == true)
      {'enabled' => enabled, 'host' => @jevmypr.host, 'verdict' => saved}
    end

    def ask_jevmypr(key, fingerprint)
      files = revision_files(key)
      return @state.save_verdict(fingerprint, {'status' => 'error', 'code' => 'no_diff', 'message' => 'This revision has no saved diff to send.', 'at' => Time.now.utc.iso8601}) if files.empty?
      request = JevMyPR.request(files, title: revision(key)&.fetch('title', nil))
      asking = @state.save_verdict(fingerprint, {'status' => 'asking', 'at' => Time.now.utc.iso8601})
      Thread.new do
        @state.save_verdict(fingerprint, @jevmypr.ask(request))
      rescue StandardError => error
        @state.save_verdict(fingerprint, {'status' => 'error', 'code' => 'failed', 'message' => "The verdict could not be asked for: #{error.message[0, 200]}", 'at' => Time.now.utc.iso8601})
      end
      asking
    end

    # Ask when there is nothing yet, when a request was lost, or when an error may be tried again:
    # at once if the reviewer asks (they may have lifted the limit), else after JevMyPR's wait.
    def due?(saved, again)
      return true unless saved
      age = Time.now - Time.parse(saved['at'].to_s)
      return age > ASKING_SECONDS if saved['status'] == 'asking'
      return false unless saved['status'] == 'error'
      again || (saved['retry_at'] ? Time.now >= Time.parse(saved['retry_at']) : age > RETRY_SECONDS)
    rescue ArgumentError
      true
    end

    def revision(key) = Array(manifest['revisions']).find { |entry| entry['number'].to_s == key.split(':').last }

    # The changed files of the revision the key names, from the snapshot its page embeds.
    def revision_files(key)
      page = File.join(File.dirname(@state.path), 'revisions', format('%03d.html', Integer(key.split(':').last, 10)))
      File.file?(page) ? Array(Page.payload(File.read(page)).dig('snapshot', 'files')) : []
    rescue StandardError
      []
    end

    # The reviewer's own comment gets a short title, written in the background by an agent from the
    # whole message: {key, id, text}. Says where it stands; the title reaches the page through the poll.
    # Each comment is tried once per server, so a failing CLI is not asked again on every page load.
    def title(input)
      key, id, text = input['key'].to_s, input['id'].to_s, input['text'].to_s.strip
      raise ArgumentError, 'Invalid review key' unless key.match?(State::KEY)
      raise ArgumentError, 'Nothing to title' if text.empty?
      existing = @state.read.dig('threads', key, id, 'title')
      return {'title' => existing} if existing
      return {'titling' => @titling[[key, id]]} if @titling.key?([key, id])
      @titling[[key, id]] = 'working'
      Thread.new do
        @state.set_title(key, id, @titler.call(text[0, 4000]), keep: true)
        @titling[[key, id]] = 'done'
      rescue StandardError => error
        @titling[[key, id]] = 'failed'
        warn "No title for #{id}: #{error.message}"
      end
      {'titling' => 'working'}
    end

    def check_comment(input)
      key, id = input['key'].to_s, input['id'].to_s
      raise ArgumentError, 'Invalid review key' unless key.match?(State::KEY)
      started = SecondOpinion.run(series_dir: File.dirname(@state.path), key: key, comment_ids: [id],
                                  author: @state.listener, settings: @settings, initial: true, background: true)
      raise ArgumentError, 'This comment has already been checked or has no eligible adversaries.' if started.empty?
      {'started' => true}
    end

    # The reviewer asked an adversary that did not answer to try again. The thread shows it reading at
    # once; its answer, or why it failed again, arrives as the first one would have.
    def ask_again(input)
      key, id, agent = input['key'].to_s, input['id'].to_s, Agents.check(input['agent'])
      raise ArgumentError, 'Invalid review key' unless key.match?(State::KEY)
      thread = SecondOpinion.askable_again(@state.read, key, id, agent)
      # Awaited at once, in the role it had, so the next poll already shows it at work.
      lead = thread['adversary'] == agent
      @state.await_opinions(key, id, lead ? agent : nil, lead ? [] : [agent])
      @ask_again.call(key, id, agent)
      {'asked' => agent}
    end

    def again_in_background(key, id, agent)
      Thread.new do
        SecondOpinion.ask_again(series_dir: File.dirname(@state.path), key: key, id: id, agent: agent)
      rescue StandardError => error
        @state.opinion_failed(key, id, agent, error.message) if error.is_a?(ArgumentError)
        warn "#{Agents.name(agent)} could not be asked again about #{id}: #{error.message}"
      end
    end

    def question_in_background(key, id, text)
      Thread.new do
        SecondOpinion.question(state: @state, key: key, id: id, text: text, author: @state.listener, repo: manifest['repo'] || Dir.pwd)
      rescue StandardError => error
        warn "Adversaries could not be asked about #{id}: #{error.message}"
      end
    end

    # Deletes on GitHub first; only then does the review forget it was posted. Already gone there is fine.
    def github_delete(input)
      key, id = input['key'], input['id'].to_s
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      posted = @state.read.dig('github', key, 'posted', id) or raise ArgumentError, 'That comment is not on GitHub from this review.'
      result = @github.delete(key, posted)
      @state.github_unposted(key, id).slice('pending', 'posted', 'bodies').merge(result)
    end

    def github_voice = {'voice' => voice, 'custom' => !GitHubDraft.own_voice(@settings.github_voice).nil?, 'emojis' => emojis}

    def voice = GitHubDraft.own_voice(@settings.github_voice) || GitHubDraft::DEFAULT_VOICE

    def emojis = @settings.github_emojis || GitHubDraft::DEFAULT_EMOJIS

    # Whether the review is of the reviewer's own pull request: its author (from the kept read of it,
    # else the posting check) is who the GitHub CLI is signed in as. Kept once both are known; while
    # either is unknown it is not, and comments are written to the author as before.
    def own_pull?(key)
      (@own_pulls ||= {}).fetch(key) do
        author = PRContext.stored(File.dirname(@state.path))&.dig('context', 'author', 'login') || @github.status(key)['author'] or return false
        login = @github.me['login'] or return false
        @own_pulls[key] = login.casecmp?(author)
      end
    end

    # The preview asks for a comment in the reviewer's voice: an agent writes it in the background,
    # from what the page sends (the comment with its code and conversation) and the opinions kept
    # beside the thread. Every open page sees it arrive through the poll.
    def github_draft(input)
      key, id, context = input.values_at('key', 'id', 'context')
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      # A teammate's comment from GitHub: what is written is the reader's reply to them.
      reply_to = input['reply_to'].to_s[/\A[A-Za-z0-9-]{1,39}\z/]
      raise ArgumentError, 'Nothing to rewrite' unless context.is_a?(String) && !context.strip.empty? && context.length <= 200_000
      opinions = (@state.read.dig('threads', key, id.to_s, 'opinions') || {}).filter_map { |agent, opinion| {'agent' => agent, 'body' => opinion['body'], 'verdict' => opinion['verdict']}.compact if opinion['body'] }
      voice, emojis, own = self.voice, self.emojis, own_pull?(key)
      written_under = GitHubDraft.version(voice, emojis, own: own)
      kept = PRContext.stored(File.dirname(@state.path))
      started = @state.github_draft(key, id, {'status' => 'writing'})
      # The agent that ran the review: the one listening now, else the one the comment is credited to.
      author = @state.listener || (input['author'].to_s if input['author'].to_s.match?(Agents::SLUG))
      adversaries, repo = @settings.adversaries, manifest['repo'] || Dir.pwd
      Thread.new do
        # A reply on their own pull request still answers the teammate; only a new comment is a note.
        text, agent = @draft.call(context: context, opinions: opinions, voice: voice, emojis: emojis, author: author, adversaries: adversaries, repo: repo, reply_to: reply_to, own: own && !reply_to)
        text = GitHubDraft.link_issues(text, GitHubDraft.linear_teams(context, kept && JSON.generate(kept)))
        @state.github_draft(key, id, {'status' => 'ready', 'body' => text, 'agent' => agent, 'voice' => written_under})
      rescue StandardError => error
        @state.github_draft(key, id, {'status' => 'failed', 'error' => error.message[0, 300]})
      end
      started
    end

    # Posting the same comment twice (a double click, a second device) returns the first post.
    def github_comment(input)
      key, item = input['key'], input['item']
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      raise ArgumentError, 'Expected a comment' unless item.is_a?(Hash)
      done = @state.read.dig('github', key, 'posted', item['id'].to_s)
      return [200, {'posted' => {item['id'] => done}}] if done
      entry = @state.github_posted(key, {item['id'] => reply_to(item['id']) ? @github.reply(key, reply_to(item['id']), item['body']) : @github.comment(key, item)})
      [200, {'posted' => {item['id'] => entry['posted'][item['id']]}}]
    end

    def github_review(input)
      key = input['key']
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      posted = @state.read.dig('github', key, 'posted') || {}
      items = Array(input['items']).reject { |item| item.is_a?(Hash) && posted.key?(item['id'].to_s) }
      # Answers to a teammate's thread on lines go under it, as replies: a review cannot hold them.
      replies, items = items.partition { |item| item.is_a?(Hash) && reply_to(item['id']) }
      answered = replies.to_h { |item| [item['id'], @github.reply(key, reply_to(item['id']), item['body'])] }
      @state.github_posted(key, answered) if answered.any?
      report = finish_report(key)
      result = items.empty? && input['event'] == 'COMMENT' && input['body'].to_s.strip.empty? ? {'comments' => {}} : @github.review(key, input['event'].to_s, input['body'], items, report: report)
      entry = @state.github_posted(key, result['comments'], review: result['url'] && {'url' => result['url'], 'event' => result['event']})
      published = result['report'] && @state.github_report(key, result['report'].merge('body' => report['body']))
      [200, {'posted' => entry['posted'].slice(*result['comments'].keys, *answered.keys), 'review' => result['url'] || answered.values.first&.dig('url'), 'report' => published}.compact]
    end

    # Finishing the GitHub review publishes too: the report goes in it when the review is ready to
    # publish and none was published yet. Whatever stops that, the reader's review still goes.
    def finish_report(key)
      check = publish_check(key)
      return unless check['ready'] && !check['published']
      {'body' => check['markdown'], 'description' => ReviewReport.description(check['facts'])}
    rescue StandardError
      nil
    end

    # The GitHub comment a thread answers on its lines: a teammate's comment the review took in (gh-<id>).
    def reply_to(id) = id.to_s[/\Agh-(\d+)\z/, 1]

    # What people said on the pull request since the last look joins the review, in the background,
    # at most once a minute: the page asks whenever the reader comes back to it, as for a newer push.
    def look_at_github
      @inbox_lock ||= Mutex.new
      @inbox_lock.synchronize do
        return if @inbox_thread&.alive? || (@inbox_at && Time.now - @inbox_at < REMOTE_SECONDS)
        @inbox_at = Time.now
        @inbox_thread = Thread.new { take_from_github }
      end
    end

    def take_from_github
      key, snapshot, review, state = ReviewReport.latest(File.dirname(@state.path))
      conversation = @github.conversation(key)
      known = (Array(review['comments']) + Array(state.dig('comments', key))).map { |comment| comment['id'] }
      plan = GitHubInbox.plan(conversation, snapshot, key, state, known, me: @github.me['login'], avatar: @github.method(:avatar))
      asked = @state.github_arrived(key, **plan)
      asked.each { |id| @ask_adversaries.call(key, id, SecondOpinion.follow_up(@state.read, key, id)) }
    rescue StandardError => error # it runs on its own: whatever GitHub answers, the review goes on
      warn "GitHub comments could not be read: #{error.message}" unless error.message.include?('no verified GitHub pull request') || error.message.include?('not saved')
    end

    # What publishing the review to its pull request waits on, in the order the reader does it:
    # the files that need them read, every comment settled, and the reviewed code being the pull
    # request's as pushed. With the report it would post and the last one posted.
    # fresh: ask GitHub again now, after the reader pushed.
    def publish_check(key, fresh: false)
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      latest, snapshot, review, state = ReviewReport.latest(File.dirname(@state.path))
      raise ArgumentError, 'This page shows an earlier revision. Open the latest one to publish it.' unless latest == key
      state['verdicts'] = {} if @settings.jevmypr(manifest['repo'] || Dir.pwd) == false # turned off: every file needs the reader, as the page counts
      facts = ReviewReport.facts(snapshot, review, state, key)
      steps = [{'id' => 'files', 'done' => facts['left'].empty?, 'left' => facts['left']},
               {'id' => 'comments', 'done' => facts['open'].empty?, 'open' => facts['open']},
               code_check(key, fresh).merge('id' => 'code')]
      {'ready' => steps.all? { |step| step['done'] }, 'steps' => steps, 'facts' => facts,
       'markdown' => ReviewReport.markdown(facts, login: @github.me['login']), 'published' => state.dig('github', key, 'report')}
    end

    # Publishing checks everything again, and posts only a review that is ready.
    def publish(key)
      check = publish_check(key)
      waiting = check['steps'].reject { |step| step['done'] }.map { |step| step['text'] || {'files' => 'Some files still need you.', 'comments' => 'Some comments are still open.'}[step['id']] }
      raise ArgumentError, "Not ready to publish. #{waiting.join(' ')}" unless check['ready']
      published = @github.publish(key, check['markdown'], ReviewReport.description(check['facts']), check['published'])
      check.merge('published' => @state.github_report(key, published.merge('body' => check['markdown'])))
    end

    # Whether the review shows the pull request as pushed: {'done' => true} or what to do first,
    # as kind (error, open, switch, update, push) and a sentence.
    def code_check(key, fresh)
      require_relative '../../scripts/series'
      moved = begin
        ReviewSeries.stale(repo: manifest.fetch('repo'), name: manifest.fetch('name'))
      rescue ArgumentError, KeyError => error
        return {'done' => false, 'kind' => 'error', 'text' => error.message}
      end
      unless moved['pr'] && !moved['unlinked']
        pull = branch_pull(wait: 6)['pull']
        return pull ? {'done' => false, 'kind' => 'switch', 'pull' => pull, 'text' => "Switch the review to pull request ##{pull['number']}."}
                    : {'done' => false, 'kind' => 'open', 'text' => 'Push your branch and open a pull request on GitHub.'}
      end
      remote = remote_status(wait: fresh ? 12 : 6, fresh: fresh)
      return {'done' => false, 'kind' => 'error', 'text' => remote['remote_error']} if remote['remote_error']
      return {'done' => false, 'kind' => 'update', 'text' => 'The pull request has a newer push. Update the review to it.'} if remote['remote']
      github = @github.status(key)
      return {'done' => false, 'kind' => 'error', 'text' => github['reason']} unless github['ready']
      local = Array(github['unpushed']).length + moved['changed'].to_i
      return {'done' => false, 'kind' => 'push', 'text' => 'Your checkout has changes that are not on the pull request. Commit and push them, then Update.'} if local.positive?
      {'done' => true, 'repo' => github['repo'], 'number' => github['number'], 'url' => github['url']}
    end

    # Whether the code moved on since the review's latest revision. A series that cannot be
    # updated from the page (a pull request's, another branch) says why instead.
    # remote: on a pull request's review, what a newer push changes, as GitHub has it.
    def stale
      require_relative '../../scripts/series'
      result = ReviewSeries.stale(repo: manifest.fetch('repo'), name: manifest.fetch('name'))
      return result.merge(remote_status(wait: 6)) if result['pr'] && !result['unlinked']
      # One that does not say which pull request it is, is offered its branch's, as a checkout's is.
      found = branch_pull(wait: 6)
      (found['pull'] ? result.except('pr') : result).merge(found)
    rescue ArgumentError, KeyError => error
      {'unavailable' => error.message}
    end

    # A review of the checkout, whose branch has a pull request now: {'pull' => {number, url,
    # title}}, which the page offers to switch to. Asked of GitHub at most once a minute, in the
    # background; {} when there is none, GitHub could not be asked, or there is no answer yet.
    def branch_pull(wait:)
      @pull_lock ||= Mutex.new
      thread = @pull_lock.synchronize do
        stale = @pull.nil? || Time.now - @pull[:at] > REMOTE_SECONDS
        @pull_thread = Thread.new { ask_branch_pull } if stale && !@pull_thread&.alive?
        @pull_thread
      end
      thread&.join(wait) if @pull.nil?
      @pull_lock.synchronize { @pull ? @pull[:value] : {} }
    end

    def ask_branch_pull
      pull = (@github.branch_pull(manifest.fetch('repo'), manifest.fetch('branch')) rescue nil)
      value = pull ? {'pull' => pull.slice('number', 'url', 'title')} : {}
      @pull_lock.synchronize { @pull = {at: Time.now, value: value} }
    end

    # Switch to the pull request: the review becomes the branch's pull request's, asked of GitHub
    # now, and the listening agent is handed what that changed.
    def switch
      require_relative '../../scripts/series'
      repo, name = manifest.fetch('repo'), manifest.fetch('name')
      pull = @github.branch_pull(repo, manifest.fetch('branch')) or raise ArgumentError, 'This branch has no open pull request on GitHub yet.'
      result = ReviewSeries.switch(repo: repo, name: name, pull: pull)
      [result['pull_request'], result].compact.each { |saved| @state.code_updated(saved['key'], ReviewSeries.sync_brief(saved)) if saved['status'] == 'updated' && Array(saved['unreviewed']).any? }
      @pull_lock&.synchronize { @pull = nil }
      @remote_lock&.synchronize { @remote = nil }
      result.slice('status', 'revision', 'summary', 'followed').merge('pull' => pull.slice('number', 'url'))
    end

    REMOTE_SECONDS = 60

    # GitHub is asked at most once a minute, in the background: a fetch can outlast a request.
    # {'remote' => {head, changed}} when the pull request has a newer push, {'remote_error' =>
    # why} when GitHub could not be asked, {} when there is nothing new or no answer yet.
    def remote_status(wait:, fresh: false)
      @remote_lock ||= Mutex.new
      thread = @remote_lock.synchronize do
        stale = fresh || @remote.nil? || Time.now - @remote[:at] > REMOTE_SECONDS
        @remote_thread = Thread.new { ask_remote } if stale && !@remote_thread&.alive?
        @remote_thread
      end
      thread&.join(wait) if fresh || @remote.nil?
      @remote_lock.synchronize { fresh && thread&.alive? ? {'remote_pending' => true} : @remote ? @remote[:value] : {} }
    end

    def ask_remote
      repo, name = manifest.fetch('repo'), manifest.fetch('name')
      pull = @github.pushed(repo)
      newer = ReviewSeries.pushed(repo: repo, name: name, head: pull['head'], base: pull['base'])
      newer = nil if newer && adopt_push(newer, pull)
      value = newer ? {'remote' => newer.merge('base' => pull['base'])} : {'remote_head' => pull.slice('head', 'base')}
      @remote_lock.synchronize { @remote = {at: Time.now, value: value} }
    rescue StandardError => error
      @remote_lock.synchronize { @remote = {at: Time.now, value: {'remote_error' => error.message}} }
    end

    # The reader pushed the code the review shows, which followed the checkout (a fix applied from
    # the page, then pushed): the review takes that push as its own, in the same revision, so it
    # is on the pull request again with nothing to update. A push with other code is still offered.
    def adopt_push(newer, pull)
      return false unless newer['changed'].to_i.zero? && manifest['follows'] == 'checkout'
      update_review(false, head: pull['head'], base: pull['base'])
      true
    end

    # Fix this, Apply this or Act on this on a comment: the agent is handed it as a task that
    # changes code. The fix is to show as a revision of its own, so the review is first brought to
    # the code as it is (Fixes.prepare); the reader asked for a change in their checkout and is not
    # asked again. A comment whose lines that update changed is outdated, and is not fixed.
    # While a fix runs or waits, this one is queued instead, and nothing is updated: the checkout
    # may hold half of the running one. Any number can be asked for at once.
    def fix(input)
      require_relative 'fixes'
      @code_lock.synchronize do
        key, id, said = current(input['key']), input['id'].to_s, {'followed' => false}
        if (newest = newest_key(key))
          # Asked on a page that still shows an earlier revision, such as the one before the last fix.
          comment = comment_on(newest, id) or raise ArgumentError, 'This comment is not in the latest revision of the review. Open that one to have it changed.'
          key = newest
          said['revision'] = latest_revision
          return said.merge('outdated' => true) if comment['outdated']
        end
        queue = @state.fixing?(key)
        unless queue
          prepared = Fixes.prepare(@state, manifest)
          said.merge!(prepared.slice('followed', 'revision'))
          return said.merge('outdated' => true) if Array(prepared['outdated']).include?(id)
          key = prepared['key'] || key
        end
        asked = @state.request_fix(key, id, input['text'].to_s, ask: input.fetch('ask', 'fix'), note: input['note'], queue: queue)
        said.merge('entry' => asked.slice('state', 'at', 'place'))
      end
    end

    # The latest revision's key when the one given is of an earlier revision, else nil.
    def newest_key(key)
      last = manifest['revisions']&.max_by { |revision| revision['number'] } or return
      newest = State.review_key(last['fingerprint'], manifest['name'], last['number'])
      newest if newest != key && key.to_s.split(':').last.to_i < last['number']
    end

    def comment_on(key, id)
      directory = File.dirname(@state.path)
      review = ReviewSeries.latest(directory, manifest)['review']
      (ReviewSeries.with_posted(directory, manifest, review) + Array(@state.read.dig('blobs', key, 'personalComments'))).find { |comment| comment['id'] == id }
    end

    # The checkout holds half of a fix while the agent makes it, so the review is not updated from
    # it: the agent does that when the fix is done.
    def wait_for_fix
      last = manifest['revisions']&.max_by { |revision| revision['number'] } or return
      busy = @state.editing(State.review_key(last['fingerprint'], manifest['name'], last['number']))
      raise ArgumentError, 'Your agent is changing the code for a comment. The review updates by itself when it is done.' if busy
    end

    # The reader's Update: the next revision shows the code as it is, and the listening agent is
    # handed what changed so it can comment on it.
    # follow: the reader chose Follow my checkout for a pull request's review.
    # from 'pr': the next revision shows the pull request as pushed now, asked of GitHub.
    def sync(input)
      return update_review(input['follow'] == true).slice('status', 'revision', 'summary') unless input['from'] == 'pr'
      asked = remote_status(wait: 12, fresh: true)
      raise ArgumentError, 'Still fetching the pull request from GitHub. Try again in a moment.' if asked['remote_pending']
      raise ArgumentError, asked['remote_error'] if asked['remote_error']
      pull = asked['remote'] || asked['remote_head']
      result = update_review(false, head: pull['head'], base: pull['base'])
      @remote_lock.synchronize { @remote = nil }
      result.slice('status', 'revision', 'summary')
    end

    def update_review(follow, head: nil, base: nil)
      require_relative '../../scripts/series'
      result = ReviewSeries.sync(repo: manifest.fetch('repo'), name: manifest.fetch('name'), follow: follow, head: head, base: base)
      @state.code_updated(result['key'], ReviewSeries.sync_brief(result)) if result['status'] == 'updated' && result['unreviewed'].any?
      result
    end

    # The page's lens choice: a lens, a level for the delegated ones, or both.
    def save_lens(input)
      @settings.save_review_lens(input['id']) if input.key?('id')
      @settings.save_review_effort(input['effort']) if input.key?('effort')
      Lenses.choices(@settings.review_lens, @settings.review_effort)
    end

    def manifest
      path = File.join(File.dirname(@state.path), 'manifest.json')
      File.file?(path) ? JSON.parse(File.read(path)) : {}
    rescue JSON::ParserError
      {}
    end

    # Progress the served page starts from, for every revision that has none yet: a same-code
    # revision takes its predecessor's; then what the archive kept (the series folder may have
    # been made again); then a revision of changed code keeps the viewed files whose diff is the same.
    def carry_forward
      data = manifest
      return unless data['name'] && data['revisions']
      @state.carry_forward(data['name'], data['revisions'])
      revisions = data['revisions'].sort_by { |revision| revision['number'] }
      key = ->(revision) { State.review_key(revision['fingerprint'], data['name'], revision['number']) }
      blobs = @state.read['blobs']
      revisions.each { |revision| @state.seed_blob(key.call(revision), archive.find(key.call(revision))) unless blobs[key.call(revision)] } if archive
      revisions.each_cons(2) do |old, new|
        blobs = @state.read['blobs']
        next if blobs[key.call(new)] || old['fingerprint'] == new['fingerprint'] || Array(blobs.dig(key.call(old), 'viewedFiles')).empty?
        kept = unchanged_files(old['number'], new['number']) & blobs.dig(key.call(old), 'viewedFiles')
        @state.seed_blob(key.call(new), {'viewedFiles' => kept}) # even none: checked once, not on every load
      end
    end

    # Paths whose diff is the same in both revisions, from the snapshots their pages embed.
    def unchanged_files(old_number, new_number)
      diffs = [old_number, new_number].map do |number|
        page = File.join(File.dirname(@state.path), 'revisions', format('%03d.html', number))
        return [] unless File.file?(page)
        Array(Page.payload(File.read(page)).dig('snapshot', 'files')).to_h { |file| [file['path'], Array(file['hunks']).map { |hunk| hunk['patch'] }] }
      end
      diffs[0].select { |path, patches| diffs[1][path] == patches }.keys
    rescue StandardError
      []
    end

    # The reviewer's progress for this series, kept outside the worktree too.
    def archive
      return @archive if defined?(@archive)
      data = manifest
      @archive = data['repo'] && data['name'] ? ProgressArchive.new(data['repo'], data['name']) : nil
    end

    # Statuses only: the markup of a ready preview is fetched once, on its own.
    def preview_status(previews)
      (previews || {}).transform_values { |preview| preview.reject { |name, _| name == 'html' } }
    end

    def preview_html(key, path)
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      preview = @state.read.dig('previews', key, path.to_s)
      raise ArgumentError, 'No ready preview for that template' unless preview && preview['status'] == 'ready'
      {'html' => preview['html'], 'ready_at' => preview['ready_at']}
    end

    # A posted screenshot's image, fetched once on its own like a preview's markup.
    def screenshot(key, id)
      require_relative '../../scripts/screenshots'
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      record = Array(@state.read.dig('screenshots', key)).find { |shot| shot['id'] == id.to_s }
      uri = record && ReviewScreenshots.data_uri(File.dirname(@state.path), record)
      raise ArgumentError, 'No such screenshot' unless uri
      {'data_uri' => uri}
    end

    def json(body)
      value = JSON.parse(body.call)
      raise ArgumentError, 'Expected a JSON object' unless value.is_a?(Hash)
      value.key?('key') ? value.merge('key' => current(value['key'])) : value
    end

    # Where a page's review key is now. A revision saved again under another commit moves everything
    # to a new key (State#rekey); a page opened before that still asks with the old one, and must read
    # and write where its threads went, or a sent comment looks unsent and its answer never shows.
    def current(key) = key.is_a?(String) && key.match?(State::KEY) ? @state.current(@state.read, key) : key

    def snapshot(key)
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(State::KEY)
      state = @state.read
      key = @state.current(state, key) # a long poll that began before the revision moved
      {'rev' => state['rev'], 'threads' => threads(state, key), 'github' => (state['github'][key] || {}).merge('voice' => GitHubDraft.version(voice, emojis, own: own_pull?(key))), 'comments' => state['comments'][key] || [], 'screenshots' => Array(state['screenshots'][key]).map { |shot| shot.except('file') }, 'no_screenshots' => state['no_screenshots'][key], 'risk_ranking' => state['risk_rankings'][key], 'verdict' => state['verdicts'][key.split(':')[1].to_s],'previews' => preview_status(state['previews'][key]), 'latest_revision' => latest_revision, 'latest_save' => latest_save, 'listening' => @state.listening?, 'agent' => @state.listener, 'agent_model' => @state.listener_model,
       'pending' => state['outbox'].count { |entry| entry['seq'] > state['acked'] && entry['key'] == key }}
    end

    # The conversations a page shows. A fix is saved as a new revision and goes on there, so a page
    # still open on an earlier one shows what became of its fixes from the latest, not where they
    # stood when that revision was left.
    def threads(state, key)
      shown = state['threads'][key] || {}
      latest = state['threads'][newest_key(key)] or return shown
      shown.to_h do |id, thread|
        now = latest[id]
        next [id, thread] unless now && now['fix']
        said = Array(thread['messages'])
        news = Array(now['messages']).reject { |message| said.any? { |old| old['id'] == message['id'] } }
        [id, now.merge('messages' => said + news)]
      end
    end

    # The newest saved revision number, so an open page can offer it after the agent publishes one.
    def latest_revision = manifest['revisions']&.map { |revision| revision['number'] }&.max

    # How many times that revision was saved into since (the full review, QA, previews): the page
    # it shows is then newer than an open one, under the same number.
    def latest_save = Array(manifest['revisions']&.max_by { |revision| revision['number'] }&.dig('saves')).length

    # Long poll: answers as soon as anything changes, or with the unchanged state after a
    # window so a hidden tab's throttled timers do not matter.
    def poll(key, since)
      deadline = Time.now + POLL_SECONDS
      last_latest = [latest_revision, latest_save]
      last_listening = [@state.listening?, @state.listener, @state.listener_model]
      loop do
        current = snapshot(key)
        return current if current['rev'] != since || current.values_at('latest_revision', 'latest_save') != last_latest || current.values_at('listening', 'agent', 'agent_model') != last_listening || Time.now >= deadline
        sleep 0.4
      end
    end
  end
end
