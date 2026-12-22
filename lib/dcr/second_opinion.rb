# frozen_string_literal: true

require_relative 'agent_catalog'
require_relative 'agents'
require_relative 'pr_context'
require_relative 'settings'
require_relative 'state'

module DCR
  # The reviewer's adversaries (Settings#adversaries) at work. On a comment the review's agent posted,
  # the first checks it and answers in the comment's conversation, the others give a short opinion
  # beside it; each gets the same compact question: what the change is for, the code, the comment,
  # and what was already said near it on the pull request, from the review's kept read (`dcr context
  # --name`, never fetched per question), with agent session links and secrets removed.
  # On a question the reviewer asks with adversaries ticked, every one answers it beside the
  # review's agent, on its own: a short answer, then details. Once the review's agent has answered
  # too, one of them (the judge) says how far each answer agrees with it, without knowing whose is whose.
  module SecondOpinion
    module_function

    CONTEXT_LINES = 4 # unchanged lines shown around the commented range
    VERDICT = /\A\W*(agree|partly agree|partially agree|mostly agree|disagree)\b[\s.:*_]*/i # not past the word's own punctuation: the reasons may start with code
    # `Answer:` opens the short answer, wherever an agent's narration ends ("I'll check the cache.Answer: Yes").
    ANSWER = /(?:\A|[\n.!?:])[ \t*_#]*answer[*_]*:[*_]*[ \t]*/i
    DETAILS = /^[ \t*_#]*details[*_]*:[*_]*[ \t]*\n?/i
    PATIENCE = 600 # seconds the judge waits for the review's agent to answer the question
    JUDGED = 1500 # characters of an answer the judge reads

    def prompt(asked:, author:, context:, code:, comment:, adversary:, said: nil)
      role = adversary ? 'You are the second reviewer. Check whether this comment is right, and say what it gets wrong or misses. Be fair: agree when it is right.' : 'Give a quick second opinion on this comment.'
      <<~TEXT
        #{role}

        #{Agents.name(author)} left this comment while reviewing a code change. You are #{Agents.name(asked)}.

        How to answer:
        - Start with your verdict on its own line: Agree, Mostly agree, Partly agree or Disagree. Pick it by what should happen to the comment:
          - Agree: it is right as written; act on it as it is.
          - Mostly agree: its main point is right and worth acting on, but a detail is off (the fix, its scope, the wording or how serious it is). Say what to change.
          - Partly agree: some of it holds, but its main point is wrong, unproven or not worth acting on now.
          - Disagree: its main point is wrong.
          A caveat that does not change what to do is Agree or Mostly agree, never Partly agree.
        - Check first, without writing. Your reply is only the verdict and its reasons: write nothing before the word, and never say what you are about to do, are checking or have looked at.
        - Always give the word, also when you could not check everything; then say what you could not check.
        - Then 2 to 4 short sentences in plain, simple words. No jargon you do not need, no long words.
        - Talk about this code only. Name the file and line when it helps.
        - If you would change the comment, say how in one sentence.
        - You may read files in this repository to check. Do not change anything.
        - You may search the web for what this repository cannot tell you, such as how a library or an API behaves; the code here decides.

        What the change is about:
        #{context.to_s.strip.empty? ? '(not given)' : context.strip}
        #{"\n#{said}\nWhat the author answered, deferred to another pull request or left for a later step is part of the plan: do not count it against this change, but say so when the comment misses it.\n" if said}
        The code (#{code[:where]}):
        ```#{code[:language]}
        #{code[:lines]}
        ```

        #{Agents.name(author)}'s comment (#{comment['label']}, #{comment['decoration']}):
        #{comment['subject']}
        #{comment['discussion'].to_s.strip}
      TEXT
    end

    # The commented lines with a few around them, numbered on the comment's side.
    def code(snapshot, comment)
      file = snapshot.fetch('files').find { |entry| entry['hunks'].any? { |hunk| hunk['id'] == comment['hunk'] } }
      raise ArgumentError, "No captured code for comment #{comment['id']}" unless file
      hunk = file['hunks'].find { |entry| entry['id'] == comment['hunk'] }
      side = comment['side']
      first, last = comment.values_at('start', 'end')
      rows = (hunk['rows'] || DynamicReviews.diff_rows(hunk))['unified'].select { |row| row[side] }
      shown = rows.select { |row| row[side].between?(first - CONTEXT_LINES, last + CONTEXT_LINES) }
      width = shown.map { |row| row[side].to_s.length }.max.to_i
      marks = {'add' => '+', 'del' => '-', 'context' => ' '}
      lines = shown.map { |row| "#{row[side].to_s.rjust(width)} #{marks[row['kind']]}#{row[side].between?(first, last) ? '>' : ' '} #{row['text']}" }.join("\n")
      range = first == last ? "line #{first}" : "lines #{first}-#{last}"
      {where: "#{file['path']}, #{side == 'new' ? 'after' : 'before'} the change, #{range}; > marks the commented lines", language: language(file['path']), lines: lines}
    end

    # What was already said near a comment on its pull request (PRContext.brief), from the review's
    # kept read, or nil: no read kept, no pull request, or anything else that fails stays silent.
    def already_said(series_dir, snapshot, comment)
      kept = PRContext.stored(series_dir) or return
      where = comment && (comment['outdated'] || comment)
      path = comment && (comment.dig('outdated', 'path') || snapshot && snapshot['files'].find { |file| file['hunks'].any? { |hunk| hunk['id'] == comment['hunk'] } }&.fetch('path'))
      PRContext.brief(kept, path: path, lines: where && where['start'] && (where['start']..(where['end'] || where['start'])))
    rescue StandardError
      nil
    end

    def language(path) = {'.rb' => 'ruby', '.erb' => 'erb', '.js' => 'javascript', '.ts' => 'typescript', '.py' => 'python', '.go' => 'go', '.css' => 'css', '.sql' => 'sql', '.yml' => 'yaml', '.yaml' => 'yaml'}.fetch(File.extname(path.to_s), '')

    # A verdict that ends a sentence of narration ("I'll check the cache.Agree") or stands on its own line.
    LATE_VERDICT = /(?:[.!?:]|\n)[ \t*_]*(agree|partly agree|partially agree|mostly agree|disagree)[.!*_]*[ \t]*(?:\n|\z)/i

    # [verdict, body without the verdict line]. verdict is agree, mostly, partly or disagree, or nil.
    # Anything an agent narrated before its verdict ("I'll check how...") is dropped with it.
    def verdict(answer)
      text = tidy(answer)
      match = text.match(VERDICT) || text.match(LATE_VERDICT) or return [nil, text]
      word = match[1].downcase
      rest = text[match.end(0)..].to_s.strip
      [stance(word), rest.empty? ? text : rest]
    end

    # The stored verdict of a word an agent wrote: agree, mostly, partly or disagree.
    def stance(word) = {'agree' => 'agree', 'mostly agree' => 'mostly', 'disagree' => 'disagree'}.fetch(word.downcase, 'partly')

    # Local links (a file on this computer) read as code; the page links only to the web.
    def tidy(answer) = answer.to_s.gsub(/\[([^\]\n]+)\]\((?!https?:)[^)\s]+\)/) { "`#{Regexp.last_match(1).delete('`')}`" }.strip

    # Resolve each check against the writer of that comment or outcome. The listener may
    # already have changed by the time the background process starts.
    def panel(state, author, identity = nil, adversaries: nil, settings: Settings.new)
      return Agents.panel(author, adversaries) if adversaries
      preferences = settings.adversary_preferences
      return [] unless preferences['enabled']
      extra = settings.adversary_list(state.read['additional_adversaries']).find { |entry| entry['agent'] == author }
      identity = state.listener_model if !identity&.dig('model') && author == state.listener
      Agents.panel(author, preferences['adversaries'], main: preferences['mains'][author], extra: extra, identity: identity)
    end

    # A worker may start after the page moves to a different revision.
    def revision(series_dir, history, key)
      entry = key ? history['revisions'].find { |item| item['number'].to_s == key.split(':').last } : history['revisions'].last
      raise ArgumentError, 'Unknown review revision' unless entry
      current = State.review_key(entry['fingerprint'], history['name'], entry['number'])
      raise ArgumentError, 'Unknown review key' if key && key != current
      [current, DynamicReviews.extract(ReviewSeries.revision_path(series_dir, entry['number']))]
    end

    # Asks the panel about each comment and posts every answer as it arrives. Returns what happened,
    # per comment and agent, for the terminal.
    # only, failed: one agent asked again (ask_again), and what went wrong the last time.
    # Initial checks, automatic or requested in the page, claim the thread before starting.
    def run(series_dir:, comment_ids:, author:, context: nil, repo: nil, ask: Agents.method(:ask), adversaries: nil,
            only: nil, failed: nil, key: nil, initial: false, background: false, settings: Settings.new)
      require_relative '../../scripts/series'
      history = ReviewSeries.manifest(series_dir)
      state = State.new(series_dir)
      key, payload = revision(series_dir, history, key && state.current(state.read, key))
      posted = (state.read.dig('comments', key) || []) + Array(payload.dig('review', 'comments'))
      context ||= [payload.dig('review', 'title'), payload.dig('review', 'summary')].compact.join('. ')[0, 600]
      repo ||= history['repo']
      comment_ids.filter_map do |id|
        comment = posted.find { |candidate| candidate['id'] == id } or raise ArgumentError, "No comment #{id} in this review"
        next if initial && (comment['author'] || comment['outdated'])
        writer = comment['agent'] || author
        panel = panel(state, writer, comment, adversaries: adversaries, settings: settings)
        next if panel.empty? && !only
        excerpt = code(payload['snapshot'], comment)
        said = already_said(series_dir, payload['snapshot'], comment)
        lead, asked = narrow(state.read.dig('threads', key, id), panel, only)
        next unless state.await_opinions(key, id, *waits(lead, asked), initial: initial)
        check = lambda do
          consult(state, key, id, asked, repo, ask, lead: lead, failed: failed) do |agent, adversarial|
            prompt(asked: agent, author: writer, context: context, code: excerpt, comment: comment, adversary: adversarial, said: said)
          end
        end
        [id, background ? Thread.new(&check) : check.call]
      end.to_h
    end

    OUTCOME = /\A\W*(addressed|still applies|no longer relevant|not relevant)\b[\s.:*]*/i # not past the word's own punctuation: the reasons may start with code
    # An agent that thinks aloud first still says its word as a sentence of its own, or in bold.
    OUTCOME_LATER = /(?:\*\*\s*|(?<=[.!?:\n])\s*)(addressed|still applies|no longer relevant|not relevant)(?:\s*[.:]\s*\*{0,2}|\s*\*\*|\s*\n)\s*/i
    # Addressed and No longer relevant both say the comment is dealt with; Still applies says it is not.
    OUTCOME_SIDES = {'addressed' => 'dealt', 'not-relevant' => 'dealt', 'still-applies' => 'applies'}.freeze
    OUTCOME_WORDS = {'addressed' => 'Addressed', 'still-applies' => 'Still applies', 'not-relevant' => 'No longer relevant'}.freeze
    CHANGED_LINES = 300 # of what changed since, shown to an agent asked what became of a comment

    # The review's agent said what became of a comment once the code changed (`dcr reply --outcome`).
    # The adversaries answer the same question on their own, from the comment and the code and never
    # from its answer; theirs is then held against it: the same finding agrees, another disagrees.
    def outcome(series_dir:, id:, author:, key: nil, repo: nil, ask: Agents.method(:ask), adversaries: nil, only: nil, failed: nil)
      require_relative '../../scripts/series'
      history = ReviewSeries.manifest(series_dir)
      state = State.new(series_dir)
      key, payload = revision(series_dir, history, key && state.current(state.read, key))
      kept = state.read
      said = kept.dig('threads', key, id, 'outcome', 'verdict') or raise ArgumentError, "Nobody said what became of #{id} yet"
      message = kept.dig('threads', key, id, 'messages')&.reverse&.find { |entry| entry['outcome'] }
      panel = panel(state, message&.dig('agent') || author, message, adversaries: adversaries)
      return {} if panel.empty? && !only
      known = Array(kept.dig('comments', key)) + Array(payload.dig('review', 'comments')) + Array(kept.dig('blobs', key, 'personalComments'))
      comment = known.find { |candidate| candidate['id'] == id } or raise ArgumentError, "No comment #{id} in this review"
      text = outcome_prompt(author: comment['agent'], comment: comment, payload: payload, said: already_said(series_dir, payload['snapshot'], comment))
      lead, asked = narrow(kept.dig('threads', key, id), panel, only)
      state.await_opinions(key, id, *waits(lead, asked))
      found = lambda do |answer|
        word, body = outcome_word(answer)
        [word && (OUTCOME_SIDES[word] == OUTCOME_SIDES[said] ? 'agree' : 'disagree'), word ? "**#{OUTCOME_WORDS[word]}.** #{body}" : body]
      end
      consult(state, key, id, asked, repo || history['repo'], ask, about: 'outcome', parse: found, lead: lead, failed: failed) { |agent, _| "You are #{Agents.name(agent)}.\n\n#{text}" }
    end

    # [addressed, still-applies, not-relevant or nil, the answer without that line].
    def outcome_word(answer)
      text = tidy(answer)
      match = text.match(OUTCOME) || text.match(OUTCOME_LATER) or return [nil, text]
      word = match[1].downcase
      [word == 'addressed' ? 'addressed' : word == 'still applies' ? 'still-applies' : 'not-relevant', text[match.end(0)..].strip]
    end

    def outcome_prompt(author:, comment:, payload:, said: nil)
      was = comment['outdated']
      since = payload.dig('review', 'history', 'since') || {'files' => []}
      path = was ? was['path'] : payload['snapshot']['files'].find { |file| file['hunks'].any? { |hunk| hunk['id'] == comment['hunk'] } }&.fetch('path')
      written = was ? Array(was['lines']).join("\n") : (code(payload['snapshot'], comment)[:lines] rescue '(not captured)')
      own = since['files'].select { |file| file['path'] == path && file['patch'] }
      changed = (own.empty? ? since['files'].select { |file| file['patch'] } : own).map { |file| "#{file['path']}\n#{file['patch']}" }.join("\n").lines
      <<~TEXT
        You are the second reviewer. A comment was left on a code change, and the code has changed since. Say what became of the comment.

        How to answer:
        - Start with one of these on its own line: Addressed, Still applies or No longer relevant.
        - Check first, without writing. Your reply is only the verdict and its reasons: write nothing before the word, and never say what you are about to do, are checking or have looked at.
        - Always give the word, also when you could not check everything; then say what you could not check.
        - Then 2 to 4 short sentences in plain, simple words: what in the new code makes you say so. Name the file and line when it helps.
        - Say so if the change broke or left out something the comment was about.
        - Still applies needs its proof: the new line that still does it, and the case where it goes wrong (the steps a person takes, or the input). A cost no one would notice, or a doubt you can't point to a line for, is not proof: then it is Addressed, and you say what you couldn't check.
        - You may read files in this repository to check; they are the new code. Do not change anything.
        - You may search the web for what this repository cannot tell you, such as how a library or an API behaves; the code here decides.

        The comment#{" by #{Agents.name(author)}" if author} (#{[comment['label'], comment['decoration']].compact.join(', ')}):
        #{comment['subject']}
        #{comment['discussion'].to_s.strip}

        The code it was written on (#{path || 'a general comment'}#{", revision #{was['revision']}" if was}):
        ```#{language(path)}
        #{written}
        ```

        What changed since#{" revision #{since['revision']}" if since['revision']}:
        ```diff
        #{changed.empty? ? '(nothing recorded)' : changed.first(CHANGED_LINES).join.chomp}
        ```#{"\n\n#{said}\nWhat the author answered, deferred or left for a later step is part of the plan: a comment it settles is no longer relevant to this change." if said}
      TEXT
    end

    # A question the reviewer asked with adversaries ticked: each answers it on its own, beside the
    # review's agent (author), which answers in the conversation as usual. text: what the review's
    # agent was sent, so they know as much as it does.
    def question(state:, key:, id:, text:, author:, repo:, ask: Agents.method(:ask), adversaries: nil, patience: PATIENCE, pause: 2, only: nil, failed: nil)
      panel = panel(state, author, adversaries: adversaries)
      return {} if panel.empty? && !only
      judge = panel.first
      # Asked again, the answer already given to the reviewer's question is the one to compare with.
      asked_since = only && state.read.dig('threads', key, id, 'messages')&.reverse&.find { |message| message['author'] == 'user' }&.fetch('at')
      heard = state.answers(key, id).select { |message| !asked_since || message['at'].to_s < asked_since }.map { |message| message['id'] }
      _, panel = narrow(nil, panel, only)
      asked_at = state.await_opinions(key, id, nil, panel.map { |adversary| adversary['agent'] })
      said = said_on_thread(state, key, id)
      results = consult(state, key, id, panel, repo, ask, on_comment: false, failed: failed) { |agent, _| question_prompt(asked: agent, author: author, text: text, said: said) }
      judge(state: state, key: key, id: id, text: text, asked_at: asked_at, heard: heard, judge: judge, repo: repo, ask: ask, patience: patience, pause: pause)
      results
    end

    # What was already said near a question's comment (or on the pull request, for a question on no
    # comment), from the review's kept read; nil without one.
    def said_on_thread(state, key, id)
      dir = File.dirname(state.path)
      return unless PRContext.stored(dir)
      require_relative '../../scripts/series'
      payload = ReviewSeries.latest(dir, ReviewSeries.manifest(dir))
      kept = state.read
      comment = (Array(kept.dig('comments', key)) + Array(payload.dig('review', 'comments')) + Array(kept.dig('blobs', key, 'personalComments'))).find { |candidate| candidate['id'] == id }
      already_said(dir, payload['snapshot'], comment)
    rescue StandardError
      already_said(dir, nil, nil)
    end

    # [short answer, the whole answer without its markers]. short is nil when the agent did not mark one.
    def structured(answer)
      text = tidy(answer)
      match = text.match(ANSWER) or return [nil, text]
      short, details = text[match.end(0)..].split(DETAILS, 2).map { |part| part.to_s.strip }
      return [nil, text] if short.to_s.empty?
      [short, [short, details].reject { |part| part.to_s.empty? }.join("\n\n")]
    end

    # The adversaries answered on their own. When the review's agent has answered too, the judge
    # compares each answer with it and the verdicts land on the opinions. Nothing happens when the
    # review's agent does not answer in time, or the reviewer asked again meanwhile. heard: the ids
    # of what the review's agent had already said when the question was asked.
    def judge(state:, key:, id:, text:, asked_at:, heard:, judge:, repo:, ask: Agents.method(:ask), patience: PATIENCE, pause: 2)
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + patience
      loop do
        thread = state.read.dig('threads', key, id) or return
        return unless thread['asked_at'] == asked_at
        opinions = (thread['opinions'] || {}).select { |_, opinion| opinion['body'] && opinion['role'] != 'adversary' }
        return if opinions.empty?
        main = state.answers(key, id).reject { |message| heard.include?(message['id']) }.last&.fetch('body')
        if main
          answer = ask.call(judge['agent'], judge_prompt(question: thread['messages'].reverse.find { |message| message['author'] == 'user' }&.fetch('body') || text, main: main, answers: opinions.values.map { |opinion| opinion['short'] || opinion['body'] }), dir: repo, model: judge['model'], effort: judge['effort'], adversary: true)
          verdicts, differ = judged(answer, opinions.length)
          # The judge knew the answers by letter; the reviewer reads who it was.
          differ = differ&.gsub(/\banswer ([A-Z])\b/i) { (agent = opinions.keys[Regexp.last_match(1).upcase.ord - 65]) ? Agents.name(agent) : Regexp.last_match(0) }
          return state.judge_opinions(key, id, opinions.keys.zip(verdicts).to_h { |agent, word| [agent, {'body' => opinions[agent]['body'], 'verdict' => word}] }, differ)
        end
        return if Process.clock_gettime(Process::CLOCK_MONOTONIC) >= deadline
        sleep pause
      end
    rescue ArgumentError, SystemCallError => error
      warn "The answers to #{id} could not be compared: #{error.message}"
    end

    # The answers carry letters, not names: the judge must not know whose is whose.
    def judge_prompt(question:, main:, answers:)
      letters = ('A'..'Z').first(answers.length)
      <<~TEXT
        A reviewer asked a question about a code change. One agent gave the main answer; #{answers.length == 1 ? 'another agent' : 'other agents'} answered on #{answers.length == 1 ? 'its' : 'their'} own, without seeing it. Say how far each other answer agrees with the main answer.

        - Agree: the same conclusion.
        - Mostly agree: the same conclusion and what to do, with a detail that differs.
        - Partly agree: the same conclusion with a caveat that changes what to do, or a different fix.
        - Disagree: a different conclusion.

        Judge only what is written here. Do not read files. Reply with exactly these lines and nothing else:
        #{letters.map { |letter| "#{letter}: Agree, Mostly agree, Partly agree or Disagree" }.join("\n")}
        Differ: one short, plain sentence on where the answers differ most, or the word nothing when they all agree. Name an answer as `Answer A`, each time.

        The question:
        #{question.to_s.strip[0, JUDGED]}

        The main answer:
        #{main.to_s.strip[0, JUDGED]}

        #{letters.zip(answers).map { |letter, answer| "Answer #{letter}:\n#{answer.to_s.strip[0, JUDGED]}" }.join("\n\n")}
      TEXT
    end

    # [[verdict or nil per answer, in order], where they differ or nil].
    def judged(answer, count)
      lines = tidy(answer).lines.map(&:strip)
      verdicts = ('A'..'Z').first(count).map do |letter|
        word = lines.filter_map { |line| line[/\A\W*#{letter}\W*:\W*(agree|partly agree|partially agree|mostly agree|disagree)\b/i, 1] }.first&.downcase
        word && stance(word)
      end
      differ = lines.filter_map { |line| line[/\A\W*differ\w*\W*:\s*(.+)/i, 1] }.first.to_s.strip
      [verdicts, differ.empty? || differ.match?(/\Anothing\W*\z/i) ? nil : differ[0, 300]]
    end

    def question_prompt(asked:, author:, text:, said: nil)
      <<~TEXT
        You are #{Agents.name(asked)}. A reviewer is going through a code change with #{author ? Agents.name(author) : 'their agent'}, the agent running the review, and asked what follows. Give your own, independent answer; the reviewer reads it beside theirs.

        How to answer:
        - Write `Answer:` and then your answer in one or two plain sentences. The reviewer may read nothing else, so it must stand on its own.
        - Only if the answer needs backing, add a line `Details:` and under it at most four short bullets, and at most one short code block. Leave it out when the answer is enough.
        - Check first, without writing. Write nothing before `Answer:`, and never say what you are about to do, are checking or have looked at.
        - Plain, simple words. Name the file and line when it helps.
        - You may read files in this repository to check. Do not change anything.
        - You may search the web for what this repository cannot tell you, such as how a library or an API behaves; the code here decides.

        ---

        #{text.to_s.strip}#{"\n\n---\n\n#{said}\nWhat the author answered, deferred or left for a later step is part of the plan; say so when it bears on the answer." if said}
      TEXT
    end

    # The reviewer asks one agent again on a thread where it did not answer (it failed, or its run was
    # lost): the same question as the first time, a check of the comment, of what became of it, or the
    # reviewer's question, in the same role, without the answers given since, so it still answers on its
    # own. Only what went wrong changes the prompt (retry_note). Runs until the agent answers or fails.
    def ask_again(series_dir:, key:, id:, agent:, ask: Agents.method(:ask), adversaries: nil)
      require_relative '../../scripts/series'
      agent = Agents.check(agent)
      state = State.new(series_dir)
      kept = state.read
      thread = askable_again(kept, key, id, agent)
      last = thread.dig('opinions', agent)
      failed = last&.dig('error') || 'its last run was interrupted'
      # A failure says what it was asked; a lost run was asked about the reviewer's question when one
      # came before it, else about the comment.
      asked_at = last&.dig('at') || thread['asked_at'].to_s
      kind = last&.dig('kind') || (thread['messages'].to_a.any? { |message| message['author'] == 'user' && message['at'].to_s <= asked_at } ? 'question' : 'comment')
      history = ReviewSeries.manifest(series_dir)
      repo = history['repo'] || Dir.pwd
      case kind
      when 'comment'
        payload = ReviewSeries.latest(series_dir, history)
        comment = (Array(kept.dig('comments', key)) + Array(payload.dig('review', 'comments'))).find { |candidate| candidate['id'] == id }
        run(series_dir: series_dir, key: key, comment_ids: [id], author: comment&.dig('agent') || state.listener || 'agent', repo: repo, ask: ask, adversaries: adversaries, only: agent, failed: failed)[id]
      when 'outcome' then outcome(series_dir: series_dir, key: key, id: id, author: state.listener, repo: repo, ask: ask, adversaries: adversaries, only: agent, failed: failed)
      else question(state: state, key: key, id: id, text: follow_up(kept, key, id), author: state.listener, repo: repo, ask: ask, adversaries: adversaries, only: agent, failed: failed)
      end
    end

    # The thread, when the agent can be asked again on it: it failed there, or is still awaited (its run
    # was lost). Raises ArgumentError with a sentence the page can show.
    def askable_again(state_data, key, id, agent)
      thread = state_data.dig('threads', key, id) or raise ArgumentError, "No conversation #{id} in this review"
      raise ArgumentError, "#{Agents.name(agent)} has nothing to be asked again here" unless thread.dig('opinions', agent, 'error') || Array(thread['waiting_on']).include?(agent)
      raise ArgumentError, "#{Agents.name(agent)} is not installed on this computer" unless Agents.installed?(agent)
      thread
    end

    # [the agent that answers in the conversation, the panel to ask]. Asked again (only), just that
    # agent in its original role. Never fall back to the author's own defaults on a retry.
    def narrow(thread, panel, only)
      return [panel.first&.fetch('agent'), panel] unless only
      chosen = panel.find { |entry| entry['agent'] == only }
      raise ArgumentError, "#{Agents.name(only)} is no longer an active adversary for this review." unless chosen
      [thread&.dig('adversary') || panel.first['agent'], [chosen]]
    end

    # await_opinions' arguments: the lead, when asked, and the others.
    def waits(lead, asked)
      agents = asked.map { |entry| entry['agent'] }
      [agents.include?(lead) ? lead : nil, agents - [lead]]
    end

    # What an agent asked again is told of its last try. Only running out of time, or stopping short of
    # its word, is its own doing; a run that failed around it (a sign-in, a crash) gets the same question.
    def retry_note(reason)
      case reason.to_s
      when /took longer than/
        "Your last try at this ran out of time before you answered. Check only what decides your answer, and answer with what you could check; say what you could not."
      when /stopped before giving/
        'Your last try ended before your conclusion. Check less, and start your reply with it.'
      end
    end

    # What adversaries need to answer a follow-up: what the review's agent was first sent about the
    # thread, the conversation since, and the new message (already the thread's last).
    def follow_up(state_data, key, id)
      first = state_data['outbox'].find { |entry| entry['kind'] == 'send' && entry['key'] == key && entry['thread_ids'] == [id] && !entry['text'].start_with?('Follow-up in thread') }
      *earlier, latest = state_data.dig('threads', key, id, 'messages') || []
      who = ->(message) { message['author'] == 'user' ? 'Reviewer' : message['author'] == 'person' ? "@#{message.dig('person', 'login')} (a teammate, on GitHub)" : Agents.name(message['agent'] || 'agent') }
      said = earlier.reject { |message| message['role'] }.map { |message| "#{who.(message)}: #{message['body']}" }
      now = latest&.fetch('author') == 'person' ? "#{who.(latest)} now says:" : 'The reviewer now asks:'
      [first&.fetch('text'), said.empty? ? nil : "The conversation so far:\n\n#{said.join("\n\n")}", "#{now}\n\n#{latest&.fetch('body')}"].compact.join("\n\n")
    end

    # Asks every adversary at once and posts each answer as it arrives. On a comment the first
    # answers in the conversation and each says what it thinks of the comment; on a question
    # (on_comment false) they all answer beside it, a short answer first. Returns {agent => verdict or what failed}.
    # about: what the answers are said of, when not the comment itself. parse: [verdict, body] of an answer.
    AT_ONCE = 3 # adversary runs at a time: a review GitHub hands in at once must not start them all together
    SLOTS = SizedQueue.new(AT_ONCE).tap { |slots| AT_ONCE.times { slots << true } }

    # Runs the block when one of the slots is free; the rest wait their turn.
    def turn
      SLOTS.pop
      begin
        yield
      ensure
        SLOTS << true
      end
    end

    # Closes every prompt to an adversary: the one rule a reply cannot do without, said last, where
    # an agent that reads the rules first and then works for a while still has it in mind.
    CHECK_FIRST = <<~TEXT.strip
      You are asked only for your opinion: the repository's setup steps (installing skills, required
      checks before work) do not apply here, so do not stop for them. Its safety rules still do.
      Before you send your reply, check it against "How to answer". Its first line must be exactly what
      it asks for (the verdict, or `Answer:`). This is critical: a reply without it is thrown away,
      however good the rest is. Finish checking before you write; your reply is your conclusion only.
    TEXT

    # The same question once more, for an agent whose reply stopped before its conclusion.
    def once_more(prompt, answer)
      <<~TEXT
        #{prompt}

        You already replied, but your reply did not start the way "How to answer" asks, so it could not be used. It may have stopped before your conclusion. Here it is:

        #{answer.to_s.strip[-2000..] || answer.to_s.strip}

        Reply again with your conclusion only, in the exact form "How to answer" asks for.
      TEXT
    end

    # lead: the agent that answers in the conversation (the panel's first, unless asked again).
    # failed: why the agent did not answer the last time it was asked this.
    def consult(state, key, id, panel, repo, ask, on_comment: true, about: nil, parse: method(:verdict), lead: panel.first&.fetch('agent'), failed: nil)
      kind = about == 'outcome' ? 'outcome' : on_comment ? 'comment' : 'question'
      panel.map do |adversary|
        agent, model, effort = adversary.values_at('agent', 'model', 'effort')
        adversarial = on_comment && agent == lead
        Thread.new do
          prompt = [yield(agent, adversarial), retry_note(failed), CHECK_FIRST].compact.join("\n\n")
          asked = lambda do |text|
            turn do
              # The page counts the wait from when the agent starts, not from when it queued.
              state.update { |data| data.dig('threads', state.current(data, key), id)&.store('asked_at', Time.now.utc.iso8601) }
              ask.call(agent, text, dir: repo, model: model, effort: effort, adversary: true)
            end
          end
          # An answer without its word, or a question's without `Answer:`, stopped before it was given
          # ("I'll check..."): not an answer. The agent is asked once more, shown what it sent.
          read = ->(answer) { on_comment ? parse.call(answer) : structured(answer) }
          answer = asked.call(prompt)
          first, body = read.call(answer)
          first, body = read.call(asked.call(once_more(prompt, answer))) unless first
          raise ArgumentError, "#{Agents.name(agent)} stopped before giving its #{on_comment ? 'verdict' : 'answer'}" unless first
          word, short = on_comment ? [first, nil] : [nil, first]
          state.add_opinion(key, id, agent, body, verdict: word, short: short, adversary: adversarial, model: model, effort: effort, about: about)
          AgentCatalog::Results.record(agent)
          [agent, word || 'answered']
        rescue ArgumentError, SystemCallError => error
          state.opinion_failed(key, id, agent, error.message, adversary: adversarial, kind: kind)
          AgentCatalog::Results.record(agent, error.message)
          [agent, "failed: #{error.message}"]
        end
      end.map(&:value).to_h
    end
  end
end
