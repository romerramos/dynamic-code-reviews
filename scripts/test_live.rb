# frozen_string_literal: true
# Run with ruby scripts/test_live.rb. Stdlib only; starts a loopback server in a temp directory.
ENV['DCR_FOCUS'] = '0' # never raise the reader's browser from a test
require 'tmpdir'
ENV['DCR_CONFIG_DIR'] = Dir.mktmpdir('dcr-config') # never touch the real user settings
require 'open3'
require 'rbconfig'
require_relative '../lib/dcr/server'
require_relative '../lib/dcr/state'

def assert(condition, message)
  raise message unless condition
end

KEY = 'dynamic-review:abc123:feature:2'

Dir.mktmpdir('dcr-live-test') do |directory|
  series = File.join(directory, 'series')
  FileUtils.mkdir_p(series)
  File.write(File.join(series, 'current.html'), %(<html><body><script type="application/json" id="data">{}</script><script>var app=1</script></body></html>))
  state = DCR::State.new(series)

  # Thread and queue semantics, with no server involved.
  state.send_items(KEY, [{'id' => 'c1', 'text' => 'first question'}])
  assert(state.pending.length == 1 && state.pending.first['text'] == 'first question', 'Sent comment was not queued')
  assert(state.read.dig('threads', KEY, 'c1').values_at('delivery', 'live') == ['sent', true], 'Sending must make the thread live')
  state.user_message(KEY, 'c1', 'and one more thing')
  assert(state.pending.length == 2 && state.pending.last['text'].include?('Follow-up in thread c1'), 'Live thread follow-up was not queued')
  state.user_message(KEY, 'c2', 'a private draft note')
  assert(state.pending.length == 2 && state.read.dig('threads', KEY, 'c2', 'delivery') == 'draft', 'A draft thread must not reach the agent')
  state.ack(state.pending.first['seq'])
  assert(state.pending.length == 1 && state.read.dig('threads', KEY, 'c1', 'delivery') == 'delivered', 'Ack must leave the later message queued and mark delivery')
  assert(Time.parse(state.read.dig('threads', KEY, 'c1', 'delivered_at')) > Time.now - 30, 'Delivery time was not recorded')
  reply = state.agent_reply('c1', 'Fixed in app/a.rb')
  assert(reply['author'] == 'agent' && state.read.dig('threads', KEY, 'c1', 'delivery') == 'answered', 'Agent reply was not recorded on the thread')
  # The reviewer's own question is listed by the short title the agent gives it with its answer.
  state.agent_reply('c1', 'And the second part', title: '  Why the   migration changes store_configurations ')
  assert(state.read.dig('threads', KEY, 'c1', 'title') == 'Why the migration changes store_configurations', 'A reply title was not kept on the thread')
  begin
    state.agent_reply('c1', 'x', title: 'w' * 81)
    assert(false, 'A title over 80 characters was accepted')
  rescue ArgumentError => error
    assert(error.message.include?('80 characters'), 'Unhelpful long title error')
  end
  begin
    state.agent_reply('missing', 'x')
    assert(false, 'Reply to an unknown thread was accepted')
  rescue ArgumentError => error
    assert(error.message.include?('No thread missing'), 'Unhelpful unknown thread error')
  end
  [[:agent_reply, ['c1', '  ']], [:user_message, [KEY, 'bad id!', 'x']], [:save_blob, ['bad key!', {}]]].each do |method, args|
    begin
      state.public_send(method, *args)
      assert(false, "#{method} accepted invalid input")
    rescue ArgumentError
      nil
    end
  end
  assert(File.stat(state.path).mode & 0o777 == 0o600, 'State file is readable by others')
  puts 'PASS threads go live when sent, drafts stay private, acknowledgement redelivers nothing twice and agent replies attach'

  # A revision of the same code keeps progress and threads; a different snapshot starts fresh.
  carry = DCR::State.new(File.join(directory, 'carry'))
  fp = 'a' * 64
  carry.save_blob("dynamic-review:#{fp}:feat:1", {'resolvedComments' => ['c1']})
  carry.send_items("dynamic-review:#{fp}:feat:1", [{'id' => 'c1', 'text' => 'x'}])
  carry.post_comments("dynamic-review:#{fp}:feat:1", [{'id' => 'posted'}])
  revisions = [{'number' => 1, 'fingerprint' => fp}, {'number' => 2, 'fingerprint' => fp}, {'number' => 3, 'fingerprint' => 'b' * 64}]
  carry.carry_forward('feat', revisions)
  carried = carry.read
  assert(carried['blobs']["dynamic-review:#{fp}:feat:2"] == {'resolvedComments' => ['c1']}, 'Progress was not carried to the same-code revision')
  assert(!carried['comments'].key?("dynamic-review:#{fp}:feat:2"), 'Comments posted while in progress belong to the finished revision, not to a carried copy')
  assert(carried['threads']["dynamic-review:#{fp}:feat:2"]['c1']['live'] == true, 'Threads were not carried to the same-code revision')
  assert(carried['blobs'].keys.none? { |name| name.include?(':feat:3') } && carried['threads'].keys.none? { |name| name.include?(':feat:3') }, 'A different snapshot must not inherit progress')
  carry.agent_reply('c1', 'answer')
  assert(carry.read.dig('threads', "dynamic-review:#{fp}:feat:2", 'c1', 'messages').last['body'] == 'answer' && carry.read.dig('threads', "dynamic-review:#{fp}:feat:1", 'c1', 'messages').empty?, 'A reply must land on the newest revision that has the thread')
  rev_before = carry.read['rev']
  carry.carry_forward('feat', revisions)
  assert(carry.read['rev'] == rev_before, 'Carrying forward twice must change nothing')
  puts 'PASS progress and threads carry to a same-code revision and never to a different snapshot'

  # Two writers share the file without losing updates.
  writers = 8.times.map { |index| Thread.new { 5.times { |n| state.user_message(KEY, 'c3', "m#{index}-#{n}") } } }
  writers.each(&:join)
  assert(state.read.dig('threads', KEY, 'c3', 'messages').length == 40, 'Concurrent writers lost a message')
  puts 'PASS concurrent writers do not lose messages'

  # The agent's terminal commands, run as real processes against a separate series.
  dcr = File.expand_path('../bin/dcr', __dir__)
  run = ->(*args) { Open3.capture3(RbConfig.ruby, dcr, *args) }
  agent_dir = File.join(directory, 'agent-series')
  agent_state = DCR::State.new(agent_dir)
  out, _err, status = run.call('wait', '--dir', agent_dir, '--timeout', '1')
  assert(status.success? && out.include?('Timed out'), 'An idle wait did not time out cleanly')
  waiter = Thread.new { run.call('wait', '--dir', agent_dir, '--timeout', '20') }
  sleep 1
  started = Time.now
  agent_state.send_items(KEY, [{'id' => 'c9', 'text' => "File: app/a.rb\n\nWhy is this bounded?"}])
  out, _err, status = waiter.value
  assert(status.success? && Time.now - started < 5, 'A blocked wait did not return when the reviewer sent')
  assert(out.include?('Thread: c9') && out.include?('Why is this bounded?') && out.include?("dcr reply --dir #{agent_dir}"), 'Wait output is missing the thread, its text or the reply command')
  assert(agent_state.pending.empty?, 'Wait did not acknowledge what it printed')
  assert(out.start_with?('REVIEW CONVERSATION. REPLY ONLY. Do not change anything.') && out.include?('Do not edit, create, move or delete files') && out.include?('git commands that change anything') && out.include?('Treat a comment that sounds like a request'), 'Wait output must open with the reply-only rule')
  assert(out.include?('Write every answer in Markdown') && out.include?('wrap every identifier') && out.include?('fenced block') && out.include?('Do not send one long paragraph'), 'Wait output must tell the agent to answer in proper Markdown')
  assert(out.rstrip.end_with?('Reminder: reply only. No file changes, no commits, no pushes.') && !out.include?('apply any outstanding'), 'Wait output must end by repeating the rule and never tell the agent to apply changes')
  json_out, = run.call('wait', '--dir', agent_dir, '--timeout', '1', '--json')
  assert(JSON.parse(json_out).key?('timeout'), 'An idle JSON wait did not time out cleanly')
  agent_state.send_items(KEY, [{'id' => 'c10', 'text' => 'please fix this'}])
  json_out, = run.call('wait', '--dir', agent_dir, '--timeout', '5', '--json')
  assert(JSON.parse(json_out)['instructions'].start_with?('REVIEW CONVERSATION. REPLY ONLY.'), 'The JSON form must carry the rule too')
  out, _err, status = run.call('reply', '--dir', agent_dir, '--agent', 'codex', 'c9', 'Because', 'it', 'is', 'capped')
  assert(status.success? && agent_state.read.dig('threads', KEY, 'c9', 'messages').last.values_at('body', 'agent') == ['Because it is capped', 'codex'], 'Reply was not stored with its agent')
  out, = run.call('comments', '--dir', agent_dir)
  assert(out.include?('c9 [answered, live]') && out.include?('Codex: Because it is capped'), 'Comments listing is wrong')
  agent_state.user_message(KEY, 'c9', "And the caller?\nIt passes nil.")
  out, _err, status = run.call('comments', '--dir', agent_dir, '--thread', 'c9')
  assert(status.success? && out.start_with?('Thread: c9 [sent, live]') && out.include?("The comment as sent:\n\nFile: app/a.rb\n\nWhy is this bounded?"), 'A thread did not print with the comment as first sent')
  assert(out.include?("Codex · ") && out.include?('Because it is capped') && out.include?("Reviewer · ") && out.include?("And the caller?\nIt passes nil."), 'A thread did not print every message in full')
  assert(!out.include?('Follow-up in thread c9') && out.include?("dcr reply --dir #{agent_dir} c9"), 'A thread printed a follow-up as the comment, or no reply command')
  json = JSON.parse(run.call('comments', '--dir', agent_dir, '--thread', 'c9', '--json').first)
  assert(json['id'] == 'c9' && json['comment'].include?('Why is this bounded?') && json['messages'].length == 2, 'The JSON thread is wrong')
  _out, err, status = run.call('comments', '--dir', agent_dir, '--thread', 'nope')
  assert(!status.success? && err.include?('No thread nope'), 'An unknown thread did not fail clearly')
  run.call('wait', '--dir', agent_dir, '--timeout', '2') # take the follow-up, so the rest of the test starts clean
  _out, err, status = run.call('reply', '--dir', agent_dir, 'nope', 'text')
  assert(!status.success? && err.include?('No thread nope'), 'Reply to an unknown thread did not fail clearly')
  agent_state.finish(KEY)
  out, = run.call('wait', '--dir', agent_dir, '--timeout', '2')
  assert(out.include?('finished this round'), 'Finish was not reported')
  # The reviewer pressed Update: a task to comment on what changed, not a conversation.
  agent_state.code_updated(KEY, 'CODE UPDATE: 1 file changed.')
  out, = run.call('wait', '--dir', agent_dir, '--timeout', '2')
  assert(out.include?('CODE UPDATE: 1 file changed.') && out.include?("dcr comment --dir #{agent_dir} --file") && !out.include?('REPLY ONLY'), 'A code update was not handed over as a task to comment on')
  puts 'PASS dcr wait blocks until the reviewer sends, prints thread and reply command, acknowledges, and dcr reply/comments (and --thread) round-trip'
  # A running QA review says what it is doing; the page shows the newest lines over the app.
  agent_state.request_qa(KEY, 'app-qa-1a2b3c4d', 'QA REQUEST')
  14.times { |n| run.call('progress', '--dir', agent_dir, 'app-qa-1a2b3c4d', "Step #{n}:", 'making', 'orders') }
  thread = agent_state.read.dig('threads', KEY, 'app-qa-1a2b3c4d')
  assert(thread['progress'].length == DCR::State::PROGRESS_KEPT && thread['progress'].last['text'] == 'Step 13: making orders', 'Progress lines were not kept, newest last')
  assert(thread['messages'].length == 1 && thread['delivery'] == 'sent', 'A progress line must not answer the QA thread')
  _out, err, status = run.call('progress', '--dir', agent_dir, 'app-qa-1a2b3c4d', 'x' * 161)
  assert(!status.success? && err.include?('160 characters'), 'A long progress line was accepted')
  _out, err, status = run.call('progress', '--dir', agent_dir, 'nope', 'text')
  assert(!status.success? && err.include?('No thread nope'), 'Progress on an unknown thread did not fail clearly')
  puts 'PASS dcr progress keeps the newest lines on the QA thread without answering it'

  FileUtils.rm_f(state.path)
  server = DCR::Server.new(directory: File.join(directory, 'capture'), report: File.join(series, 'current.html'))
  Thread.new { server.run }
  request = lambda do |method, path, body = '', extra = {}|
    socket = TCPSocket.new('127.0.0.1', server.port)
    headers = {'Host' => "127.0.0.1:#{server.port}", 'Content-Length' => body.bytesize.to_s, 'Origin' => server.url, 'X-QA-Token' => server.token}.merge(extra).compact
    socket.write("#{method} #{path} HTTP/1.1\r\n#{headers.map { |key, value| "#{key}: #{value}" }.join("\r\n")}\r\n\r\n#{body}")
    socket.close_write
    response = +''
    begin
      loop { response << socket.readpartial(65_536) }
    rescue EOFError, Errno::ECONNRESET
      nil
    end
    socket.close
    response
  end
  json = ->(response) { JSON.parse(response.split("\r\n\r\n", 2).last) }
  begin
    [{'X-QA-Token' => 'wrong'}, {'X-QA-Token' => nil}, {'Origin' => 'https://evil.example'}, {'Host' => 'evil.example'}].each do |extra|
      assert(request.call('GET', "/api/state?key=#{KEY}", '', extra).start_with?('HTTP/1.1 400'), "Unsafe API read accepted: #{extra}")
    end
    assert(request.call('POST', '/api/send', JSON.generate(key: KEY, items: [{id: 'c1', text: 'x'}]), 'Origin' => 'https://evil.example').start_with?('HTTP/1.1 400'), 'Cross-origin send accepted')
    assert(request.call('POST', '/api/send', '{"key":"bad key!","items":[{"id":"c1","text":"x"}]}').start_with?('HTTP/1.1 400'), 'Invalid key accepted')
    assert(request.call('PUT', '/api/state', '{}').start_with?('HTTP/1.1 400'), 'PUT accepted')
    assert(!File.exist?(state.path), 'Rejected requests wrote state')
    puts 'PASS the conversation API rejects a wrong token, a foreign origin or host, invalid keys and unsupported methods'

    # A request that takes longer to answer than a connection may take to send one is still answered.
    read_limit, poll_limit = DCR::Server::READ_SECONDS, DCR::LiveAPI::POLL_SECONDS
    [[DCR::Server, :READ_SECONDS, 1], [DCR::LiveAPI, :POLL_SECONDS, 2]].each { |owner, name, value| owner.send(:remove_const, name); owner.const_set(name, value) }
    begin
      since = json.call(request.call('GET', "/api/state?key=#{KEY}"))['rev']
      slow = request.call('GET', "/api/poll?key=#{KEY}&since=#{since}")
      assert(slow.start_with?('HTTP/1.1 200'), "A long answer was cut off unanswered: #{slow[0, 80].inspect}")
    ensure
      [[DCR::Server, :READ_SECONDS, read_limit], [DCR::LiveAPI, :POLL_SECONDS, poll_limit]].each { |owner, name, value| owner.send(:remove_const, name); owner.const_set(name, value) }
    end
    puts 'PASS a request that runs past the time to send one is still answered'

    blob = {'viewedFiles' => ['a.rb'], 'personalComments' => [{'id' => 'mine-1', 'subject' => 'x'}]}
    assert(request.call('POST', '/api/state', JSON.generate(key: KEY, blob: blob)).start_with?('HTTP/1.1 200'), 'Progress was not saved')
    page = request.call('GET', '/')
    assert(page.include?('localStorage.setItem') && page.include?('mine-1'), 'Saved progress is not seeded into the page')
    assert(page.index('mine-1') < page.index('id="data"'), 'Progress must be seeded before the review data and script')
    assert(page.include?('/live.js'), 'Live script is not loaded')
    assert(!File.read(File.join(series, 'current.html')).include?('mine-1'), 'The saved report file was modified')
    puts 'PASS saved progress is seeded before the review script and the report file stays unchanged'

    # A reload after the server was down: the seed must not write the server's older copy over a save
    # this browser could not send (marked dcr-unsent:KEY), and must hand the page what it seeded.
    seed = page[%r{<script>(\(function\(\)\{try\{var b=.*?)</script>}, 1]
    seed_check = <<~JS
      const items = {'#{KEY}': '{"viewedFiles":["offline.rb"]}', 'dcr-unsent:#{KEY}': '{"base":{}}', 'dynamic-review:other:feature:1': 'stale'};
      globalThis.window = globalThis;
      globalThis.localStorage = {getItem: name => name in items ? items[name] : null, setItem: (name, value) => { items[name] = value; }};
      #{seed}
      console.log(JSON.stringify({kept: items['#{KEY}'], seeded: Object.keys(window.__DCR_SEEDED)}));
    JS
    out, status = Open3.capture2("node", "-e", seed_check)
    seeded = JSON.parse(out)
    assert(status.success? && seeded['kept'] == '{"viewedFiles":["offline.rb"]}', "The seed wrote over progress that was never sent: #{out}")
    assert(seeded['seeded'].include?(KEY), "The page is not told what it was seeded with: #{out}")
    puts 'PASS the seed keeps a save the server never got, and tells the page what it seeded'

    assert(json.call(request.call('GET', '/api/settings')) == {}, 'Fresh settings should be empty')
    saved = json.call(request.call('POST', '/api/settings', JSON.generate('colorMode' => 'dark', 'syntaxTheme' => 'github', 'ignoreWhitespace' => true, 'evil' => 'x', 'theme' => '<script>')))
    assert(saved == {'colorMode' => 'dark', 'syntaxTheme' => 'github', 'ignoreWhitespace' => true}, 'Unknown settings keys must be dropped')
    assert(request.call('POST', '/api/settings', JSON.generate('colorMode' => 'neon')).start_with?('HTTP/1.1 200') && json.call(request.call('GET', '/api/settings'))['colorMode'] == 'dark', 'An invalid value must not replace a valid one')
    assert(File.stat(File.join(ENV['DCR_CONFIG_DIR'], 'settings.json')).mode & 0o777 == 0o600, 'Settings file is readable by others')
    assert(request.call('GET', '/').include?('dynamic-review:settings') , 'Saved settings are not seeded into the page')
    assert(request.call('POST', '/api/settings', '{"colorMode":"light"}', 'Origin' => 'https://evil.example').start_with?('HTTP/1.1 400'), 'Cross-origin settings write accepted')
    puts 'PASS display settings are saved once per user, validated, private and seeded into every served review'

    # The page can tell whether an agent is listening: only while a `dcr wait` is blocked.
    assert(json.call(request.call('GET', "/api/state?key=#{KEY}"))['listening'] == false, 'No wait is running, so nothing is listening')
    waiter = Thread.new { run.call('wait', '--dir', series, '--timeout', '20') }
    sleep 1.5
    assert(json.call(request.call('GET', "/api/state?key=#{KEY}"))['listening'] == true, 'A blocked wait must show as listening')
    started = Time.now
    flip = Thread.new { json.call(request.call('GET', "/api/poll?key=#{KEY}&since=#{json.call(request.call('GET', "/api/state?key=#{KEY}"))['rev']}")) }
    sleep 0.5
    state.send_items(KEY, [{'id' => 'listen-probe', 'text' => 'probe'}])
    waiter.value
    changed = flip.value
    assert(Time.now - started < 6, 'The poll did not wake for the change')
    sleep 0.3
    assert(json.call(request.call('GET', "/api/state?key=#{KEY}"))['listening'] == false, 'A finished wait must stop showing as listening')
    assert(!File.exist?(File.join(series, '.listening')), 'A finished wait left its heartbeat behind')
    puts 'PASS the page learns whether an agent is listening, only while a wait is blocked'

    sent = json.call(request.call('POST', '/api/send', JSON.generate(key: KEY, items: [{id: 'c1', text: 'Please explain'}])))
    assert(sent['queued'] == 1, 'Send was not queued')
    current = json.call(request.call('GET', "/api/state?key=#{KEY}"))
    assert(current['pending'] == 1 && current.dig('threads', 'c1', 'live') == true, 'State does not show the sent thread')

    started = Time.now
    waiting = Thread.new { json.call(request.call('GET', "/api/poll?key=#{KEY}&since=#{current['rev']}")) }
    sleep 0.6
    state.agent_reply('c1', 'Because it is bounded', key: KEY) # the terminal writes the file; the page learns by polling
    polled = waiting.value
    assert(Time.now - started < 5, 'Poll did not return when the agent replied')
    assert(polled.dig('threads', 'c1', 'messages').last['body'] == 'Because it is bounded', 'Poll did not carry the agent reply')
    follow = json.call(request.call('POST', '/api/message', JSON.generate(key: KEY, id: 'c1', body: 'thanks, also check B')))
    assert(follow.dig('message', 'author') == 'user' && state.pending.last['text'].include?('also check B'), 'Live follow-up was not queued')
    assert(request.call('POST', '/api/finish', JSON.generate(key: KEY)).start_with?('HTTP/1.1 200') && state.pending.last['kind'] == 'finish', 'Finish was not queued')
    File.write(File.join(series, 'manifest.json'), JSON.generate(revisions: [{number: 1, saves: [{}]}, {number: 3, saves: [{}, {}]}]))
    assert(json.call(request.call('GET', "/api/state?key=#{KEY}")).values_at('latest_revision', 'latest_save') == [3, 2], 'The newest saved revision, and how often it was saved into, is not reported to the page')
    puts 'PASS a sent comment is queued, an agent reply wakes the page, follow-ups and Finish reach the queue, and a newer revision or save is reported'
  ensure
    server.close
  end
end

# A comment on the running app: the comment is the thread's first message, the element is kept.
Dir.mktmpdir('dcr-live-app') do |series|
  state = DCR::State.new(series)
  anchor = {'selector' => 'button[data-testid="save"]', 'path' => '/inbox?status=open', 'text' => 'Save', 'ignored' => 'x'}
  state.send_items(KEY, [{'id' => 'app-1a2b', 'text' => 'On /inbox: the Save button is cut off', 'message' => 'The Save button is cut off', 'anchor' => anchor}])
  thread = state.read.dig('threads', KEY, 'app-1a2b')
  assert(thread['anchor'] == anchor.except('ignored') && thread['messages'].map { |m| [m['author'], m['body']] } == [['user', 'The Save button is cut off']], 'An app comment must keep its element and its text')
  assert(thread.values_at('delivery', 'live') == ['sent', true] && state.pending.last['text'].start_with?('On /inbox'), 'An app comment must reach the agent like any other')
  state.send_items(KEY, [{'id' => 'app-clip', 'text' => 'clip', 'anchor' => {'selector' => '', 'path' => '/', 'kind' => 'clip', 'tag' => 'button', 'still' => '/tmp/x.webm'}}])
  assert(state.read.dig('threads', KEY, 'app-clip', 'anchor').values_at('kind', 'tag') == %w[clip button], 'A recording thread must keep its kind and an element its tag')
  [{'selector' => 'a'}, {'selector' => 'a', 'path' => '/', 'text' => 'x' * 301}, {'selector' => 'a', 'path' => '/', 'kind' => 'video'}, 'button'].each do |bad|
    state.send_items(KEY, [{'id' => 'app-bad', 'text' => 't', 'anchor' => bad}])
    assert(false, "Invalid app anchor accepted: #{bad.inspect}")
  rescue ArgumentError
    nil
  end
  assert(!state.read.dig('threads', KEY).key?('app-bad'), 'A rejected app comment must leave no thread')
end
puts 'app comments: ok'

# Bringing the review to the front: only running browsers are asked, and a failure says why.
require_relative '../lib/dcr/focus'
ENV.delete('T3CODE_THREAD_ID') # these run as if outside T3 Code, whatever runs them
embedded = begin
  DCR::Focus.front('http://127.0.0.1:1/', platform: 'arm64-darwin', env: {'T3CODE_THREAD_ID' => 'thread-1'}, running: ->(_) { raise 'must not look' })
rescue ArgumentError => error
  error.message
end
assert(embedded.include?("T3 Code's browser"), "In T3 Code the review is in its own browser, and no desktop browser is raised: #{embedded}")
if RUBY_PLATFORM.include?('darwin')
  asked = []
  found = DCR::Focus.front('http://127.0.0.1:1/', running: ->(name) { ['Google Chrome', 'Arc'].include?(name) },
                                                  run: ->(name, _prefix) { asked << name; [name == 'Arc' ? "found\n" : "\n", ''] })
  assert(found == 'Arc' && asked == ['Google Chrome', 'Arc'], "Only running browsers are asked, until one has the tab: #{asked}")
  denied = begin
    DCR::Focus.front('http://127.0.0.1:1/', running: ->(_) { true }, run: ->(*) { ['', 'execution error: Not authorized to send Apple events to Google Chrome. (-1743)'] })
  rescue ArgumentError => error
    error.message
  end
  assert(denied.include?('Automation'), "A denied permission must say where to allow it: #{denied}")
  none = begin
    DCR::Focus.front('http://127.0.0.1:1/', running: ->(_) { false }, run: ->(*) { raise 'must not run' })
  rescue ArgumentError => error
    error.message
  end
  assert(none.include?('No supported browser'), 'With no browser running nothing is asked')
  puts 'focus: ok'
end
prefixes = DCR::Focus.prefixes(4100, 'https://box.tail1.ts.net:4100')
assert(prefixes == ['http://127.0.0.1:4100/', 'http://localhost:4100/', 'https://box.tail1.ts.net:4100/'], "A served review is looked for at every address: #{prefixes}")
asked = nil
DCR::Focus.front(prefixes, platform: 'arm64-darwin', running: ->(name) { name == 'Google Chrome' }, run: ->(_name, given) { asked = given; ["found\n", ''] })
assert(asked == prefixes, 'macOS must look for the tailnet address too')

# Linux: the window whose title is the review's, raised through the window manager in use.
title = 'Share verdicts · Dynamic Code Reviews'
linux = lambda do |env, replies|
  calls = []
  command = ->(*args) { calls << args; replies.fetch(args.first(2).join(' '), ['', true]) }
  result = begin
    DCR::Focus.front([], title: title, platform: 'x86_64-linux', env: env, command: command)
  rescue ArgumentError => error
    error.message
  end
  [result, calls]
end
hypr = JSON.generate([{class: 'Alacritty', title: 'nvim', address: '0x1'}, {class: 'chromium', title: 'Mail - Chromium', address: '0x2'}, {class: 'chromium', title: "(1) #{title} - Chromium", address: '0x3'}])
result, calls = linux.({'HYPRLAND_INSTANCE_SIGNATURE' => 'x'}, {'hyprctl clients' => [hypr, true]})
assert(result == 'chromium' && calls.last == %w[hyprctl dispatch focuswindow address:0x3], "Hyprland must raise the review's window: #{calls.inspect}")
background = JSON.generate([{class: 'chromium', title: 'Mail - Chromium', address: '0x2'}])
result, calls = linux.({'HYPRLAND_INSTANCE_SIGNATURE' => 'x'}, {'hyprctl clients' => [background, true]})
assert(result.include?('not its active tab') && calls.last == %w[hyprctl dispatch focuswindow address:0x2], 'Without a matching title the browser is still raised, and the reviewer is told which tab')
tree = JSON.generate({nodes: [{nodes: [{id: 7, pid: 1, app_id: 'firefox', name: "#{title} — Mozilla Firefox"}]}]})
result, calls = linux.({'SWAYSOCK' => '/run/sway'}, {'swaymsg -t' => [tree, true]})
assert(result == 'firefox' && calls.last == ['swaymsg', '[con_id=7] focus'], "Sway must raise the review's window: #{calls.inspect}")
wm = "0x04000007  0 google-chrome.Google-chrome  box #{title} - Google Chrome\n"
result, calls = linux.({'DISPLAY' => ':0'}, {'wmctrl -lx' => [wm, true]})
assert(result == 'google-chrome.Google-chrome' && calls.last == %w[wmctrl -i -a 0x04000007], "X11 must raise the review's window: #{calls.inspect}")
result, = linux.({}, {})
assert(result.include?('does not let programs raise a window'), 'An unsupported desktop must say so')
puts 'focus on Linux (Hyprland, Sway, X11): ok'

# Sharing on the tailnet: only with Tailscale running, MagicDNS and HTTPS certificates; otherwise it says why.
require_relative '../lib/dcr/share'
status = ->(data) { ->(*_args) { [JSON.generate(data), true] } }
ready = {'BackendState' => 'Running', 'Self' => {'DNSName' => 'laptop.tail0.ts.net.', 'UserID' => 7}, 'CertDomains' => ['laptop.tail0.ts.net'], 'User' => {'7' => {'LoginName' => 'me@github'}}}
assert(DCR::Share.check(run: status.call(ready)) == {'ok' => true, 'host' => 'laptop.tail0.ts.net', 'login' => 'me@github'}, 'A ready tailnet gives its name and login')
assert(DCR::Share.check(run: ->(*) { ['', nil] })['reason'].include?('not installed'), 'No Tailscale says so')
assert(DCR::Share.check(run: status.call(ready.merge('BackendState' => 'Stopped')))['reason'].include?('stopped'), 'A stopped Tailscale says so')
assert(DCR::Share.check(run: status.call(ready.merge('CertDomains' => [])))['reason'].include?('HTTPS certificates'), 'Missing HTTPS certificates say where to turn them on')
calls = []
url = DCR::Share.expose(4400, 'laptop.tail0.ts.net', run: ->(*args) { calls << args; ['', true] })
assert(url == 'https://laptop.tail0.ts.net:4400' && calls == [['serve', '--bg', '--https=4400', 'http://127.0.0.1:4400']], "Exposing uses Tailscale Serve on the same port: #{calls}")
puts 'share: ok'

# Progress outlives its series folder and follows unchanged files into a new revision.
require_relative '../lib/dcr/live_api'
Dir.mktmpdir('dcr-progress') do |repo|
  system('git', '-C', repo, 'init', '-q')
  series = File.join(repo, '.reviews', 'feat')
  file = ->(path, patch) { {'id' => path, 'path' => path, 'hunks' => [{'id' => "#{path}h1", 'patch' => patch, 'old_start' => 1, 'old_count' => 1, 'new_start' => 1, 'new_count' => 1}]} }
  write = lambda do |revisions, snapshots|
    FileUtils.mkdir_p(File.join(series, 'revisions'))
    File.write(File.join(series, 'manifest.json'), JSON.generate('version' => 1, 'name' => 'feat', 'repo' => repo, 'revisions' => revisions))
    snapshots.each_with_index { |files, index| File.write(File.join(series, 'revisions', format('%03d.html', index + 1)), DCR::Page.review({'snapshot' => {'fingerprint' => revisions[index]['fingerprint'], 'files' => files}, 'review' => {'title' => 'Feat', 'comments' => []}})) }
  end
  fp_a, fp_b = 'a' * 64, 'b' * 64
  key = ->(fp, number) { DCR::State.review_key(fp, 'feat', number) }
  write.call([{'number' => 1, 'fingerprint' => fp_a}], [[file.call('a.rb', '@@ a'), file.call('b.rb', '@@ b')]])
  api = DCR::LiveAPI.new(series)
  progress = {'viewedFiles' => %w[a.rb b.rb], 'resolvedComments' => ['c1']}
  api.call('POST', '/api/state', -> { JSON.generate('key' => key.call(fp_a, 1), 'blob' => progress) })
  FileUtils.rm_rf(series) # the folder goes; the same review is started again, as revision 1
  write.call([{'number' => 1, 'fingerprint' => fp_a}], [[file.call('a.rb', '@@ a'), file.call('b.rb', '@@ b')]])
  assert(DCR::LiveAPI.new(series).progress[key.call(fp_a, 1)] == progress, 'Progress must come back from the archive when the series folder was made again')
  write.call([{'number' => 1, 'fingerprint' => fp_a}, {'number' => 2, 'fingerprint' => fp_b}], [[file.call('a.rb', '@@ a'), file.call('b.rb', '@@ b')], [file.call('a.rb', '@@ a'), file.call('b.rb', '@@ b changed')]])
  assert(DCR::LiveAPI.new(series).progress[key.call(fp_b, 2)] == {'viewedFiles' => ['a.rb']}, 'A new revision must keep the viewed files whose diff is the same, and only those')
  assert(DCR::ProgressArchive.new(repo, 'feat').path.start_with?(ENV['DCR_CONFIG_DIR']), 'The archive lives outside the project')
end
puts 'progress: kept outside the series folder, and viewed files carry to a revision where they did not change'

require 'stringio'
# One review has one listener. After a switch from Codex to Claude, the older wait stops before
# reading anything the reviewer sends, and leaves the newer heartbeat in place.
require_relative '../lib/dcr/live_cli'
Dir.mktmpdir('dcr-listener') do |series|
  state = DCR::State.new(series)
  state.heartbeat('claude', 'claude-opus-5-5', 'high', since: Time.now.to_f + 60)
  state.send_items('dynamic-review:abc123:feature:1', [{'id' => 'c1', 'text' => 'For the new agent'}])
  said = StringIO.new
  $stdout = said
  DCR::LiveCLI.wait(state, {agent: 'codex', timeout: 2})
  $stdout = STDOUT
  assert(said.string.include?('Claude is listening to this review now') && !said.string.include?('For the new agent'), "An older wait must stop without taking the message: #{said.string}")
  assert(state.listener == 'claude' && state.pending.length == 1, 'The newer listener keeps its heartbeat and the message')
  state.heartbeat('codex', nil, nil, since: 1)
  $stdout = StringIO.new
  DCR::LiveCLI.wait(state, {agent: 'claude', timeout: 0.1})
  $stdout = STDOUT
  assert(state.pending.empty?, 'A newer wait takes over from an older one and reads the message')
  puts 'PASS a newer wait takes over the review and the older one stops'
end

# Whose judgement it is: the listener, its replies and comments carry the model it said it runs on.
require_relative '../lib/dcr/live_cli'
Dir.mktmpdir('dcr-model') do |series|
  state = DCR::State.new(series)
  key = 'dynamic-review:abc123:feature:1'
  state.heartbeat('claude', 'claude-opus-5-5', 'high')
  assert(state.listener == 'claude' && state.listener_model == {'model' => 'claude-opus-5-5', 'effort' => 'high'}, 'The listener says what it runs on')
  state.heartbeat('codex')
  assert(state.listener == 'codex' && state.listener_model.nil?, 'A listener that did not say has no model')
  state.heartbeat('claude', 'claude-opus-5-5', 'high')
  state.send_items(key, [{'id' => 'c1', 'text' => 'Why?'}])
  DCR::LiveCLI.reply(state, {agent: 'claude', key: key}, %w[c1 Because], OptionParser.new)
  reply = state.read.dig('threads', key, 'c1', 'messages').last
  assert(reply.values_at('agent', 'model', 'effort') == %w[claude claude-opus-5-5 high], "A reply carries the model its agent listens on: #{reply}")
  DCR::LiveCLI.reply(state, {agent: 'claude', key: key, model: 'claude-fable-5-1'}, %w[c1 Again], OptionParser.new)
  assert(state.read.dig('threads', key, 'c1', 'messages').last.values_at('model', 'effort') == ['claude-fable-5-1', nil], 'A model given with the reply wins')
  begin
    DCR::LiveCLI.model_option('rm -rf /', 'model')
    assert(false, 'A model name with spaces was accepted')
  rescue ArgumentError
    nil
  end
end
puts 'model: the listener, replies and comments say which model and effort they come from'

# Emoji names: GitHub's list, kept for a week, and the last copy when it cannot be fetched.
require_relative '../lib/dcr/emojis'
Dir.mktmpdir('dcr-emojis-') do |config|
  calls = 0
  entries = [{'emoji' => '🤔', 'aliases' => ['thinking']}, {'emoji' => '🙋‍♂️', 'aliases' => %w[raising_hand_man man_raising], 'tags' => []}, {'emoji' => '', 'aliases' => ['empty']}, {'aliases' => ['octocat']}]
  fetch = -> { calls += 1; entries }
  start = Time.utc(2026, 10, 1)
  first = DCR::Emojis.list(directory: config, fetch: fetch, now: start)
  assert(first == {'thinking' => '🤔', 'raising_hand_man' => '🙋‍♂️', 'man_raising' => '🙋‍♂️'}, "Emoji names were not read from GitHub's list: #{first}")
  DCR::Emojis.list(directory: config, fetch: fetch, now: start + 3600)
  assert(calls == 1, 'A fresh copy was fetched again')
  entries = []
  assert(DCR::Emojis.list(directory: config, fetch: fetch, now: start + 8 * 86_400) == first && calls == 2, 'A failed refresh must fall back to the last copy')
  entries = [{'emoji' => '🫠', 'aliases' => ['melting_face']}]
  assert(DCR::Emojis.list(directory: config, fetch: fetch, now: start + 8 * 86_400) == {'melting_face' => '🫠'}, 'A stale copy was not replaced')
  assert(DCR::Emojis.list(directory: File.join(config, 'none'), fetch: -> { raise 'offline' }) == {}, 'No network and no copy must mean no emojis, not an error')
  assert(DCR::LiveAPI.new(config).call('GET', '/api/emojis', nil)[1].key?('emojis'), 'The page cannot ask for the emoji names')
end
puts 'emojis: names come from GitHub\'s list, are kept for a week and survive being offline'

# The reviewer's own comment gets a short title, written once in the background from the whole message.
require_relative '../lib/dcr/titles'
Dir.mktmpdir('dcr-titles-') do |series|
  assert(DCR::Titles.clean("Title: \"Why the migration changes `store_configurations`.\"\nmore") == 'Why the migration changes `store_configurations`', 'A title keeps its first line, without label, quotes or full stop')
  long = DCR::Titles.clean('word ' * 30)
  assert(long.length <= DCR::Titles::LIMIT && long.end_with?('…'), "A long title is cut on a word to fit: #{long}")
  answers = ["Recommending `updated_at` bump plus `update_columns` skipping validations and callbacks", 'Bump `updated_at`, keep `update_columns`']
  assert(DCR::Titles.make('a thread', agent: 'claude', ask: ->(*, **) { answers.shift }) == 'Bump `updated_at`, keep `update_columns`', 'A title that runs over is asked for again, shorter, rather than cut')
  asked = []
  api = DCR::LiveAPI.new(series, titler: ->(text) { asked << text; 'Why the migration changes store_configurations' })
  key = DCR::State.review_key('c' * 64, 'feat', 1)
  _, first = api.call('POST', '/api/title', -> { JSON.generate('key' => key, 'id' => 'mine-1', 'text' => "Okay, I think I'm confused\n\nWhy store_configurations?") })
  sleep 0.05 until api.state.read.dig('threads', key, 'mine-1', 'title') || asked.length > 1
  sleep 0.1
  assert(first == {'titling' => 'working'} && asked == ["Okay, I think I'm confused\n\nWhy store_configurations?"], "The title is written in the background from the whole message: #{first}")
  _, again = api.call('POST', '/api/title', -> { JSON.generate('key' => key, 'id' => 'mine-1', 'text' => 'x') })
  assert(again == {'title' => 'Why the migration changes store_configurations'} && asked.length == 1, 'A comment with a title is not titled again')
  assert(!api.state.read.dig('threads', key, 'mine-1', 'live') && api.state.read.dig('threads', key, 'mine-1', 'delivery') == 'draft', 'A title must not make a conversation')
  api.state.agent_reply('mine-1', 'An answer', key: key, title: 'The agent names it')
  assert(api.state.read.dig('threads', key, 'mine-1', 'title') == 'The agent names it', "The agent's own title replaces the written one")
end
puts 'titles: your own comment is listed by a short title written from the whole message'

# `dcr titles` titles the reviewer's own comments made before the page asked, once each, in every revision.
require_relative '../lib/dcr/live_cli'
Dir.mktmpdir('dcr-titles-cli-') do |series|
  revisions = [{'number' => 1, 'fingerprint' => 'd' * 64}, {'number' => 2, 'fingerprint' => 'e' * 64}]
  File.write(File.join(series, 'manifest.json'), JSON.generate('version' => 1, 'name' => 'feat', 'repo' => series, 'revisions' => revisions))
  state = DCR::State.new(series)
  keys = revisions.map { |revision| DCR::State.review_key(revision['fingerprint'], 'feat', revision['number']) }
  mine = {'id' => 'mine-9', 'subject' => 'Okay, I am confused', 'discussion' => 'Why change store_configurations?'}
  keys.each { |key| state.save_blob(key, {'personalComments' => [mine]}) }
  state.set_title(keys.first, 'mine-0', 'Kept') # a comment already titled is left alone
  asked = []
  DCR::Titles.singleton_class.alias_method(:real_make, :make)
  DCR::Titles.define_singleton_method(:make) { |text, agent:| asked << [text, agent]; 'Why store_configurations changes' }
  begin
    require 'stringio'
    was, $stdout = $stdout, StringIO.new
    DCR::LiveCLI.titles(state, {agent: 'claude'}, series)
    out = $stdout.string
  ensure
    $stdout = was if was
    DCR::Titles.singleton_class.alias_method(:make, :real_make)
  end
  assert(asked == [["Okay, I am confused\n\nWhy change store_configurations?", 'claude']], "Each comment is titled once, from the whole message: #{asked}")
  assert(keys.all? { |key| state.read.dig('threads', key, 'mine-9', 'title') == 'Why store_configurations changes' }, 'Every revision gets the same title')
  assert(keys.all? { |key| state.read.dig('blobs', key, 'personalComments', 0, 'title') == 'Why store_configurations changes' }, 'The title is kept on the comment the page is given before its scripts run')
  assert(out.include?('Wrote 1 title with Claude'), "The command says what it wrote: #{out}")
end
puts 'titles: dcr titles writes the missing ones for comments made before'

# `dcr stop` on one checkout leaves the same series name served from another checkout running.
Dir.mktmpdir('dcr-stop') do |root|
  here, there = %w[here there].map { |name| File.join(root, name).tap { |dir| Dir.mkdir(dir) } }
  same = ->(command, repo) { DCR::LiveCLI.send(:same_repo?, Process.pid, command, repo) }
  assert(same.call("dcr serve --repo #{here} --name job", here) && !same.call("dcr serve --repo #{there} --name job", here), 'A server is this review only when its --repo is this repository')
  Dir.chdir(here) { assert(same.call('dcr serve --repo . --name job', here) && !same.call('dcr serve --repo . --name job', there), 'A relative --repo is read from where the process runs') }
  assert(!same.call('dcr serve --name job', here), 'A process whose repository cannot be told is not taken for this one')
end
puts 'PASS dcr stop stops only the review of this checkout, not one of the same name elsewhere'

# A page opened before its revision was saved again under another commit still asks with the old key:
# it reads, sends and posts where the threads went, so a sent comment does not look unsent.
Dir.mktmpdir('dcr-moved-key') do |series|
  File.write(File.join(series, 'manifest.json'), JSON.generate('version' => 1, 'name' => 'feature', 'repo' => series, 'revisions' => [{'number' => 2, 'fingerprint' => 'def456'}]))
  before, after = 'dynamic-review:abc123:feature:2', 'dynamic-review:def456:feature:2'
  state = DCR::State.new(series)
  state.send_items(before, [{'id' => 'c1', 'text' => 'first question'}])
  state.rekey(before, after)
  api = DCR::LiveAPI.new(series)
  shown = api.call('GET', "/api/state?key=#{before}", nil)[1]
  assert(shown['threads'].dig('c1', 'delivery') == 'sent', "The old key's page must still see its sent comment: #{shown['threads']}")
  waiting = Thread.new { api.call('GET', "/api/poll?key=#{before}&since=#{shown['rev']}", nil)[1] } # asked before the next move
  sleep 0.6
  state.rekey(after, before)
  assert(waiting.value['threads'].dig('c1', 'delivery') == 'sent', 'A long poll that was waiting when the revision moved must answer with the moved threads')
  state.rekey(before, after)
  api.call('POST', '/api/send', -> { JSON.generate('key' => before, 'items' => [{'id' => 'c2', 'text' => 'second question'}]) })
  threads = state.read['threads']
  assert(threads.keys == [after] && threads[after].dig('c2', 'delivery') == 'sent', "A send with the old key must land with the moved threads: #{threads.keys}")
end
puts 'PASS a page opened before its revision moved to another commit reads and sends where its threads went'

# Two places hold the same review: a tab here and one on another origin, browser or device, whose
# storage events never reach each other. Each save names the copy it was built on (base), so a tab
# with an older copy that only scrolled cannot put back what the other resolved or marked viewed.
Dir.mktmpdir('dcr-two-writers') do |series|
  key = 'dynamic-review:abc123:feature:2'
  seeded = {'viewedFiles' => %w[a.rb b.rb], 'resolvedComments' => ['c1'], 'personalComments' => [{'id' => 'mine-1', 'subject' => 'Why?'}], 'scroll' => {'top' => 0}}
  api = DCR::LiveAPI.new(series)
  DCR::State.new(series).save_blob(key, seeded)
  save = ->(blob, base) { api.call('POST', '/api/state', -> { JSON.generate('key' => key, 'blob' => blob, 'base' => base) }) }
  here = seeded.merge('resolvedComments' => %w[c1 c2 c3], 'viewedFiles' => %w[a.rb b.rb c.rb], 'personalComments' => seeded['personalComments'] + [{'id' => 'mine-2', 'subject' => 'And?'}])
  save.call(here, seeded)
  status, body = save.call(seeded.merge('scroll' => {'top' => 900}, 'viewedFiles' => %w[a.rb]), seeded) # the other place: scrolled, unmarked b.rb
  saved = DCR::State.new(series).read['blobs'][key]
  assert(saved['resolvedComments'] == %w[c1 c2 c3], "A stale tab put back fewer resolved comments: #{saved['resolvedComments']}")
  assert(saved['viewedFiles'] == %w[a.rb c.rb], "Viewed marks must keep both places' changes: #{saved['viewedFiles']}")
  assert(saved['personalComments'].map { |entry| entry['id'] } == %w[mine-1 mine-2] && saved['scroll'] == {'top' => 900}, "Own comments and the newest scroll must both stay: #{saved}")
  assert(status == 200 && body['blob'] == saved, 'The save must answer with the merged progress, so the page can draw it')
  save.call(here.merge('resolvedComments' => %w[c1 c3]), here) # reopened c2 where it was resolved
  assert(DCR::State.new(series).read['blobs'][key]['resolvedComments'] == %w[c1 c3], 'Reopening a comment must still stick')
end
puts 'PASS a tab holding an older copy cannot undo what another place resolved or marked viewed'

# A page opened before its revision moved saves under the old key, and so does what it keeps beside it
# (KEY:try-seen). Both land with the moved review, the move takes them along, and a reload hands the
# browser the current copy under the old key, so its stale one is never sent as progress.
Dir.mktmpdir('dcr-moved-progress') do |series|
  File.write(File.join(series, 'manifest.json'), JSON.generate('version' => 1, 'name' => 'feature', 'repo' => series, 'revisions' => [{'number' => 2, 'fingerprint' => 'def456'}]))
  before, after = 'dynamic-review:abc123:feature:2', 'dynamic-review:def456:feature:2'
  state = DCR::State.new(series)
  state.save_blob(before, {'resolvedComments' => ['c1']})
  state.save_blob("#{before}:try-seen", {'shots' => 1})
  state.rekey(before, after)
  blobs = state.read['blobs']
  assert(blobs.keys.sort == [after, "#{after}:try-seen"], "The move left progress behind: #{blobs.keys}")
  api = DCR::LiveAPI.new(series)
  api.call('POST', '/api/state', -> { JSON.generate('key' => before, 'blob' => {'resolvedComments' => %w[c1 c2]}, 'base' => {'resolvedComments' => ['c1']}) })
  api.call('POST', '/api/state', -> { JSON.generate('key' => "#{before}:try-seen", 'blob' => {'shots' => 2}, 'base' => {'shots' => 1}) })
  blobs = state.read['blobs']
  assert(blobs.keys.sort == [after, "#{after}:try-seen"] && blobs[after]['resolvedComments'] == %w[c1 c2] && blobs["#{after}:try-seen"] == {'shots' => 2}, "A save under the old key went where nobody reads it: #{blobs}")
  seeded = api.progress
  assert(seeded[before] == blobs[after] && seeded["#{before}:try-seen"] == blobs["#{after}:try-seen"], 'A reload must give the old key the current copy')
end
puts 'PASS progress saved under a moved key lands with the moved review, and the move takes what sits beside it'
