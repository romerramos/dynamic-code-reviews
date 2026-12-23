# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'securerandom'
require 'time'
require_relative 'agents'
require_relative 'previews'

module DCR
  # Review state shared by the live server and the terminal commands: the browser's
  # saved progress per snapshot, conversation threads and the queue of messages waiting
  # for the agent. One JSON file next to the saved report, changed only under a file lock,
  # so `dcr reply` works even when the server is stopped.
  class State
    FILE = 'state.json'
    MAX_BYTES = 8 * 1024 * 1024
    ID = /\A[A-Za-z0-9_.:-]{1,120}\z/
    KEY = /\A[A-Za-z0-9_.:-]{1,300}\z/
    AUTHORS = %w[user agent].freeze # 'person' too: someone else, who said it on GitHub (see #github_arrived)

    def self.empty = {'version' => 1, 'rev' => 0, 'blobs' => {}, 'threads' => {}, 'previews' => {}, 'comments' => {}, 'screenshots' => {}, 'no_screenshots' => {}, 'risk_rankings' => {}, 'verdicts' => {}, 'github' => {}, 'outbox' => [], 'acked' => 0, 'seq' => 0}

    # The key the page saves a revision's progress under (see LiveTools.progressKey).
    def self.review_key(fingerprint, series, number) = "dynamic-review:#{fingerprint}:#{series}:#{number}"

    attr_reader :path

    def initialize(directory)
      @directory = File.expand_path(directory)
      raise ArgumentError, 'The review directory must not be a symlink' if File.symlink?(@directory)
      @path = File.join(@directory, FILE)
    end

    def read
      return self.class.empty unless File.file?(@path)
      self.class.empty.merge(JSON.parse(File.read(@path)))
    end

    # Cheap change detector for pollers, independent of the lock.
    def stamp = File.file?(@path) ? [File.mtime(@path).to_f, File.size(@path)] : nil

    # Yields the state, saves it atomically when the block changes it, and returns the
    # block's value. The revision counter moves on every change so pollers can wait on it.
    def update
      FileUtils.mkdir_p(@directory)
      File.open(File.join(@directory, "#{FILE}.lock"), File::RDWR | File::CREAT, 0o600) do |lock|
        lock.flock(File::LOCK_EX)
        state = read
        before = JSON.generate(state)
        result = yield state
        unless JSON.generate(state) == before
          state['rev'] = state['rev'].to_i + 1
          write(state)
        end
        result
      end
    end

    def write(state)
      text = JSON.generate(state)
      raise ArgumentError, 'Review state is too large' if text.bytesize > MAX_BYTES
      temporary = "#{@path}.#{Process.pid}.tmp"
      File.write(temporary, text, perm: 0o600)
      File.rename(temporary, @path)
    ensure
      File.unlink(temporary) if temporary && File.file?(temporary)
    end

    # --- is an agent listening --------------------------------------------------------

    # `dcr wait` touches this while it blocks and removes it when it returns, so the page can say
    # whether anything is ready to answer. Not part of the saved state: it changes every second.
    LISTENING = '.listening'
    LISTENING_SECONDS = 4

    # agent: who is listening (claude, codex, ...), so the page can say so by name; model and effort:
    # what it runs on, when it said, so the reader knows whose judgement they are reading.
    # since: when that wait started. One review has one listener: the wait that started last.
    def heartbeat(agent = nil, model = nil, effort = nil, since: nil)
      FileUtils.mkdir_p(@directory)
      File.write(File.join(@directory, LISTENING), [Time.now.to_f, agent || '-', model || '-', effort || '-', since || '-'].join(' '), perm: 0o600)
    end

    # A wait started after `since` is listening now, so the older one must stop reading messages.
    def superseded?(since) = listening_fields[3].to_f > since

    # Removes the heartbeat only when it is this wait's, never a newer listener's.
    def clear_heartbeat(since = nil)
      path = File.join(@directory, LISTENING)
      owner = File.read(path).split[4]
      File.unlink(path) if since.nil? || owner.nil? || owner == '-' || owner.to_f == since
    rescue Errno::ENOENT
      nil
    end

    def listening?
      path = File.join(@directory, LISTENING)
      File.file?(path) && Time.now - File.mtime(path) < LISTENING_SECONDS
    end

    # The agent listening right now, when it said who it is.
    def listener = listening_fields[0]

    # {'model', 'effort'} the listening agent said it runs on, or nil.
    def listener_model
      model, effort = listening_fields[1, 2]
      model ? {'model' => model, 'effort' => effort}.compact : nil
    end

    def listening_fields
      return [] unless listening?
      File.read(File.join(@directory, LISTENING)).split.drop(1).map { |field| field == '-' ? nil : field }
    rescue Errno::ENOENT
      []
    end

    # --- browser progress -------------------------------------------------------------

    # base: the copy the page's progress was built on (what the server seeded it with, or its last
    # save that arrived). Only what the page changed since then is applied, so a tab, browser or
    # device holding an older copy cannot put back what another one undid, nor undo what it did.
    # Returns the merged progress, for the page to draw what was saved elsewhere.
    def save_blob(key, blob, base = nil)
      check_key(key)
      raise ArgumentError, 'Saved progress must be an object' unless blob.is_a?(Hash)
      raise ArgumentError, 'The progress a save was built on must be an object' unless base.nil? || base.is_a?(Hash)
      update { |state| state['blobs'][key] = state['blobs'][key] ? self.class.merge(state['blobs'][key], base || {}, blob) : blob }
    end

    MISSING = Object.new.freeze

    # A three-way merge of saved progress: what is saved (theirs), what a page built on (base), and
    # what it sends (mine). A part it did not change keeps what is saved. Lists of names (viewed
    # files, resolved comments) and of entries with an id (its own comments) take only its additions
    # and removals; an object, each of its fields. Anything else it changed is its own.
    def self.merge(theirs, base, mine)
      return theirs if mine == base
      if mine.is_a?(Hash) && theirs.is_a?(Hash)
        base = {} unless base.is_a?(Hash)
        (theirs.keys | mine.keys).each_with_object({}) do |name, out|
          value = merge(theirs.fetch(name, MISSING), base.fetch(name, MISSING), mine.fetch(name, MISSING))
          out[name] = value unless value.equal?(MISSING)
        end
      elsif mine.is_a?(Array) && theirs.is_a?(Array)
        base = [] unless base.is_a?(Array)
        all = theirs + base + mine
        if all.all? { |item| item.is_a?(Hash) && item.key?('id') }
          by_id = ->(list) { list.to_h { |item| [item['id'], item] } }
          saved, built, sent = by_id.(theirs), by_id.(base), by_id.(mine)
          (saved.keys | sent.keys).filter_map do |id|
            value = merge(saved.fetch(id, MISSING), built.fetch(id, MISSING), sent.fetch(id, MISSING))
            value unless value.equal?(MISSING)
          end
        elsif all.none? { |item| item.is_a?(Hash) || item.is_a?(Array) }
          (theirs - (base - mine)) | (mine - base)
        else
          mine
        end
      else
        mine
      end
    end

    # Progress found elsewhere (the archive, an earlier revision), for a key that has none yet:
    # what the reviewer saved here always wins.
    def seed_blob(key, blob)
      check_key(key)
      return unless blob.is_a?(Hash)
      update { |state| state['blobs'][key] ||= blob }
    end

    # A series saved when evidence or analysis of the same code still added a revision: such a
    # revision keeps the reviewer's progress and conversations. A different snapshot keeps them
    # only when the review was updated to it (carry_changed); otherwise it starts fresh.
    def carry_forward(series, revisions)
      pairs = revisions.sort_by { |revision| revision['number'] }.each_cons(2).select { |old, new| old['fingerprint'] == new['fingerprint'] }
      return if pairs.empty?
      key = ->(revision) { self.class.review_key(revision['fingerprint'], series, revision['number']) }
      update do |state|
        pairs.each do |old, new|
          from, to = key.call(old), key.call(new)
          state['blobs'][to] ||= Marshal.load(Marshal.dump(state['blobs'][from])) if state['blobs'][from]
          state['threads'][to] ||= Marshal.load(Marshal.dump(state['threads'][from])) if state['threads'][from]
          state['previews'][to] ||= Marshal.load(Marshal.dump(state['previews'][from])) if state['previews'][from]
        end
      end
    end

    # The review was updated to changed code (`dcr sync`): the reader's progress, comments and
    # conversations go to the new revision. kept: the paths whose diff is the same, which stay
    # viewed and keep a drawn preview. A changed file is no longer one JevMyPR marked reviewed
    # (autoReviewed), so its verdict on the new code marks it again. The block places one of the
    # reader's comments on the new code.
    # also: an earlier revision with exactly the new code. The files read there stay read, and what
    # became of each comment there (its outcome and what was said of it) is its outcome again; what
    # was said since stays in the conversation, as history.
    def carry_changed(from, to, kept, also: nil)
      check_key(to)
      update do |state|
        if (blob = state['blobs'][from])
          seen = also ? state['blobs'][also] || {} : {}
          state['blobs'][to] = Marshal.load(Marshal.dump(blob)).merge(
            'personalComments' => Array(blob['personalComments']).map { |comment| yield comment },
            'viewedFiles' => (Array(blob['viewedFiles']) & kept) | Array(seen['viewedFiles']),
            'autoReviewed' => (Array(blob['autoReviewed']) & kept) | Array(seen['autoReviewed'])
          )
        end
        %w[threads github].each { |part| state[part][to] = Marshal.load(Marshal.dump(state[part][from])) if state[part][from] }
        state['previews'][to] = state['previews'][from].slice(*kept) if state['previews'][from]
        (state['threads'][also] || {}).each { |id, then_thread| restore_outcome(state['threads'][to] ||= {}, id, then_thread) } if also
      end
    end

    # A comment's outcome as it was in an earlier revision of the same code. Messages that the
    # conversation has since are kept; those about a later outcome become history.
    def restore_outcome(threads, id, then_thread)
      thread = threads[id]
      return unless thread
      thread.delete('outcome')
      Array(thread['messages']).each { |message| message['about'] = 'earlier-outcome' if message['about'] == 'outcome' }
      (thread['opinions'] || {}).each_value { |opinion| opinion['about'] = 'earlier-outcome' if opinion['about'] == 'outcome' }
      return unless then_thread['outcome']
      thread['outcome'] = Marshal.load(Marshal.dump(then_thread['outcome']))
      said = Array(then_thread['messages']).select { |message| message['about'] == 'outcome' }.map { |message| message['id'] }
      Array(thread['messages']).each { |message| message['about'] = 'outcome' if said.include?(message['id']) }
      (then_thread['opinions'] || {}).each { |agent, opinion| (thread['opinions'] ||= {})[agent] = Marshal.load(Marshal.dump(opinion)) if opinion['about'] == 'outcome' }
    end

    # A revision saved again for the same code under another commit: everything kept for it,
    # and what is still on its way to the agent, follows it to its new key.
    def rekey(from, to)
      check_key(to)
      update do |state|
        moved = state['moved'] ||= {}
        # Progress kept beside the review's own (`KEY:try-seen`) moves with it.
        state.each_value do |part|
          next unless part.is_a?(Hash) && !part.equal?(moved)
          part.keys.select { |name| name == from || name.start_with?("#{from}:") }.each { |name| part[to + name.delete_prefix(from)] = part.delete(name) }
        end
        state['outbox'].each { |entry| entry['key'] = to if entry['key'] == from }
        # Agents asked before the move still answer under the old key: it points here, one hop, so
        # their answers reach the thread the page reads instead of a copy nobody sees.
        moved.delete(to)
        moved.transform_values! { |key| key == from ? to : key }
        moved[from] = to
      end
    end

    # Where a key's review is now, after any rekey since it was handed out; a key kept beside the
    # review's own (`KEY:try-seen`) goes with it.
    def current(state, key)
      moved = state['moved'] || {}
      return moved[key] if moved.key?(key)
      from = key.is_a?(String) && moved.keys.find { |old| key.start_with?("#{old}:") }
      from ? moved[from] + key.delete_prefix(from) : key
    end

    # The reviewer updated the review from the page: the agent is handed what changed, to comment on it.
    def code_updated(key, text)
      check_key(key)
      update { |state| enqueue(state, 'sync', key, [], text) }
    end

    # --- threads ----------------------------------------------------------------------

    def thread(state, key, id)
      check_key(key)
      raise ArgumentError, 'Invalid thread id' unless id.to_s.match?(ID)
      state['threads'][key] ||= {}
      state['threads'][key][id] ||= {'delivery' => 'draft', 'live' => false, 'messages' => []}
    end

    # agent: which agent wrote an agent message (claude, codex, ...). role 'adversary' marks the
    # second opinion that challenges a comment; it is not an answer to the reviewer.
    # outcome: what the agent found became of the comment once the code changed (OUTCOMES).
    # about 'outcome' marks a second opinion on that, not on the comment itself.
    def add_message(state, key, id, author, body, agent: nil, role: nil, verdict: nil, model: nil, effort: nil, outcome: nil, about: nil)
      raise ArgumentError, 'Invalid author' unless AUTHORS.include?(author)
      body = text(body)
      thread = thread(state, key, id)
      message = {'id' => SecureRandom.hex(6), 'author' => author, 'body' => body, 'at' => Time.now.utc.iso8601}
      message['agent'] = Agents.check(agent) if agent && author == 'agent'
      message.merge!({'model' => model, 'effort' => effort}.compact) if author == 'agent' # whose judgement it is
      message['role'] = role if role
      message['verdict'] = verdict if verdict
      message.merge!({'outcome' => outcome, 'about' => about}.compact)
      thread['messages'] << message
      thread['delivery'] = 'answered' if author == 'agent' && role.nil?
      message
    end

    def text(body)
      body = body.to_s.strip
      raise ArgumentError, 'A message cannot be empty' if body.empty?
      raise ArgumentError, 'A message is limited to 20,000 characters' if body.length > 20_000
      body
    end

    # Queues the browser-built text for the agent and makes the thread live, so later user
    # messages in it reach the agent without another click.
    # A comment made on the running app has no code card to live on: its first message is the
    # comment itself, and its anchor (element, page, element text, still) is kept on the thread.
    def send_items(key, items)
      raise ArgumentError, 'Nothing to send' if !items.is_a?(Array) || items.empty? || items.length > 200
      update do |state|
        items.map do |item|
          id = item['id'].to_s
          anchor = app_anchor(item['anchor']) if item.key?('anchor')
          add_message(state, key, id, 'user', item['message']) if item.key?('message')
          thread(state, key, id).merge!('delivery' => 'sent', 'live' => true)
          thread(state, key, id)['anchor'] = anchor if anchor
          enqueue(state, 'send', key, [id], item['text'].to_s)
        end
      end
    end

    APP_ANCHOR = {'selector' => 500, 'path' => 2000, 'text' => 300, 'tag' => 40, 'kind' => 10, 'still' => 1000}.freeze

    def app_anchor(value)
      raise ArgumentError, 'An app anchor must be an object' unless value.is_a?(Hash)
      raise ArgumentError, 'An app anchor needs a selector and a page' unless value['selector'].is_a?(String) && value['path'].is_a?(String)
      raise ArgumentError, 'An app anchor kind is element, clip, still or request' if value.key?('kind') && !%w[element clip still request].include?(value['kind'])
      value.slice(*APP_ANCHOR.keys).each_with_object({}) do |(name, text), out|
        raise ArgumentError, "Invalid app anchor #{name}" unless text.is_a?(String) && text.length <= APP_ANCHOR[name]
        out[name] = text
      end
    end

    # A user message in a thread. Live threads queue it for the agent immediately.
    def user_message(key, id, body)
      update do |state|
        message = add_message(state, key, id, 'user', body)
        thread = thread(state, key, id)
        if thread['live']
          thread['delivery'] = 'sent'
          enqueue(state, 'send', key, [id], "Follow-up in thread #{id}:\n\n#{message['body']}")
        end
        message
      end
    end

    # outcome: the agent's finding on a comment after the code changed; it stays on the thread
    # with the revision it was said of, and ends a fix the reviewer asked for. It resolves
    # nothing: the reviewer does.
    TITLE_LIMIT = 80

    # title: a short name for the reviewer's own question, which the page lists it by.
    def agent_reply(id, body, key: nil, agent: nil, model: nil, effort: nil, outcome: nil, title: nil)
      raise ArgumentError, "An outcome is one of: #{OUTCOMES.join(', ')}" unless outcome.nil? || OUTCOMES.include?(outcome)
      title = title.to_s.gsub(/\s+/, ' ').strip
      raise ArgumentError, "A title is limited to #{TITLE_LIMIT} characters" if title.length > TITLE_LIMIT
      update do |state|
        # A thread carried across revisions exists under several keys; the reviewer reads the newest.
        key ||= state['threads'].select { |_, threads| threads.key?(id) }.keys.max_by { |name| name.split(':').last.to_i }
        raise ArgumentError, "No thread #{id}. Reply to an id printed by `dcr wait`." unless key
        message = add_message(state, key, id, 'agent', body, agent: agent, model: model, effort: effort, outcome: outcome)
        thread = thread(state, key, id)
        unless title.empty?
          thread['title'] = title
          own_title(state, key, id, title)
        end
        if outcome
          thread['outcome'] = {'verdict' => outcome, 'revision' => key.split(':').last.to_i, 'at' => message['at'], 'agent' => message['agent']}.compact
          # A queued fix another change dealt with is over; one that still applies keeps its place.
          thread['fix'] = thread['fix'].slice('at').merge('state' => 'done') if thread['fix'] && !(thread['fix']['state'] == 'queued' && outcome == 'still-applies')
        elsif thread.dig('fix', 'state') == 'requested'
          # The agent answered without changing code (the comment is wrong, or the fix needs the
          # reviewer's decision): the fix is over, so it no longer holds the others back.
          thread['fix']['state'] = 'declined'
        end
        message
      end
    end

    # A short title for the reviewer's own comment (from Titles, or the agent's `reply --title`).
    # keep: leave a title already there, as a written one arriving late must not replace the agent's.
    def set_title(key, id, title, keep: false)
      title = title.to_s.gsub(/\s+/, ' ').strip
      raise ArgumentError, 'A title cannot be empty' if title.empty?
      raise ArgumentError, "A title is limited to #{TITLE_LIMIT} characters" if title.length > TITLE_LIMIT
      update do |state|
        thread = thread(state, key, id)
        thread['title'] = title unless keep && thread['title']
        own_title(state, key, id, thread['title'])
        thread['title']
      end
    end

    # The title also goes on the comment in the saved progress, which the page is given before its
    # scripts run, so it draws the title from the first paint.
    def own_title(state, key, id, title)
      comment = Array(state.dig('blobs', key, 'personalComments')).find { |entry| entry['id'] == id }
      comment['title'] = title if comment
    end

    PROGRESS_KEPT = 12

    # A short line on what the agent is doing in a running task (signing in, making data), for the
    # page to show while nothing is recorded yet. Not a message: it never answers the thread.
    def progress(id, line)
      line = line.to_s.gsub(/\s+/, ' ').strip
      raise ArgumentError, 'A progress line cannot be empty' if line.empty?
      raise ArgumentError, 'A progress line is limited to 160 characters' if line.length > 160
      update do |state|
        key = state['threads'].select { |_, threads| threads.key?(id) }.keys.max_by { |name| name.split(':').last.to_i }
        raise ArgumentError, "No thread #{id}. Give the QA thread's id." unless key
        thread = thread(state, key, id)
        entry = {'at' => Time.now.utc.iso8601, 'text' => line}
        thread['progress'] = (Array(thread['progress']) << entry).last(PROGRESS_KEPT)
        entry
      end
    end

    OUTCOMES = %w[addressed still-applies not-relevant].freeze
    SIDES = %w[dealt applies].freeze

    # The reviewer closed a comment whose code changed: the side they took (it is dealt with, or
    # it still applies), kept beside what each agent had said, so how often they side with whom
    # can be counted later. said: {agent => the side it took}, as the thread has them now.
    def closed(key, id, side)
      raise ArgumentError, "A comment is closed as one of: #{SIDES.join(', ')}" unless SIDES.include?(side)
      update do |state|
        thread = thread(state, key, id)
        raise ArgumentError, 'Nobody said what became of this comment yet' unless thread['outcome']
        # An agent that checked on its own agreed or not with the review's agent: its side is that one, or the other.
        own = thread['outcome']['verdict'] == 'still-applies' ? 'applies' : 'dealt'
        sided = ->(verdict) { verdict == 'agree' ? own : verdict == 'disagree' ? (SIDES - [own]).first : nil }
        said = {(thread['outcome']['agent'] || 'agent') => own}
        thread['messages'].each { |message| said[message['agent']] = sided.call(message['verdict']) if message['role'] == 'adversary' && message['about'] == 'outcome' }
        (thread['opinions'] || {}).each { |agent, opinion| said[agent] = sided.call(opinion['verdict']) if opinion['about'] == 'outcome' }
        thread['closed'] = {'side' => side, 'at' => Time.now.utc.iso8601, 'said' => said.compact}
      end
    end
    FIX_LAPSE = 3600 # seconds after which a fix nobody reported on no longer holds the others back
    FIX_QUIET = 600 # seconds without a sign of the agent after which the page takes it as interrupted

    FIX_ASKS = %w[fix apply answer].freeze # fix what it says, apply what it suggests, act on the reader's answer to it

    # The reviewer pressed Fix this, Apply this or Act on this on a comment: the agent is handed
    # the comment as a task that changes code. One runs at a time, so the next revision shows that
    # change and nothing else; asked while one runs (or others wait), it is queued, and `dcr wait`
    # hands it over in its turn (Fixes.hand_over). Asking again for one already asked changes
    # nothing but its words. note: what the reviewer added, which joins the conversation.
    # thread['fix']['state']: queued, requested (running), done or declined.
    # queue: it must wait its turn even if the one before ended meanwhile (the review was not
    # brought to the code for it).
    def request_fix(key, id, text, ask: 'fix', note: nil, queue: false)
      raise ArgumentError, "A fix asks for one of: #{FIX_ASKS.join(', ')}" unless FIX_ASKS.include?(ask)
      raise ArgumentError, 'Acting on a question needs your answer' if ask == 'answer' && note.to_s.strip.empty?
      update do |state|
        running = running_fix(state, key)
        thread = thread(state, key, id)
        add_message(state, key, id, 'user', note) unless note.to_s.strip.empty?
        if running == id
          enqueue(state, 'send', key, [id], "Follow-up in thread #{id}, on the fix you are making:\n\n#{note.strip}") unless note.to_s.strip.empty?
          next thread['fix']
        end
        waiting = (state['threads'][key] || {}).values.filter_map { |other| other.dig('fix', 'place') if other.dig('fix', 'state') == 'queued' }
        reopen(thread)
        thread.merge!('delivery' => 'sent', 'live' => true)
        if queue || running || queued_fixes(state, key).any?
          place = (thread.dig('fix', 'place') if thread.dig('fix', 'state') == 'queued') || waiting.max.to_i + 1
          thread['fix'] = {'state' => 'queued', 'at' => Time.now.utc.iso8601, 'place' => place, 'ask' => ask, 'text' => text.to_s, 'revision' => key.split(':').last.to_i}
        else
          thread['fix'] = {'state' => 'requested', 'at' => Time.now.utc.iso8601}
          enqueue(state, 'fix', key, [id], text.to_s, 'ask' => ask)
        end
        thread['fix']
      end
    end

    # A fix is running or waiting in this review, so another one waits its turn.
    def fixing?(key, state = read) = !running_fix(state, key).nil? || queued_fixes(state, key).any?

    # The comment whose fix the agent took and is changing code for now, or nil. One nobody has
    # said a word on for a while counts as interrupted, as the page says it.
    def editing(key, state = read)
      id = running_fix(state, key) or return
      fix = state.dig('threads', key, id)
      id if fix.dig('fix', 'taken_at') && Time.now - last_sign(fix) < FIX_QUIET
    end

    # [key, id] of the fix to hand over next: the first queued, when none is running.
    def next_fix(state = read)
      key = newest(state) or return
      id = queued_fixes(state, key).first
      [key, id] if id && !running_fix(state, key)
    end

    def queued_count(state = read) = (key = newest(state)) ? queued_fixes(state, key).length : 0

    # The queued fix's turn: it goes to the agent as one asked for now.
    def start_fix(key, id)
      update do |state|
        next unless queued_fixes(state, key).include?(id) && !running_fix(state, key)
        thread = thread(state, key, id)
        fix = thread['fix']
        reopen(thread)
        thread.merge!('fix' => {'state' => 'requested', 'at' => Time.now.utc.iso8601}, 'delivery' => 'sent', 'live' => true)
        enqueue(state, 'fix', key, [id], fix['text'], {'ask' => fix['ask'], 'asked_on' => fix['revision']})
      end
    end

    # Why a queued fix cannot start yet, for the page to say.
    def hold_fix(key, id, reason)
      update { |state| state.dig('threads', key, id, 'fix')&.store('held', reason) }
    end

    # --- second opinions on a comment -----------------------------------------------------
    # Other agents weigh in on a comment the review's agent left. The adversary's answer joins the
    # conversation; the rest are kept beside it as opinions, so the conversation stays short.

    # adversary: the agent that answers in the conversation; others: those that weigh in beside it.
    # A question the reviewer asks has no adversary: every agent asked answers beside the conversation.
    def await_opinions(key, id, adversary, others = [], initial: false)
      update do |state|
        thread = thread(state, key, id)
        # A click on an unchecked comment can race the automatic background check.
        next false if initial && (thread['adversary'] || thread['outcome'])
        thread['adversary'] = Agents.check(adversary) if adversary
        thread['waiting_on'] = Array(thread['waiting_on']) | ([adversary].compact + others).map { |agent| Agents.check(agent) }
        thread.delete('differ') # said of the answers to the last question
        # The page shows a wait that outlives the agents' timeout as lost, not as still typing.
        thread['asked_at'] = Time.now.utc.iso8601
      end
    end

    # verdict: agree, mostly, partly or disagree, when the answer said so. short: the answer in a sentence
    # or two, when the agent marked one; body then carries it and the details under it.
    # about 'outcome': it is said of the review agent's outcome, so what the same agent said of
    # the comment itself stays in the conversation.
    def add_opinion(key, id, agent, body, verdict: nil, short: nil, adversary: false, model: nil, effort: nil, about: nil)
      agent = Agents.check(agent)
      update do |state|
        awaiting(state, current(state, key), id, agent).each do |copy|
          thread = thread(state, copy, id)
          thread['waiting_on'] = Array(thread['waiting_on']) - [agent]
          # Asked again, an agent's newer answer replaces its earlier one.
          thread['opinions']&.delete(agent)
          if adversary
            thread['messages'].reject! { |message| message['role'] == 'adversary' && message['agent'] == agent && message['about'] == about }
            add_message(state, copy, id, 'agent', body, agent: agent, role: 'adversary', verdict: verdict, model: model, effort: effort, about: about)
          else (thread['opinions'] ||= {})[agent] = {'id' => SecureRandom.hex(6), 'body' => text(body), 'short' => short, 'verdict' => verdict, 'about' => about, 'model' => model, 'effort' => effort, 'at' => Time.now.utc.iso8601}.compact
          end
        end
      end
    end

    # kind: what the agent was asked (comment, outcome or question), to ask it the same again.
    def opinion_failed(key, id, agent, reason, adversary: false, kind: nil)
      agent = Agents.check(agent)
      update do |state|
        awaiting(state, current(state, key), id, agent).each do |copy|
          thread = thread(state, copy, id)
          thread['waiting_on'] = Array(thread['waiting_on']) - [agent]
          # A failed retry keeps the earlier answer; only a first failure is shown.
          next if thread['messages'].any? { |message| message['role'] == 'adversary' && message['agent'] == agent } || thread.dig('opinions', agent, 'body')
          (thread['opinions'] ||= {})[agent] = {'error' => reason.to_s.strip[0, 300], 'role' => (adversary ? 'adversary' : nil), 'kind' => kind, 'at' => Time.now.utc.iso8601}.compact
        end
      end
    end

    # What the review's agent said in a thread, oldest first, across the revisions that carried it.
    def answers(key, id)
      series = key.sub(/:\d+\z/, ':')
      read['threads'].select { |name, _| name.start_with?(series) }.values.flat_map { |threads| threads.dig(id, 'messages') || [] }
                     .select { |message| message['author'] == 'agent' && message['role'].nil? }.uniq { |message| message['id'] }.sort_by { |message| message['at'].to_s }
    end

    # How far each opinion agrees with the review's agent, as a judge compared them.
    # verdicts: {agent => {'body' => the answer judged (each revision's copy has its own id), 'verdict' => agree, mostly, partly, disagree or nil}}.
    # differ: where the answers differ, in a sentence. An opinion replaced since is left alone.
    # 'of' => 'answer' tells such a verdict from one given on a comment.
    def judge_opinions(key, id, verdicts, differ = nil)
      series = key.sub(/:\d+\z/, ':')
      update do |state|
        state['threads'].each do |name, threads|
          thread = threads[id] if name.start_with?(series)
          judged = verdicts.select { |agent, entry| entry['verdict'] && thread&.dig('opinions', agent, 'body') == entry['body'] }
          next if judged.empty?
          judged.each { |agent, entry| thread['opinions'][agent].merge!('verdict' => entry['verdict'], 'of' => 'answer') }
          differ ? thread['differ'] = differ.to_s.strip[0, 300] : thread.delete('differ')
        end
      end
    end

    # The key the agent was asked under, plus the same-code revisions that carried the thread
    # forward while the answer was on its way: each copy still waits on the agent.
    def awaiting(state, key, id, agent)
      series = key.sub(/:\d+\z/, ':')
      [key] | state['threads'].select { |name, threads| name.start_with?(series) && Array(threads.dig(id, 'waiting_on')).include?(agent) }.keys
    end

    def finish(key)
      update { |state| enqueue(state, 'finish', key, [], 'The reviewer finished this review round.') }
    end

    # --- comments on GitHub ----------------------------------------------------------------
    # Which comments wait in the reviewer's pending GitHub review, and which were posted (with
    # their link). Kept here, not in the browser, so every device shows the same.

    # body: the text the reviewer approved in the preview, posted in place of the comment as written.
    def github_pending(key, id, pending, body = nil)
      check_key(key)
      raise ArgumentError, 'Invalid comment id' unless id.to_s.match?(ID)
      update do |state|
        entry = github_entry(state, key)
        raise ArgumentError, 'That comment is already on GitHub' if entry['posted'].key?(id)
        if pending
          entry['pending'][id] = Time.now.utc.iso8601
          body.to_s.strip.empty? ? entry['bodies'].delete(id) : entry['bodies'][id] = text(body)
        else
          entry['pending'].delete(id)
          entry['bodies'].delete(id)
        end
        entry
      end
    end

    # A comment being rewritten in the reviewer's voice for GitHub: {'status' => 'writing'}, then
    # {'status' => 'ready', 'body', 'agent'} or {'status' => 'failed', 'error'}.
    def github_draft(key, id, draft)
      check_key(key)
      raise ArgumentError, 'Invalid comment id' unless id.to_s.match?(ID)
      update { |state| github_entry(state, key)['drafts'][id] = draft.merge('at' => Time.now.utc.iso8601) }
    end

    def github_posted(key, results, review: nil)
      check_key(key)
      update do |state|
        entry = github_entry(state, key)
        results.each do |id, posted|
          entry['pending'].delete(id)
          entry['posted'][id] = posted.merge('at' => Time.now.utc.iso8601)
        end
        (entry['reviews'] << review.merge('at' => Time.now.utc.iso8601)) if review
        entry
      end
    end

    # A posted comment was taken back from GitHub: the review holds it as unposted again.
    # The review's report as last published ({id, url, head, at}), so the next publish updates it.
    def github_report(key, published)
      check_key(key)
      update { |state| github_entry(state, key)['report'] = published.merge('at' => Time.now.utc.iso8601) }
    end

    def github_unposted(key, id)
      check_key(key)
      update do |state|
        entry = github_entry(state, key)
        %w[posted pending bodies].each { |part| entry[part].delete(id) }
        # What it became on GitHub is gone with it.
        copy = entry['promoted'].delete(id)
        state['comments'][key]&.reject! { |comment| comment['id'] == copy } if copy
        entry
      end
    end

    def github_entry(state, key)
      state['github'][key] ||= {}
      state['github'][key]['pending'] ||= {}
      state['github'][key]['posted'] ||= {}
      state['github'][key]['reviews'] ||= []
      state['github'][key]['bodies'] ||= {}
      state['github'][key]['drafts'] ||= {}
      state['github'][key]['promoted'] ||= {} # a review comment's id => the comment it became on GitHub
      state['github'][key]
    end

    # What people said on the pull request since the last look (GitHubInbox.plan): their comments
    # join the review's, their replies the threads. The agent is handed each person's new comments
    # as one message, and a reply in a thread it is part of; nothing already here is added twice.
    # Returns the threads whose adversaries should hear the reply too.
    # resolved: a thread resolved on GitHub is settled here, whoever resolved it, and open again
    # when reopened there ({id => {'by' => login} or nil}). The reader's own Resolve stays theirs.
    def github_arrived(key, comments:, messages:, sends:, promoted: {}, resolved: {})
      check_key(key)
      update do |state|
        github_entry(state, key)['promoted'].merge!(promoted)
        posted = (state['comments'][key] ||= [])
        taken = posted.map { |comment| comment['id'] }
        fresh = comments.reject { |comment| taken.include?(comment['id']) }.last([200 - posted.length, 0].max)
        posted.concat(fresh)
        added = fresh.map { |comment| comment['id'] }
        sends.each do |ids, text|
          ids &= added
          next if ids.empty?
          ids.each { |id| thread(state, key, id).merge!('delivery' => 'sent', 'live' => true) }
          enqueue(state, 'send', key, ids, text)
        end
        resolved.each do |id, by|
          if by
            was = state.dig('threads', key, id, 'github_resolved')
            thread(state, key, id)['github_resolved'] = was && was['by'] == by['by'] ? was : {'by' => by['by'], 'at' => Time.now.utc.iso8601}
          else
            state.dig('threads', key, id)&.delete('github_resolved')
          end
        end
        asked = []
        messages.each do |id, said|
          thread = thread(state, key, id)
          next if thread['messages'].any? { |message| message['github'] == said['github'] }
          thread['messages'] << said.merge('id' => SecureRandom.hex(6))
          next unless said['author'] == 'person'
          # Their answer to the reader's reply: the reader may answer again.
          entry = github_entry(state, key)
          if entry.dig('posted', id, 'where') == 'reply'
            entry['posted'].delete(id)
            entry['drafts'].delete(id)
          end
          next unless thread['live']
          thread['delivery'] = 'sent'
          enqueue(state, 'send', key, [id], "Follow-up in thread #{id} from @#{said.dig('person', 'login')} on GitHub, a teammate, not the reviewer:\n\n#{said['body']}")
          asked << id if thread['adversary'] || thread['opinions']
        end
        asked
      end
    end

    # --- comments posted while the review is in progress --------------------------------

    # The agent's review comments, shown on the open page as it writes them. They belong to this
    # revision only: `series finish` saves them into the full review, which embeds them.
    # The agent's Risk ranking ({summary, files}), or {'none' => reason} when no file stands out,
    # or {'requested' => at} while the reviewer waits for it to be ranked again. The open page shows
    # it at once; `dcr series finish` keeps a ranking posted while the review was in progress.
    def post_risk_ranking(key, ranking)
      check_key(key)
      update { |state| state['risk_rankings'][key] = ranking.merge('posted_at' => Time.now.utc.iso8601) }
    end

    # The reviewer asked for the ranking again: every open page shows it is being ranked, and
    # `dcr wait` hands the agent the request.
    def request_risk_ranking(key)
      check_key(key)
      update do |state|
        state['risk_rankings'][key] = {'requested' => Time.now.utc.iso8601}
        enqueue(state, 'risk', key, [], 'Rank the risk again.')
      end
    end

    # JevMyPR's verdict on a diff, by the diff's fingerprint: every revision of the same code shares
    # it. {'status' => 'asking'} while the request is out, then what JevMyPR#ask returned.
    def save_verdict(fingerprint, verdict)
      raise ArgumentError, 'Invalid fingerprint' unless fingerprint.to_s.match?(/\A[A-Za-z0-9]{1,128}\z/)
      update { |state| state['verdicts'][fingerprint] = verdict }
    end

    def post_comments(key, comments)
      check_key(key)
      update do |state|
        posted = (state['comments'][key] ||= [])
        taken = posted.map { |comment| comment['id'] }
        comments.each { |comment| raise ArgumentError, "Comment #{comment['id']} was already posted; use a new id" if taken.include?(comment['id']) }
        raise ArgumentError, 'At most 200 comments can be posted to one review' if posted.length + comments.length > 200
        stamp = Time.now.utc.iso8601
        posted.concat(comments.map { |comment| comment.merge('posted_at' => stamp) })
        comments
      end
    end

    # The agent's screenshots of the running app, by id: one posted again replaces the earlier one.
    # Like its comments they belong to this revision, until a saved one embeds them.
    def post_screenshots(key, shots)
      check_key(key)
      update do |state|
        posted = (state['screenshots'][key] ||= [])
        stamp = Time.now.utc.iso8601
        shots.each do |shot|
          posted.reject! { |earlier| earlier['id'] == shot['id'] }
          posted << shot.merge('posted_at' => stamp)
        end
        state['no_screenshots'].delete(key)
        posted
      end
    end

    # Why a review served with the running app shows none of it, in the agent's words.
    def no_screenshots(key, reason)
      check_key(key)
      update { |state| state['no_screenshots'][key] = reason }
    end

    # --- a QA pass recorded by the agent ------------------------------------------------

    # The reviewer asks the agent to record evidence for the review in the shared tab. It is a
    # thread like a comment on the app (so the agent's report shows up there), delivered as its own
    # kind because, unlike a conversation, it asks the agent to record and attach.
    def request_qa(key, id, text)
      raise ArgumentError, 'A QA request needs instructions' if text.to_s.strip.empty?
      update do |state|
        add_message(state, key, id, 'user', 'Record visual evidence for this review in this tab.')
        thread(state, key, id).merge!('delivery' => 'sent', 'live' => true, 'anchor' => {'selector' => '', 'path' => '/', 'kind' => 'request'})
        enqueue(state, 'qa', key, [id], text.to_s)
      end
    end

    # The reviewer asks the agent to install browse (Browse.request). A thread too, so the agent's
    # reply (which tab to continue in) shows on the app.
    def request_setup(key, id, text)
      update do |state|
        add_message(state, key, id, 'user', 'Install anomalyco/browse, so QA can record in this browser.')
        thread(state, key, id).merge!('delivery' => 'sent', 'live' => true, 'anchor' => {'selector' => '', 'path' => '/', 'kind' => 'setup'})
        enqueue(state, 'setup', key, [id], text.to_s)
      end
    end

    # --- template previews built by the agent -----------------------------------------

    # Asking for a preview queues a request for the agent. The preview moves requested, working (the
    # agent has it), ready or failed. It is kept per review key like a thread, so it follows a
    # same-code revision.
    def request_preview(key, path)
      check_key(key)
      raise ArgumentError, 'Invalid template path' unless Previews.valid_path?(path)
      update do |state|
        preview = (state['previews'][key] ||= {})[path] ||= {}
        # Once the agent has it, asking again is allowed: it may have moved on without building it.
        raise ArgumentError, 'This preview is already waiting for your agent' if preview['status'] == 'requested'
        state['previews'][key][path] = {'status' => 'requested', 'requested_at' => Time.now.utc.iso8601}
        enqueue(state, 'preview', key, [], "Preview of #{path}", 'path' => path)
      end
    end

    def submit_preview(path, built, key: nil)
      update do |state|
        key = preview_key(state, path, key)
        state['previews'][key][path] = {'status' => 'ready', 'html' => built.fetch('html'), 'title' => built['title'], 'mocks' => built['mocks'],
                                        'ready_at' => Time.now.utc.iso8601}
      end
    end

    def fail_preview(path, reason, key: nil)
      update do |state|
        key = preview_key(state, path, key)
        state['previews'][key][path] = {'status' => 'failed', 'error' => reason.to_s.strip[0, 400], 'ready_at' => Time.now.utc.iso8601}
      end
    end

    # --- outbox -----------------------------------------------------------------------

    # Entries stay until acknowledged, so a `dcr wait` killed after taking them but before
    # printing them hands the same messages to the next one.
    def pending(state = read) = state['outbox'].select { |entry| entry['seq'] > state['acked'] }

    def ack(through)
      through = Integer(through)
      update do |state|
        state['outbox'].select { |entry| entry['seq'] > state['acked'] && entry['seq'] <= through }.each do |entry|
          entry['thread_ids'].each do |id|
            thread = state.dig('threads', entry['key'], id)
            next unless thread && thread['delivery'] == 'sent'
            thread['delivery'] = 'delivered'
            thread['delivered_at'] = Time.now.utc.iso8601
            thread['fix']['taken_at'] = thread['delivered_at'] if entry['kind'] == 'fix' && thread['fix']
          end
        end
        state['outbox'].select { |entry| entry['kind'] == 'preview' && entry['seq'] > state['acked'] && entry['seq'] <= through }.each do |entry|
          preview = state.dig('previews', entry['key'], entry['path'])
          next unless preview && preview['status'] == 'requested'
          preview.merge!('status' => 'working', 'delivered_at' => Time.now.utc.iso8601)
        end
        state['acked'] = [state['acked'], through].max
      end
    end

    private

    # The newest revision's key: what is asked of the agent goes on there.
    def newest(state) = state['threads'].keys.max_by { |key| key.split(':').last.to_i }

    def running_fix(state, key)
      (state['threads'][key] || {}).find { |_, thread| thread.dig('fix', 'state') == 'requested' && Time.now - last_sign(thread) < FIX_LAPSE }&.first
    end

    # When the agent was last heard of on a thread's fix: asked, taken, or its last progress line.
    def last_sign(thread) = Time.parse([thread.dig('fix', 'at'), thread.dig('fix', 'taken_at'), Array(thread['progress']).last&.fetch('at')].compact.max)

    # In the order they were asked. One whose comment the reader has resolved is no longer wanted.
    def queued_fixes(state, key)
      settled = Array(state.dig('blobs', key, 'resolvedComments'))
      (state['threads'][key] || {}).select { |id, thread| thread.dig('fix', 'state') == 'queued' && !settled.include?(id) }.sort_by { |_, thread| thread['fix']['place'] }.map(&:first)
    end

    # What was said of the outcome a comment had is history once a fix is asked for: it stays in
    # the conversation, and no longer counts for the outcome the fix ends in.
    def reopen(thread)
      thread.delete('outcome')
      thread['messages'].each { |message| message['about'] = 'earlier-outcome' if message['about'] == 'outcome' }
      (thread['opinions'] || {}).each_value { |opinion| opinion['about'] = 'earlier-outcome' if opinion['about'] == 'outcome' }
    end

    def enqueue(state, kind, key, thread_ids, text, extra = {})
      state['seq'] += 1
      entry = {'seq' => state['seq'], 'kind' => kind, 'key' => key, 'thread_ids' => thread_ids, 'text' => text, 'at' => Time.now.utc.iso8601}.merge(extra)
      state['outbox'] << entry
      state['outbox'] = state['outbox'].last(500)
      entry
    end

    # The newest review key that asked for this template (or the one given).
    def preview_key(state, path, given)
      return check_key(given) || given if given
      candidates = state['previews'].select { |_, previews| %w[requested working].include?(previews.dig(path, 'status')) }.keys
      key = candidates.max_by { |name| name.split(':').last.to_i }
      raise ArgumentError, "No preview of #{path} was requested. Use the template path printed by `dcr wait`." unless key
      key
    end

    def check_key(key)
      raise ArgumentError, 'Invalid review key' unless key.to_s.match?(KEY)
    end
  end
end
