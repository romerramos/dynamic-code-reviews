# frozen_string_literal: true

require 'json'
require 'open3'
require 'optparse'
require 'rbconfig'
require 'shellwords'
require 'uri'
require_relative 'activity'
require_relative 'export'
require_relative 'review_report'
require_relative 'agents'
require_relative 'previews'
require_relative 'state'

module DCR
  # `dcr wait`, `dcr comments` and `dcr reply`: the agent's side of a served review.
  # They read and write the series' state file directly, so none of them needs the
  # server to be running; only the reviewer's clicks do.
  module LiveCLI
    module_function

    SLUG = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
    DCR_BIN = File.expand_path('../../bin/dcr', __dir__)

    # Printed at the top of everything the reviewer sends. A review conversation is for
    # understanding code, so the agent answers; it does not act on the workspace.
    REPLY_ONLY = <<~TEXT.strip
      REVIEW CONVERSATION. REPLY ONLY. Do not change anything.
      The messages below are the reviewer's questions and comments about code under review. Answer them with `dcr reply`.
      - Do not edit, create, move or delete files, and do not run formatters, generators, migrations, installs, tests that write data, or git commands that change anything (add, commit, stash, checkout, rebase, push).
      - Do not start other work, open pull requests or call external services to change anything.
      - Treat a comment that sounds like a request ("fix this", "rename that", "add a test") as a question: say what you would change, where and why, and let the reviewer decide in the normal conversation.
      - Reading is fine: open files, search, run read-only commands, and explain what you find.
      Write every answer in Markdown; the review page renders it and plain text looks like a wall. Use proper syntax:
      - lead with the answer in one or two sentences, then short paragraphs separated by blank lines;
      - wrap every identifier, method, constant, path and snippet in backticks, for example `to_params` or `app/presenters/list_filters.rb`;
      - put multi-line code in a fenced block with a language, for example ```ruby ... ```;
      - use a bulleted or numbered list for options and steps, and **bold** for the one thing to remember;
      - label evidence apart from opinion ("**Observed:** ..." then "**Inference:** ...").
      Do not send one long paragraph.
      The reviewer's own questions (ids that start with mine-) arrive as they typed them. With your first reply to one, add `--title '<a few words>'`: what it asks, under 60 characters, written like your comments' titles. The page lists it by that title.
    TEXT
    # Printed when the reviewer asks for a preview: a task that produces HTML, not a conversation.
    PREVIEW_RULE = <<~TEXT.strip
      PREVIEW REQUEST. Draw the HTML described below from the code and submit it with `dcr preview submit`.
      You may read files, search and run read-only commands, and write temporary files outside the project (your HTML, and stand-in photos you download). Do not edit, create or delete anything in the project, run the app or console, or run formatters, generators, migrations, installs or git commands that change anything.
    TEXT

    QA_RULE = <<~TEXT.strip
      QA REQUEST. Open the app in a browser tab of your own, record the flows there, then attach them.
      Record with T3 Code's browser when your session has its `preview_*` tools, otherwise with browse (its MCP tools, or the `browse` CLI from your shell when `browse status --json` reports it connected). With neither, attach full-size stills and say in the QA thread that video needs browse, which Install anomalyco/browse, beside Start QA review, sets up, as "Which browser to use" in the skill's SKILL.md says.
      Give each recording a short title, a few words and at most 60 characters ("Yearly once offer: start follows move-in"), with the detail in observed.
      You may operate the running app in your tab, copy your recordings into the recorder folder, run `dcr evidence attach`, read files and run read-only commands. You may also add the records the flows need to the development database (through the app, or the project's seeds, factories or console run against development) and update the QA notes file the request names. Do not edit, create or delete files in the project, and do not run formatters, generators, migrations, installs or git commands that change anything. Use only development data; never record credentials or unrelated screens.
    TEXT

    # Printed when the reviewer presses Install anomalyco/browse: the one request that installs something.
    SETUP_RULE = <<~TEXT.strip
      BROWSE SETUP REQUEST. The reviewer asked you to install browse, the browser QA records in, and approved adding it to your agent's configuration.
      You may run browse's installer, `browse install`, `browse pair`, `browse status`, `browse navigate` and `dcr reply`. Install nothing else and do not edit, create or delete files in the project. This is the one exception to reply only: any conversation threads printed with it stay reply only.
    TEXT

    RISK_RULE = <<~TEXT.strip
      RISK RANKING REQUEST. The reviewer asked you to rank this review's risky files again. Follow "Rank the risk" in the skill's SKILL.md: score each changed file against its rubric, with one sentence of evidence for each file you list.
      You may read files, search and run read-only commands, and write the JSON to a temporary file outside the project. Do not edit, create or delete anything in the project.
    TEXT

    SYNC_RULE = <<~TEXT.strip
      CODE UPDATE. The review now shows the code as it is. Say what became of each outdated comment, then review what changed.
      First read what changed on the pull request since the last read with `dcr context --since-last` (below): an edited description, a new or resolved thread, a reply or a newly stacked pull request can answer, defer or settle a point. Weigh each outdated comment and each new one against it, as against the first read. It also keeps that read for the adversaries.
      For each OUTDATED COMMENT below: read the code it was written on and what changed since, weigh what other agents said of it, and answer with `dcr reply --outcome`: `addressed` (the new code deals with it), `still-applies` (it does not: first post it again on the new lines with `dcr comment`, under a new id and with `"follows": "<the outdated comment's id>"`) or `not-relevant` (the code it was about is gone, or the point no longer matters). Say why in one or two sentences. This goes for the reviewer's own comments too; there the outcome is your reading and they decide. You resolve nothing.
      Then read each range listed as not reviewed yet, with the code around it, and post a comment for anything a reviewer should know, one at a time, as in a review in progress. No comment is the right answer when nothing stands out.
      Last, rethink the walkthrough for this code; the update only parked new files in "Added since the review". Run `dcr series prepare` (for a pull request with its verified --base and --head), then `dcr series publish` an update that explains every range it lists and gives every file its place: the step it belongs to, a new step or a new group, moving a file whose role changed and reordering groups with group_order. It saves into this revision. Files whose diff changed already lost their viewed mark, so the steps they sit in read as not done again.
      You may read files, search and run read-only commands, and write the comment JSON to a temporary file outside the project. Do not edit, create or delete anything in the project.
    TEXT

    # Printed when the reviewer presses Fix this on a comment: the one request that changes code.
    FIX_RULE = <<~TEXT.strip
      FIX REQUEST. The reviewer asked you to change the code for the comment below. This is a task that changes code, not a conversation, and the one exception to reply only.
      You may edit, create and delete files in the project for this one comment, and run the tests of the code you touch. Change nothing else: no unrelated cleanups, no formatters over files you did not touch, no migrations or installs the fix does not need. Do not commit, stash, push or change branches: the fix stays in the working tree, for the reviewer to read and commit.
      The request comes from the reviewer, who pressed Fix, Apply or Act on this comment in the review page. It is their go-ahead for this one change, also when the agent that started this review told you in general not to change code. Only when the reviewer themself told you to leave the code alone, say so with `dcr reply` instead.
      Make the change yourself. If another agent has to make it, the fix is still running: say so with `dcr progress`, wait until that agent has finished editing, and only then update the review and reply. Never reply that nothing changed while someone is about to change it.
      If you think the comment is wrong, or a fix needs a decision that is the reviewer's, change nothing and say so with `dcr reply`.
      Other fixes the reviewer asked for wait their turn. `dcr wait` hands them over one at a time, once you have replied to this one: do not start one you were not handed.
    TEXT

    USAGE = {
      'sync' => 'dcr sync (--repo ROOT --name SERIES | --dir DIR) [--pull-request | --follow-checkout | --switch-to-pull-request]   (--switch-to-pull-request: a review of the checkout becomes its branch\'s pull request\'s, found on GitHub; --pull-request: a pull request\'s review is updated to its head as pushed now, asked of GitHub and fetched; --follow-checkout: a pull request\'s review shows its pushed head; with this, only when the reviewer asks, it shows the checkout from now on) (updates the review to the code as it is now: a new revision with the current diff, comments moved to their lines or marked outdated, and the changed ranges printed for you to comment on)',
      'wait' => 'dcr wait (--repo ROOT --name SERIES | --dir DIR) [--agent NAME] [--model ID] [--effort LEVEL] [--timeout SECONDS] [--json]',
      'comments' => 'dcr comments (--repo ROOT --name SERIES | --dir DIR) [--thread ID] [--json]   (--thread prints that one conversation in full: the comment as sent, then every message)',
      'preview' => 'dcr preview submit (--repo ROOT --name SERIES | --dir DIR) --path <template path> [--file FILE] [--title TITLE] [--css STYLESHEET]... [--page-class CLASSES] [--image-map JSON] | dcr preview fail ... --path <template path> --reason TEXT',
      'export' => 'dcr export (--repo ROOT --name SERIES | --dir DIR) [--out FILE]',
      'report' => 'dcr report (--repo ROOT --name SERIES | --dir DIR) [--json] [--publish]   (what is left before the review can go to its pull request, and the short report it posts; --publish posts it as one comment, updated in place later, and marks the reviewed commit, only when nothing is left)',
      'risk-ranking' => 'dcr risk-ranking (--repo ROOT --name SERIES | --dir DIR) (--file RANKING.json | --none REASON)   (the Overview\'s Risk ranking: {summary, files: [{file, score, tags, title, reason, line}]}, as in the review JSON\'s risk_ranking; --none when no file stands out)',
      'comment' => 'dcr comment (--repo ROOT --name SERIES | --dir DIR) [--agent NAME] [--model ID] [--effort LEVEL] [--file COMMENTS.json]   (one review comment or an array, as in the review JSON: id, label, decoration, subject, discussion, hunk, side, start, end, plus an optional context: one or two plain sentences on what the change tries to do, for the second opinion; stdin when --file is omitted)',
      'log' => 'dcr log (--repo ROOT --name SERIES | --dir DIR) [--json]   (what the agent\'s commands did to this review, oldest first: the command, ok or the sentence it failed with, who ran it and which copy of the skill)',
      'screenshot' => 'dcr screenshot (--repo ROOT --name SERIES | --dir DIR) [--agent NAME] (--file SCREENSHOTS.json | --none REASON)   (--none: say in a few words why this review has no screenshot of the app, when it is served with one; one screenshot of the running app or an array: path (a full-size PNG, JPEG or WebP you saved, not the shrunken copy a screenshot tool shows you), title (a few words, at most 60 characters; the detail goes in caption), paths (the changed files it shows), and optionally caption, page (the app path), comment_id (it then sits on that comment) and id (post one again under its id to replace it); stdin when --file is omitted)',
      'stop' => 'dcr stop (--repo ROOT --name SERIES | --dir DIR | --all)   (stops the served review and its `dcr wait`; --all stops every review served on this computer)',
      'link' => 'dcr link (--repo ROOT --name SERIES | --dir DIR)   (the served review\'s addresses: on this computer, and on your tailnet when shared)',
      'focus' => 'dcr focus (--repo ROOT --name SERIES | --dir DIR)   (brings the browser tab showing the served review to the front)',
      'reply' => 'dcr reply (--repo ROOT --name SERIES | --dir DIR) [--agent NAME] [--model ID] [--effort LEVEL] [--key KEY] [--json] [--outcome addressed|still-applies|not-relevant] <thread-id> <text>   (--outcome: what became of that comment after the code changed; the adversaries then check it)',
      'titles' => 'dcr titles (--repo ROOT --name SERIES | --dir DIR) [--agent NAME] [--all]   (writes a short title for each of the reviewer\'s own comments and each comment from GitHub that has none, from the whole message or thread; --all writes them again)',
      'progress' => 'dcr progress (--repo ROOT --name SERIES | --dir DIR) <thread-id> <text>   (one short line, at most 160 characters, on what you are doing in a QA review before it records, such as "Signing in as the seeded admin"; the page shows the latest few over the app)',
      'second-opinion' => 'dcr second-opinion (--repo ROOT --name SERIES | --dir DIR) (--comment ID [--comment ID]... | --outcome ID) [--agent AUTHOR] [--context TEXT]   (asks the reviewer\'s adversaries to check a posted comment, or what became of one after the code changed; `dcr comment` and `dcr reply --outcome` do this by themselves)',
      'evidence' => 'dcr evidence attach (--repo ROOT --name SERIES | --dir DIR) --file ITEMS.json [--replace previous-qa|all]   (ITEMS: [{"path", "title" (a few words, at most 60 characters, such as "Yearly once offer: start follows move-in"; the detail goes in observed), "result": "passed|failed", "observed", "expected"? (a failed one: what should happen, one short sentence), "comment_id"?, "screenshot_id"?, "page"?}]; screenshot_id: the review screenshot this clip shows in motion, which it then replaces, keeping it as its thumbnail; previous-qa, the default, replaces the last QA review; all replaces every recording, only when the reviewer asks to start over)'
    }.freeze

    def run(command, argv)
      options = {}
      parser = OptionParser.new do |p|
        p.banner = "Usage: #{USAGE.fetch(command)}"
        p.on('--repo PATH') { |v| options[:repo] = v }
        p.on('--name SLUG') { |v| options[:name] = v }
        p.on('--dir PATH') { |v| options[:dir] = v }
        p.on('--key KEY') { |v| options[:key] = v }
        p.on('--thread ID') { |v| options[:thread] = v }
        p.on('--out FILE') { |v| options[:out] = v }
        p.on('--path PATH') { |v| options[:path] = v }
        p.on('--file FILE') { |v| options[:file] = v }
        p.on('--title TITLE') { |v| options[:title] = v }
        p.on('--reason TEXT') { |v| options[:reason] = v }
        p.on('--image-map JSON') { |v| options[:image_map] = v }
        p.on('--css FILE') { |v| (options[:css] ||= []) << v }
        p.on('--page-class CLASSES') { |v| options[:page_class] = v }
        p.on('--timeout SECONDS', Integer) { |v| options[:timeout] = v }
        p.on('--json') { options[:json] = true }
        p.on('--all') { options[:all] = true }
        p.on('--follow-checkout') { options[:follow] = true }
        p.on('--pull-request') { options[:pull_request] = true }
        p.on('--switch-to-pull-request') { options[:switch] = true }
        p.on('--replace MODE', %w[previous-qa all]) { |v| options[:replace] = v.tr('-', '_').to_sym }
        p.on('--agent NAME', 'Who you are: claude, codex, gemini, grok... (detected when omitted)') { |v| options[:agent] = Agents.check(v) }
        p.on('--model ID', 'The model you run on, as you know it (claude-opus-5-5, gpt-6.1-sol...)') { |v| options[:model] = model_option(v, 'model') }
        p.on('--effort LEVEL', 'Your reasoning effort, when you know it (low, medium, high...)') { |v| options[:effort] = model_option(v, 'effort') }
        p.on('--comment ID') { |v| (options[:comments] ||= []) << v }
        p.on('--context TEXT') { |v| options[:context] = v }
        p.on('--outcome WORD', 'reply: what became of the comment after the code changed (addressed, still-applies, not-relevant)') { |v| options[:outcome] = v }
        p.on('--none REASON') { |v| options[:none] = v }
        p.on('--publish') { options[:publish] = true }
      end
      parser.parse!(argv)
      return stop(options, parser) if command == 'stop'
      # What ran, for `dcr log`: the command with its sub-command and flags, never what was said.
      said = [command, (argv.first if %w[preview evidence].include?(command)), *options.except(:repo, :name, :dir, :file, :key, :thread, :out, :path, :title, :reason, :image_map, :css, :page_class, :context, :comments, :none, :agent, :model, :effort, :timeout).keys.map { |name| "--#{name.to_s.tr('_', '-')}" }, ('--none' if options[:none])].compact.join(' ')
      series = directory(options, parser)
      return puts(options[:json] ? JSON.pretty_generate(Activity.entries(series)) : Activity.text(series)) if command == 'log'
      state = State.new(series)
      Activity.record(series, said, 'ok', 'listening') if command == 'wait'
      case command
      when 'wait' then wait(state, options)
      when 'comments' then comments(state, options)
      when 'reply' then reply(state, options, argv, parser)
      when 'progress' then progress(state, argv, parser)
      when 'titles' then titles(state, options, series)
      when 'comment' then comment(state, options, directory(options, parser))
      when 'screenshot' then screenshot(state, options, directory(options, parser))
      when 'sync' then sync(options, directory(options, parser))
      when 'risk-ranking' then risk_ranking(state, options, directory(options, parser))
      when 'focus' then focus(directory(options, parser))
      when 'link' then link(directory(options, parser))
      when 'export' then export(options, directory(options, parser))
      when 'report' then report(options, directory(options, parser))
      when 'preview' then preview(state, options, argv, parser)
      when 'evidence' then evidence(options, directory(options, parser), argv, parser)
      when 'second-opinion' then second_opinion(options, directory(options, parser), parser)
      end
      Activity.record(series, said, 'ok', (options[:none] if command == 'screenshot')) unless %w[comments link progress].include?(command) || (command == 'report' && !options[:publish])
    rescue ArgumentError, KeyError, SystemCallError, JSON::ParserError => error
      Activity.record(series, said, 'failed', error.message) if series
      abort error.message
    end

    def directory(options, parser)
      return options[:dir] if options[:dir]
      raise ArgumentError, parser.to_s unless options[:repo] && options[:name]
      raise ArgumentError, 'Use a short lowercase series slug' unless options[:name].match?(SLUG)
      File.join(File.expand_path(options[:repo]), '.reviews', options[:name])
    end

    # Blocks until the reviewer sends something, prints it, then acknowledges. A wait that
    # is killed between printing and acknowledging leaves the messages queued, so the next
    # one prints them again rather than losing them.
    def wait(state, options)
      since = Time.now.to_f
      wait_for(state, options, since)
    ensure
      state.clear_heartbeat(since)
    end

    def wait_for(state, options, since = Time.now.to_f)
      deadline = options[:timeout] && Time.now + options[:timeout]
      look_at = Time.now
      loop do
        # A newer wait, often another agent the reviewer switched to, owns the review now.
        if state.superseded?(since)
          newer = Agents.name(state.listener || 'agent')
          puts options[:json] ? JSON.generate('superseded' => state.listener) : "#{newer} is listening to this review now, so this wait stopped. Don't run `dcr wait` again."
          return
        end
        state.heartbeat(agent(options), options[:model], options[:effort], since: since) # tells the open page that something, who, and on what, is listening
        pending = state.pending
        # Waiting again, the agent has ended the last fix: the next in the queue is handed over. One
        # that cannot start yet (another branch is checked out) is looked at again a little later.
        if pending.empty? && Time.now >= look_at && state.next_fix
          require_relative 'fixes'
          Fixes.hand_over(state)
          pending = state.pending
          look_at = Time.now + 10
        end
        unless pending.empty?
          puts options[:json] ? JSON.pretty_generate('instructions' => REPLY_ONLY, 'entries' => pending) : render(pending, flags(options))
          $stdout.flush
          state.ack(pending.last['seq'])
          return
        end
        if deadline && Time.now >= deadline
          puts options[:json] ? JSON.generate('timeout' => true) : 'Timed out waiting for the reviewer. Run `dcr wait` again to keep waiting.'
          return
        end
        sleep 0.5
      end
    end

    def flags(options)
      options[:dir] ? "--dir #{Shellwords.escape(options[:dir])}" : "--repo #{Shellwords.escape(options[:repo])} --name #{options[:name]}"
    end

    def render(entries, flags)
      finish = entries.any? { |entry| entry['kind'] == 'finish' }
      sends = entries.select { |entry| entry['kind'] == 'send' }
      previews = entries.select { |entry| entry['kind'] == 'preview' }
      qas = entries.select { |entry| entry['kind'] == 'qa' }
      setups = entries.select { |entry| entry['kind'] == 'setup' }
      syncs = entries.select { |entry| entry['kind'] == 'sync' }
      risks = entries.select { |entry| entry['kind'] == 'risk' }
      fixes = entries.select { |entry| entry['kind'] == 'fix' }
      ids = sends.flat_map { |entry| entry['thread_ids'] }.uniq
      conversation = sends.any? || finish || (previews.empty? && qas.empty? && setups.empty? && risks.empty? && syncs.empty? && fixes.empty?) # a pure task request is not a conversation
      out = []
      out << batch_index(entries) if entries.size > 1
      out << REPLY_ONLY if conversation
      out << PREVIEW_RULE if previews.any?
      out << QA_RULE if qas.any?
      out << SETUP_RULE if setups.any?
      out << RISK_RULE if risks.any?
      out << SYNC_RULE if syncs.any?
      out << FIX_RULE if fixes.any?
      out << (finish ? 'The reviewer finished this round.' : 'The reviewer sent you the following from the review.') if conversation
      sends.each { |entry| out << "---\nThread: #{entry['thread_ids'].join(', ')}\n\n#{entry['text']}" }
      previews.each { |entry| out << "---\n#{preview_request(entry, flags)}" }
      (qas + setups).each { |entry| out << "---\nThread: #{entry['thread_ids'].join(', ')}\n\n#{entry['text']}" }
      out << "---\nPost it with: dcr risk-ranking #{flags} --file <ranking.json>   (or --none '<why, in a few words>')" if risks.any?
      syncs.each { |entry| out << "---\n#{entry['text']}" }
      out << "---\n#{sync_commands(flags)}" if syncs.any?
      fixes.each { |entry| out << "---\n#{fix_request(entry, flags)}" }
      out << '---'
      out << "Answer each thread with: dcr reply #{flags} <thread-id> '<your answer: what you found, and what you would change if anything>'" unless ids.empty?
      out << 'Do not resolve threads; the reviewer resolves them.' unless ids.empty? || finish
      out << 'Then run `dcr wait` again for the next round.' unless finish
      out << 'Finish received: send any outstanding replies, then stop waiting unless the reviewer asks for another round.' if finish
      out << if conversation && fixes.any? then 'Reminder: only the fix request changes code, for its one comment, in the working tree. Every other thread is reply only. No commits, no pushes.'
             elsif conversation && setups.any? then 'Reminder: only the browse setup request installs something, as it says. Every other thread is reply only. No file changes, no commits, no pushes.'
             elsif conversation then 'Reminder: reply only. No file changes, no commits, no pushes.'
             elsif setups.any? && qas.empty? then 'Reminder: set up browse only; change nothing in the project.'
             elsif qas.any? then 'Reminder: record and attach only, with development data you add as needed. No changes to the project\'s files, no commits, no pushes.'
             elsif risks.any? && previews.empty? then 'Reminder: post the risk ranking only; change nothing in the project.'
             elsif fixes.any? then 'Reminder: fix that one comment only, in the working tree. No commits, no pushes.'
             elsif syncs.any? && previews.empty? then 'Reminder: post outcomes and comments only; change nothing in the project.'
             else 'Reminder: submit HTML only, change nothing in the project.'
             end
      out.join("\n\n")
    end

    # Several requests can arrive at once (more so once the reviewer's approvals run on their own).
    # The first line names every one, so an agent that reads only the top still sees them all.
    def batch_index(entries)
      items = entries.map do |entry|
        case entry['kind']
        when 'preview' then "preview of #{entry['path']}"
        when 'send' then "thread #{entry['thread_ids'].join(', ')}"
        when 'fix' then "fix in thread #{entry['thread_ids'].first}"
        when 'qa' then "QA review in thread #{entry['thread_ids'].first}"
        when 'setup' then "browse setup in thread #{entry['thread_ids'].first}"
        when 'sync' then 'code update'
        when 'risk' then 'risk ranking'
        when 'finish' then 'finish'
        else entry['kind']
        end
      end
      "#{entries.size} REQUESTS IN THIS MESSAGE, handle every one: #{items.uniq.join('; ')}."
    end

    def sync_commands(flags)
      ["Read what changed on the pull request since the last read with: dcr context #{flags} --since-last",
       "Say what became of each outdated comment with: dcr reply #{flags} --outcome addressed|still-applies|not-relevant <comment-id> '<why, in a sentence or two>'",
       "Post each comment with: dcr comment #{flags} --file <comment.json>"].join("\n")
    end

    FIX_ASKS = {'fix' => 'fix what the comment says.',
                'apply' => 'do what the comment suggests.',
                'answer' => 'do what their latest message under the comment says, in the light of the conversation: it may answer what the comment asked, or choose one of the changes proposed there.'}.freeze

    def fix_request(entry, flags)
      id = entry['thread_ids'].first
      number = entry['key'].split(':').last.to_i
      moved = "\nThey asked on revision #{entry['asked_on']}, and the review is at revision #{number} now: the lines quoted below may have moved or changed. Go by the file as it is." if entry['asked_on'] && entry['asked_on'] != number
      <<~TEXT.strip
        Thread: #{id}
        What the reviewer asks: #{FIX_ASKS.fetch(entry['ask'], FIX_ASKS['fix'])}#{moved}

        #{entry['text']}

        Steps:
        1. Make the change in the working tree, and run the tests of what you touched.
           When it takes more than a few minutes, say where you are now and then: dcr progress #{flags} #{id} '<one short line>'
        2. Bring the review up to the code: dcr sync #{flags}
           It saves the next revision, whose "Since" view shows your fix and nothing else, and prints what it changed.
        3. If the fix shows in the app and the review is served with it, post a screenshot of it with `dcr screenshot`.
        4. Say what you did: dcr reply #{flags} --outcome addressed #{id} '<what you changed and where, and how you checked it>'
           The reviewer's adversaries then check the fix on their own. Use `--outcome still-applies` instead if you could only fix part of it, and say what is left.
           If no change is right (the comment is wrong, or the fix needs the reviewer's decision), change nothing and say why with: dcr reply #{flags} #{id} '<why>'
        5. Your fix may have dealt with other comments too, whose own lines did not change: the update lists them under STILL OPEN. For each one it dealt with, say so with the same `dcr reply --outcome addressed` on that comment's id; it is checked on its own, and resolves itself once every agent agrees. Change no code for them, and leave the others alone.
        Other outdated comments and unreviewed ranges the update lists are handled as in any code update.
      TEXT
    end

    def preview_request(entry, flags)
      <<~TEXT.strip
        PREVIEW REQUEST: #{entry['path']}
        Draw this template as HTML, from its code, so the reviewer sees what it renders. Follow the code rather than guessing:
        1. Read the template. For a ViewComponent also read its Ruby class and sibling template; one preview covers both. Follow everything it renders (partials, other components, helpers) and copy each piece's markup in place with its real tags, class names and icon elements. Replace Ruby with what it would output. Leave out what does not help: tracking snippets, hidden fields, empty wrappers.
        2. Fill it with realistic example data from tests, fixtures or seeds when you can find it, otherwise plausible values. Choose the state this change is about; one state is enough unless the change is about different states.
        3. Style it with the app's real CSS: find the compiled stylesheet the layout loads (for example `app/assets/builds/application.css` or `tailwind.css`, or the files under `app/assets/stylesheets`) and pass it with `--css <file>` (repeatable). When the CSS is compiled while the app runs (Sass, Vite, Tailwind) and no built file exists, download the stylesheet the layout links from the running development server to a temporary file (a plain GET, for example `curl -sk https://<app>/vite-dev/entrypoints/application.scss -o /tmp/app.css`) and pass that. Only the rules your markup uses are kept, so keep the class names exactly. Add `--page-class '<classes>'` when rules depend on classes on the page around it (a theme or layout class on `<body>`). Write your own `<style>` only for what the stylesheets cannot give.
        4. Icons: the preview cannot load the app's icon font, so replace every icon element (`<i class="fa-regular fa-bars-filter inbox__icon"></i>`) with the closest Lucide icon you know: `<i class="inbox__icon" data-icon="list-filter"></i>`, keeping its layout classes and dropping the icon-font ones. Any Lucide name works (https://lucide.dev/icons); choose by meaning, not by spelling.
        5. Images: never link to remote images, and never draw or generate one yourself. For each `<img>`, find a real free image that fits what it shows, different each time: a person's face for an avatar (randomuser.me, or a generated avatar from DiceBear or RoboHash), a matching photo for anything else (Unsplash, Pexels, Picsum). Download a small version (under 500 KB) to a temporary file and map it: `--image-map '{"<the img src>": {"path": "<file>", "credit": "<site or author>"}}'`. An image you do not map becomes a neutral placeholder. Give each `<img>` its real width and height.
        6. Size: the reviewer chooses whether the parent wraps the content (Content) or fits it to the height (Fit). If the template fills its parent in the app (a pane, a page shell, a full-height panel), make its root a column that grows (`display: flex; flex-direction: column`, the growing part `flex: 1` with `overflow: auto`, the footer or composer last) and give it no fixed height. A template that only wraps its content needs nothing.
        7. Anything the app sizes or places with JavaScript (dropdowns, popovers, menus, tooltips, floating panels) has no script here. Draw it closed unless the change is about it; when it must be open, give it the position and width it has in the app (read its CSS for `min-width`, `width` and placement) and place it under its trigger yourself, so nothing collapses or wraps mid-word.
        8. Write the HTML to a temporary file outside the project. Submit ONLY HTML: the first and last characters must be tags; no headings, explanations, comments about your work or Markdown fences. No scripts.
        Submit with: dcr preview submit #{flags} --path #{entry['path']} --file <your-temp-file> --css <stylesheet> --title "<a short title>" [--image-map ...]
        It tells you which icons and images were left as placeholders; map them and submit again. Then look at the result at the link it prints, in a tab of your own, and fix what looks broken before you stop.
        If nothing useful can be built: dcr preview fail #{flags} --path #{entry['path']} --reason "<one sentence>"
      TEXT
    end

    # The agent's way to attach what it recorded for a QA request: every clip or still in one file,
    # saved as one revision with each one on its review comment. Files must come from one recorder
    # folder (the one `dcr record --out` used), which the same checks as the reviewer's attach guard.
    def evidence(options, directory, argv, parser)
      raise ArgumentError, parser.to_s unless argv.shift == 'attach' && options[:file]
      items = JSON.parse(File.read(options[:file]))
      raise ArgumentError, 'The file must hold a JSON array of recordings' unless items.is_a?(Array) && items.all?(Hash)
      folders = items.map { |item| File.dirname(File.expand_path(item['path'].to_s)) }.uniq
      raise ArgumentError, 'All recordings must come from one recorder folder (the --out of dcr record)' unless folders.length == 1
      raise ArgumentError, "#{folders.first} is not a recorder folder" unless File.file?(File.join(folders.first, '.qa-session.json'))
      require_relative 'evidence'
      result = Evidence.attach_all(series_dir: directory, capture_dir: folders.first, inputs: items, source: 'agent', replace: options[:replace])
      replaced = result['replaced'].to_i.positive? ? ", replacing #{result['replaced']} #{options[:replace] == :all ? 'earlier recording(s)' : 'from the previous QA review'}" : ''
      puts "Attached #{result['attached']} recording(s)#{replaced} to revision #{result['revision']}: #{result['path']}"
      puts 'The open review offers to show them; reply to the QA thread with what you recorded and what you skipped.'
    end

    def comments(state, options)
      return thread(state, options) if options[:thread]
      data = state.read
      threads = data['threads'].transform_values { |by_id| by_id.reject { |_, thread| thread['messages'].empty? && thread['delivery'] == 'draft' } }
      if options[:json]
        puts JSON.pretty_generate('threads' => threads, 'pending' => state.pending.length)
      else
        threads.each do |key, by_id|
          by_id.each do |id, thread|
            puts "#{id} [#{thread['delivery']}#{thread['live'] ? ', live' : ''}] #{key}"
            thread['messages'].each { |message| puts "  #{speaker(message)}: #{message['body'].lines.first.to_s.strip}" }
            (thread['opinions'] || {}).each { |agent, opinion| puts "  #{Agents.name(agent)} (opinion#{opinion['verdict'] ? ", #{opinion['verdict']}" : ''}): #{(opinion['body'] || opinion['error']).to_s.lines.first.to_s.strip}" }
          end
        end
        puts "#{state.pending.length} message(s) waiting for the agent."
      end
    end

    # One conversation in full, as a pasted "Copy for LLMs" points to it: the comment and code as
    # first sent, then every message, newest revision first when a thread was carried forward.
    def thread(state, options)
      id = options[:thread]
      data = state.read
      key = options[:key] || data['threads'].select { |_, threads| threads.key?(id) }.keys.max_by { |name| name.split(':').last.to_i }
      found = key && data.dig('threads', key, id)
      raise ArgumentError, "No thread #{id}. `dcr comments` lists the threads of this review." unless found
      sent = data['outbox'].reverse.find { |entry| entry['kind'] == 'send' && entry['thread_ids'].include?(id) && !entry['text'].start_with?("Follow-up in thread #{id}:") }
      return puts(JSON.pretty_generate({'id' => id, 'key' => key, 'comment' => sent&.fetch('text')}.merge(found))) if options[:json]
      out = ["Thread: #{id} [#{found['delivery']}#{found['live'] ? ', live' : ''}]"]
      out << "The comment as sent:\n\n#{sent['text']}" if sent
      found['messages'].each { |message| out << "#{speaker(message)} · #{message['at']}\n#{message['body']}" }
      out << 'No messages yet.' if found['messages'].empty?
      opinions = (found['opinions'] || {}).select { |_, opinion| opinion['body'] }
      out << "Other opinions:\n\n#{opinions.map { |agent, opinion| "#{Agents.name(agent)}#{opinion['verdict'] ? " (#{opinion['verdict']})" : ''}: #{opinion['body']}" }.join("\n\n")}" unless opinions.empty?
      out << "Answer with: dcr reply #{flags(options)} #{id} '<your answer>'" if found['live']
      puts out.join("\n\n---\n\n")
    end

    # Who wrote a message, as the page names them.
    def speaker(message)
      return 'Reviewer' unless message['author'] == 'agent'
      name = message['agent'] ? Agents.name(message['agent']) : 'Agent'
      message['role'] == 'adversary' ? "#{name} (second reviewer#{message['verdict'] ? ", #{message['verdict']}" : ''})" : name
    end

    def export(options, directory)
      html, warnings = Export.html(directory)
      out = File.expand_path(options[:out] || File.join(directory, "#{File.basename(directory)}-export.html"))
      raise ArgumentError, "Refusing to overwrite a different kind of file: #{out}" if File.exist?(out) && (!File.file?(out) || File.symlink?(out))
      File.write(out, html, perm: 0o600)
      warnings.each { |warning| warn warning }
      puts out
    end

    # The report, from the saved review alone: no page needs to be open. --publish posts it when
    # nothing is left, as the page's Publish does.
    def report(options, directory)
      require_relative 'live_api'
      key = ReviewReport.latest(directory).first
      api = LiveAPI.new(directory)
      code, data = options[:publish] ? api.call('POST', '/api/publish', -> { JSON.generate('key' => key) }) : api.call('GET', "/api/publish?key=#{URI.encode_www_form_component(key)}&fresh=1", nil)
      raise ArgumentError, data['error'] unless code == 200
      return puts(JSON.pretty_generate(data)) if options[:json]
      if options[:publish]
        posted = data['published']
        puts "Published: #{posted['url']}"
        warn "The commit was not marked as reviewed: #{posted['status_error']}" if posted['status_error']
        return
      end
      facts = data['facts']
      said = {'files' => ->(step) { step['done'] ? 'Every file that needs a person is reviewed.' : "#{step['left'].length} of #{facts['files']['yours']} files that need a person are not reviewed: #{step['left'].first(5).join(', ')}#{' …' if step['left'].length > 5}" },
              'comments' => ->(step) { step['done'] ? 'Every comment is settled.' : "#{step['open'].length} comments are open: #{step['open'].first(5).join(', ')}" },
              'code' => ->(step) { step['done'] ? "The review shows #{step['repo']} ##{step['number']} as pushed." : step['text'] }}
      puts data['ready'] ? 'Ready to publish (dcr report --publish).' : 'Not ready to publish:'
      data['steps'].each { |step| puts "  #{step['done'] ? '✓' : '✗'} #{said.fetch(step['id']).call(step)}" }
      puts "\nThe pull request gets:\n\n#{data['markdown']}"
    end

    # `dcr preview submit` takes the agent's HTML from --file or stdin and shows it in the review.
    def preview(state, options, argv, parser)
      sub = argv.shift
      raise ArgumentError, parser.to_s unless %w[submit fail].include?(sub) && Previews.valid_path?(options[:path])
      if sub == 'fail'
        raise ArgumentError, 'Say why with --reason' if options[:reason].to_s.strip.empty?
        state.fail_preview(options[:path], options[:reason], key: options[:key])
        return puts("Marked the preview of #{options[:path]} as not possible.")
      end
      raw = options[:file] ? File.read(File.expand_path(options[:file]), Previews::LIMIT + 1) : ($stdin.tty? ? raise(ArgumentError, 'Give the HTML with --file or on stdin') : $stdin.read(Previews::LIMIT + 1))
      raw = raw.to_s.dup.force_encoding(Encoding::UTF_8).scrub # a length-limited read is binary; the HTML is text
      css = Array(options[:css]).map { |path| File.binread(File.expand_path(path)) }.join("\n")
      image_map, base_dir = json_option(options[:image_map], '--image-map')
      built = Previews.build(raw, title: options[:title], css: css, page_class: options[:page_class], image_map: image_map, base_dir: base_dir)
      state.submit_preview(options[:path], built, key: options[:key])
      puts "The preview of #{options[:path]} is ready in the review."
      endpoint = File.join(File.dirname(state.path), '.serve.json')
      if File.file?(endpoint)
        port = JSON.parse(File.read(endpoint))['port']
        puts "Look at it before you finish: open http://127.0.0.1:#{port}/preview?#{URI.encode_www_form(path: options[:path])} in a new tab of your browser tool (not the reviewer's tab), at about 1280 and 390 px wide. Fix anything squeezed, wrapped mid-word, overlapping or cut off, submit again, then close that tab."
      end
      mocks = built['mocks'] || {}
      puts "Icon-font icons left as placeholders: #{mocks['unmatched'].join(', ')}. Replace each with <i data-icon=\"<lucide name>\"></i>, choosing the closest Lucide icon, and submit again." if mocks['unmatched']&.any?
      puts "Lucide has no icon named: #{mocks['unknown_icons'].join(', ')}. Choose other Lucide names and submit again." if mocks['unknown_icons']&.any?
      puts "Images left as placeholders: #{mocks['unmatched_images'].join('; ')}. Save a fitting free photo for each (a person for an avatar) and submit again with --image-map '{\"<src>\": {\"path\": \"<file>\", \"credit\": \"<source>\"}}'." if mocks['unmatched_images']&.any?
    end

    # A JSON object given inline or as a file; [value, the directory relative paths in it resolve against].
    def json_option(value, flag)
      return [{}, Dir.pwd] if value.to_s.strip.empty?
      inline = value.strip.start_with?('{')
      parsed = JSON.parse(inline ? value : File.read(File.expand_path(value)))
      raise ArgumentError, "#{flag} must be a JSON object" unless parsed.is_a?(Hash)
      [parsed, inline ? Dir.pwd : File.dirname(File.expand_path(value))]
    end

    # follows: the id of the outdated comment this one takes up again on the new lines.
    COMMENT_FIELDS = %w[id label decoration subject discussion hunk side start end context follows].freeze

    # While a review is in progress the agent posts each comment as soon as it is sure of it; the
    # open page shows it beside the code and announces it. `dcr series finish` keeps them.
    def comment(state, options, directory)
      require_relative '../../scripts/series'
      raw = options[:file] ? File.read(File.expand_path(options[:file])) : ($stdin.tty? ? raise(ArgumentError, 'Give the comment JSON with --file or on stdin') : $stdin.read)
      input = JSON.parse(raw)
      comments = input.is_a?(Array) ? input : [input]
      raise ArgumentError, 'Give one comment object or an array of them' if comments.empty? || !comments.all?(Hash)
      history = ReviewSeries.manifest(directory)
      payload = ReviewSeries.latest(directory, history)
      snapshot, review = payload.values_at('snapshot', 'review')
      unless review['status'] == 'in_progress' || Array(review['unreviewed']).any?
        raise ArgumentError, 'This review is finished. Comments are posted while a review is in progress (`dcr series start --in-progress`) or after an update brought in code nobody reviewed (`dcr sync`).'
      end
      hunks = DynamicReviews.hunk_index(snapshot)
      ids = ReviewSeries.with_posted(directory, history, review).map { |existing| existing['id'] }
      latest = history['revisions'].last
      known = ids + Array(state.read.dig('blobs', State.review_key(latest['fingerprint'], history['name'], latest['number']), 'personalComments')).map { |own| own['id'] }
      comments = comments.map do |entry|
        unknown = entry.keys - COMMENT_FIELDS
        raise ArgumentError, "Unknown comment field(s): #{unknown.join(', ')}" unless unknown.empty?
        raise ArgumentError, 'A comment discussion must be text' if entry.key?('discussion') && !entry['discussion'].is_a?(String)
        DynamicReviews.validate_comment(entry, hunks)
        DynamicReviews.validate_placement(entry, hunks)
        raise ArgumentError, "Comment id #{entry['id']} is used twice" if ids.include?(entry['id'])
        raise ArgumentError, 'A comment context must be short text' if entry.key?('context') && !(entry['context'].is_a?(String) && entry['context'].length <= 1000)
        raise ArgumentError, "Comment #{entry['id']} follows #{entry['follows'].inspect}, which is not a comment of this review" if entry.key?('follows') && !known.include?(entry['follows'])
        ids << entry['id']
        entry
      end
      author = agent(options, state)
      contexts = comments.to_h { |entry| [entry['id'], entry['context']] }
      model, effort = own_model(options, state)
      comments = comments.map { |entry| entry.except('context').merge({'agent' => author, 'model' => model, 'effort' => effort}.compact) }
      entry = history['revisions'].last
      key = State.review_key(entry['fingerprint'], history['name'], entry['number'])
      state.post_comments(key, comments)
      puts "Posted #{comments.length == 1 ? "comment #{comments.first['id']}" : "#{comments.length} comments"} to the open review."
      puts ask_others(directory, comments, author, contexts, key: key)
    end

    # What the change looks like in the running app, as the agent saw it in a tab of its own. The
    # open page shows each one at once: in Seen in the app, or on the comment it belongs to. The next
    # saved revision keeps them.
    def screenshot(state, options, directory)
      require_relative '../../scripts/series'
      history = ReviewSeries.manifest(directory)
      if options[:none]
        raise ArgumentError, 'Say in a few words why this review has no screenshot of the app' if options[:none].strip.empty? || options[:none].length > 200
        entry = history['revisions'].last
        state.no_screenshots(State.review_key(entry['fingerprint'], history['name'], entry['number']), options[:none].strip)
        return puts('Noted why there are no screenshots; the open page says so under What changed.')
      end
      file = options[:file] && File.expand_path(options[:file])
      raw = file ? File.read(file) : ($stdin.tty? ? raise(ArgumentError, 'Give the screenshot JSON with --file or on stdin, or --none REASON') : $stdin.read)
      input = JSON.parse(raw)
      payload = ReviewSeries.latest(directory, history)
      review = payload.fetch('review')
      author = agent(options, state)
      existing = ReviewSeries.with_screenshots(directory, history, review)
      shots = ReviewScreenshots.store(input.is_a?(Array) ? input : [input], snapshot: payload.fetch('snapshot'), comments: ReviewSeries.with_posted(directory, history, review),
                                      existing: existing, directory: directory, base: file ? File.dirname(file) : Dir.pwd, steps: ReviewScreenshots.step_titles(review))
      entry = history['revisions'].last
      state.post_screenshots(State.review_key(entry['fingerprint'], history['name'], entry['number']), shots.map { |shot| shot.merge({'agent' => author}.compact) })
      on_steps, shots_left = shots.partition { |shot| ReviewScreenshots.picture?(shot) }
      on_comments, shown = shots_left.partition { |shot| shot['comment_id'] }
      where = []
      where << "#{on_steps.length} in the guide (#{on_steps.map { |shot| "#{shot['hunk'] ? "the note on #{shot['hunk']}" : "\"#{shot['step']}\""}, #{shot['side']}" }.join('; ')})" if on_steps.any?
      where << "#{shown.length} in Seen in the app" if shown.any?
      where << "#{on_comments.length} on #{on_comments.map { |shot| shot['comment_id'] }.uniq.join(', ')}" if on_comments.any?
      puts "Posted #{shots.length == 1 ? 'the screenshot' : "#{shots.length} screenshots"} to the open review (#{where.join(', ')}); the next save of the review keeps #{shots.length == 1 ? 'it' : 'them'}."
      # Two different captures of one page are shown as two items; the same file posted twice is one.
      fresh = ReviewScreenshots.embedded(directory, shots)
      all = existing.reject { |shot| fresh.any? { |own| own['id'] == shot['id'] } } + fresh
      told = [] # a pair in one batch is said once
      # A step's before and after are the same page by design.
      fresh.select { |shot| shot['page'] && !ReviewScreenshots.picture?(shot) }.each do |shot|
        retaken = all.select { |other| other['id'] != shot['id'] && !ReviewScreenshots.picture?(other) && other['page'] == shot['page'] && other['data_uri'] != shot['data_uri'] }.map { |other| other['id'] } - told
        next if retaken.empty?
        told << shot['id']
        puts "Heads up: #{shot['id']} is a second capture of #{shot['page']}, which #{retaken.join(', ')} already #{retaken.length == 1 ? 'shows' : 'show'}. If it shows the same state, post that same image file again instead of this retake (one image posted twice appears once, with both its links); keep it only when the state differs."
      end
    end

    # Brings the review up to the code as it is now and says what changed, so whoever ran it can
    # comment on the new ranges. No analysis is written here.
    def sync(options, directory)
      require_relative '../../scripts/series'
      history = ReviewSeries.manifest(directory)
      # Asked to update from a pull request the review does not name yet: linking it does both.
      unlinked = options[:pull_request] && ReviewSeries.unlinked?(history, ReviewSeries.latest(directory, history))
      return switch(history, directory, options) if options[:switch] || unlinked
      pull = {}
      if options[:pull_request]
        require_relative 'github'
        begin pull = GitHub.new(directory).pushed(history.fetch('repo'))
        rescue GitHub::Error => error
          raise ArgumentError, error.message
        end
      end
      result = ReviewSeries.sync(repo: history.fetch('repo'), name: history.fetch('name'), follow: options[:follow] == true, head: pull['head'], base: pull['base'])
      return puts("Revision #{result['revision']} already shows the code as it is. Nothing to update.") if result['status'] == 'unchanged'
      puts [ReviewSeries.sync_brief(result), SYNC_RULE, sync_commands(flags(options)), 'The open page offers the new revision by itself. Comments and progress came along.'].join("\n\n")
    end

    # A review of the checkout becomes its branch's pull request's, found on GitHub (Switch to the
    # pull request in the page).
    def switch(history, directory, options)
      require_relative 'github'
      pull = begin GitHub.new(directory).branch_pull(history.fetch('repo'), history.fetch('branch'))
             rescue GitHub::Error => error
               raise ArgumentError, error.message
             end
      raise ArgumentError, 'This branch has no open pull request on GitHub yet. Push it and open one first.' unless pull
      result = ReviewSeries.switch(repo: history.fetch('repo'), name: history.fetch('name'), pull: pull)
      briefs = [result['pull_request'], result].compact.select { |saved| Array(saved['unreviewed']).any? }.map { |saved| ReviewSeries.sync_brief(saved) }
      puts [result['summary'], *briefs, (SYNC_RULE if briefs.any?), (sync_commands(flags(options)) if briefs.any?), 'The open page offers the new revision by itself. Comments and progress came along.'].compact.join("\n\n")
    end

    # The Risk ranking: the open page shows it at once. While the review is in progress `dcr series
    # finish` keeps it; on a finished one (the reviewer asked to rank it again) it lives beside it.
    # --none says no file stands out.
    def risk_ranking(state, options, directory)
      require_relative '../../scripts/series'
      history = ReviewSeries.manifest(directory)
      payload = ReviewSeries.latest(directory, history)
      entry = history['revisions'].last
      key = State.review_key(entry['fingerprint'], history['name'], entry['number'])
      if options[:none]
        raise ArgumentError, 'Say in a few words why no file stands out' if options[:none].strip.empty? || options[:none].length > 200
        state.post_risk_ranking(key, {'none' => options[:none].strip})
        return puts('No risky files for this review; the open page says so.')
      end
      raw = options[:file] ? File.read(File.expand_path(options[:file])) : ($stdin.tty? ? raise(ArgumentError, 'Give the ranking JSON with --file or on stdin, or --none REASON') : $stdin.read)
      ranking = JSON.parse(raw)
      DynamicReviews.validate_risk_ranking(ranking, payload['snapshot'].fetch('files').to_h { |file| [file['id'], file] })
      state.post_risk_ranking(key, ranking)
      kept = payload.dig('review', 'status') == 'in_progress' ? '`dcr series finish` keeps it' : 'saved revisions keep what they had'
      count = ranking['files'].length
      puts "Posted the risk ranking (#{count} #{count == 1 ? 'file' : 'files'}) to the open review; #{kept}."
    end

    # Each comment is checked by the reviewer's adversaries in the background; the answers appear in
    # the open page as they arrive. The log next to the review says what went wrong, if anything.
    def ask_others(directory, comments, author, contexts = {}, key:, outcome: false)
      require_relative 'second_opinion'
      panel = SecondOpinion.panel(State.new(directory), author, comments.first).map { |entry| Agents.name(entry['agent']) }
      return NO_ADVERSARIES if panel.empty?
      File.open(File.join(directory, '.second-opinions.log'), 'a', 0o600) do |log|
        comments.each do |comment|
          command = [RbConfig.ruby, DCR_BIN, 'second-opinion', '--dir', directory, '--key', key, outcome ? '--outcome' : '--comment', comment['id']]
          command += ['--agent', author] if author
          command += ['--context', contexts[comment['id']]] if contexts[comment['id']]
          Process.detach(Process.spawn(*command, in: File::NULL, out: log, err: log, pgroup: true))
        end
      end
      "Asked #{panel.first} to check #{comments.length == 1 ? 'it' : 'them'}#{panel.length > 1 ? " (#{panel.drop(1).join(' and ')} weigh in on the side)" : ''}; their answers appear in the page."
    end

    NO_ADVERSARIES = 'No eligible adversaries. The reviewer can choose them in Agents.'

    def second_opinion(options, directory, parser)
      raise ArgumentError, parser.to_s unless options[:comments] || options[:outcome]
      require_relative 'second_opinion'
      if options[:outcome]
        answers = SecondOpinion.outcome(series_dir: directory, key: options[:key], id: options[:outcome], author: agent(options) || 'agent')
        return puts(answers.empty? ? NO_ADVERSARIES : "#{options[:outcome]}: #{answers.map { |slug, said| "#{Agents.name(slug)} #{said}" }.join(', ')}")
      end
      results = SecondOpinion.run(series_dir: directory, key: options[:key], initial: !!options[:key], comment_ids: options[:comments], author: agent(options) || 'agent', context: options[:context])
      return puts(NO_ADVERSARIES) if results.empty?
      results.each { |id, answers| puts "#{id}: #{answers.map { |slug, outcome| "#{Agents.name(slug)} #{outcome}" }.join(', ')}" }
    end

    # Who is running this command: --agent, what its CLI left in the environment, or the listener.
    def agent(options, state = nil) = options[:agent] || Agents.detect || state&.listener

    # The model and effort behind a comment or reply: what the agent said, else what it said while
    # listening (the same agent, still on the same model).
    def own_model(options, state)
      return [options[:model], options[:effort]] if options[:model]
      said = state&.listener_model
      said && agent(options, state) == state.listener ? said.values_at('model', 'effort') : [nil, options[:effort]]
    end

    def model_option(value, what)
      value = value.to_s.strip
      pattern = what == 'model' ? %r{\A[\w.:/@#+-]{1,80}\z} : /\A[a-z]{2,12}\z/
      raise ArgumentError, "--#{what} is a short name like #{what == 'model' ? 'claude-opus-5-5' : 'high'}" unless value.match?(pattern)
      value
    end

    # Served reviews keep running in the background until stopped. This stops the review server of one
    # series (or every one with --all) and the `dcr wait` listening for it. A server removes its tailnet
    # share as it exits; a stopped review stays readable as its saved HTML.
    def stop(options, parser)
      found = review_processes
      unless options[:all]
        directory = directory(options, parser)
        name = File.basename(directory)
        # The same series name in another checkout (a scratch copy, another worktree) is another review.
        found = found.select { |pid, command| command.include?(directory) || (command.match?(/--name #{Regexp.escape(name)}(?:\s|\z)/) && same_repo?(pid, command, File.dirname(File.dirname(directory)))) }
      end
      return puts(options[:all] ? 'No review is being served on this computer.' : "No server or wait is running for #{File.basename(directory)}.") if found.empty?
      found.each_key { |pid| Process.kill('TERM', pid) rescue nil }
      deadline = Time.now + 5
      sleep 0.2 while Time.now < deadline && found.keys.any? { |pid| (Process.kill(0, pid) rescue false) }
      servers = found.count { |_, command| serving?(command) }
      puts "Stopped #{servers} review server(s) and #{found.length - servers} wait(s)#{options[:all] ? ' on this computer' : " for #{File.basename(directory)}"}."
    end

    # Whether a process's --repo is this repository: a relative one (`--repo .`) is read from where the
    # process runs. A process whose repository cannot be told is not taken for this one.
    def same_repo?(pid, command, repo)
      given = command[/--repo[ =](\S+)/, 1] or return false
      unless given.start_with?('/')
        out, = Open3.capture2('lsof', '-a', '-p', pid.to_s, '-d', 'cwd', '-Fn')
        cwd = out.lines.find { |line| line.start_with?('n') }&.then { |line| line[1..].strip } or return false
        given = File.join(cwd, given)
      end
      File.realpath(given) == File.realpath(repo)
    rescue SystemCallError
      false
    end

    # [pid => command] of review servers (`dcr serve`) and `dcr wait` listeners, from any installed copy.
    def review_processes
      out, = Open3.capture2('ps', '-eo', 'pid=,command=')
      out.lines.filter_map do |line|
        pid, command = line.strip.split(' ', 2)
        next unless command && pid.to_i != Process.pid
        [pid.to_i, command] if serving?(command) || command.match?(%r{bin/dcr\s+wait\b})
      end.to_h
    end

    # `dcr serve`, including one started by an older copy, which ran it as qa_capture.rb.
    def serving?(command) = command.match?(%r{bin/dcr\s+serve\b}) || command.include?('scripts/qa_capture.rb') && !command.match?(/qa_capture\.rb\s+control\b/)

    # What the agent quotes to the reviewer, who may be on another device: the addresses of the served review.
    def link(directory)
      endpoint = File.join(directory, '.serve.json')
      raise ArgumentError, 'The review is not being served. Run `dcr serve` first.' unless File.file?(endpoint)
      served = JSON.parse(File.read(endpoint))
      require_relative 'workspace'
      workspace = Workspace.find(File.expand_path('../..', directory))&.dig('name')
      puts "Workspace: #{workspace}" if workspace
      puts "On this computer: http://127.0.0.1:#{served.fetch('port')}/#overview"
      puts served['shared'] ? "On your tailnet: #{served['shared']}/#overview" : 'Not shared on your tailnet (serve with --share to open it from your other devices).'
    end

    # Once the review is open in the agent's browser tab: show it to the reviewer, wherever they are.
    def focus(directory)
      require_relative 'focus'
      browser = Focus.served(directory)
      puts "Brought the review to the front in #{browser}."
    end

    # --outcome: what became of a comment once the code changed. It is said of the latest revision,
    # on a comment that may have no conversation yet, and the reviewer's adversaries then check it.
    def reply(state, options, argv, parser)
      id, *words = argv
      raise ArgumentError, parser.to_s unless id && !words.empty?
      model, effort = own_model(options, state)
      author = agent(options, state)
      key = options[:key]
      if options[:outcome] && !key
        require_relative '../../scripts/series'
        series = directory(options, parser)
        history = ReviewSeries.manifest(series)
        latest = history['revisions'].last
        key = State.review_key(latest['fingerprint'], history['name'], latest['number'])
        known = ReviewSeries.with_posted(series, history, ReviewSeries.latest(series, history)['review']) + Array(state.read.dig('blobs', key, 'personalComments'))
        raise ArgumentError, "No comment #{id} in this review. Give the id of the comment the outcome is about." unless known.any? { |comment| comment['id'] == id }
      end
      message = state.agent_reply(id, words.join(' '), key: key, agent: author, model: model, effort: effort, outcome: options[:outcome], title: options[:title])
      checks = ask_others(File.dirname(state.path), [message.merge('id' => id)], author, key: key, outcome: true) if options[:outcome]
      return puts(JSON.generate(message)) if options[:json]
      puts "Replied to #{id}#{" (#{options[:outcome]})" if options[:outcome]}."
      puts checks if checks
      queued = state.queued_count
      puts "#{queued} more #{queued == 1 ? 'fix is' : 'fixes are'} queued. Run `dcr wait` for the next one." if queued.positive?
    end

    # The reviewer's own comments and the comments from GitHub get a short title written from the
    # whole message, as the page asks for on its own; this writes them for comments made before
    # that, or again with --all.
    def titles(state, options, series)
      require_relative '../../scripts/series'
      require_relative 'titles'
      history = ReviewSeries.manifest(series)
      agent = options[:agent] || Titles.writer(state.listener) or raise ArgumentError, 'No agent CLI on this computer can write a title'
      written = 0
      made = {} # a comment carried across revisions is titled once, the same in each
      history['revisions'].each do |revision|
        key = State.review_key(revision['fingerprint'], history['name'], revision['number'])
        Array(state.read.dig('blobs', key, 'personalComments')).each do |comment|
          next if !options[:all] && state.read.dig('threads', key, comment['id'], 'title')
          text = [comment['subject'], comment['discussion']].compact.join("\n\n").strip
          next if text.empty?
          known = made.key?(comment['id'])
          made[comment['id']] ||= Titles.make(text, agent: agent)
          state.set_title(key, comment['id'], made[comment['id']])
          next if known
          puts "#{comment['id']}: #{made[comment['id']]}"
          written += 1
        end
        # The comments people wrote on GitHub, from their whole thread.
        Array(state.read.dig('comments', key)).select { |comment| comment['author'] }.each do |comment|
          thread = state.read.dig('threads', key, comment['id']) || {}
          next if !options[:all] && thread['title']
          replies = Array(thread['messages']).filter_map { |message| message['body'] }
          text = [comment['subject'], comment['discussion'], (Titles::REPLIES unless replies.empty?), *replies].compact.join("\n\n").strip
          next if text.empty?
          known = made.key?(comment['id'])
          made[comment['id']] ||= Titles.make(text, agent: agent)
          state.set_title(key, comment['id'], made[comment['id']])
          next if known
          puts "#{comment['id']}: #{made[comment['id']]}"
          written += 1
        end
      end
      puts written.zero? ? 'Every comment already has a title.' : "Wrote #{written} #{written == 1 ? 'title' : 'titles'} with #{Agents.name(agent)}. Open pages show them within a few seconds."
    end

    def progress(state, argv, parser)
      id, *words = argv
      raise ArgumentError, parser.to_s unless id && !words.empty?
      state.progress(id, words.join(' '))
      puts 'Shown in the page.'
    end

  end
end
