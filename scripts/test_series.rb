#!/usr/bin/env ruby
# frozen_string_literal: true
ENV['DCR_FOCUS'] = '0' # never raise the reader's browser from a test
require 'stringio'
require_relative 'test_review'
require_relative 'series'

module SeriesChecks
  module_function

  def assert(value, message)
    ReviewChecks.assert(value, message)
  end

  def rejects(message, &block)
    ReviewChecks.rejects(message, &block)
  end

  def initial(root)
    File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    2\n  end\nend\n")
    snapshot = DynamicReviews.collect(repo: root)
    file = snapshot['files'].first
    hid = file['hunks'].first['id']
    review = {'title' => 'Sample review', 'summary' => 'Review the new value.', 'effort' => {'score' => 1, 'reason' => 'Small change'}, 'coverage' => 'Original review', 'validation' => ['Original test result'],
              'groups' => [{'title' => 'Values', 'summary' => 'Keep related values together.', 'layers' => [{'title' => 'Return a value', 'items' => [{'file' => file['id'], 'summaries' => {hid => 'Return two.'}}]}]}],
              'comments' => [{'id' => 'value-note', 'hunk' => hid, 'side' => 'new', 'start' => 3, 'end' => 3, 'label' => 'note', 'decoration' => 'non-blocking', 'subject' => 'A source range'}],
              'findings' => [{'id' => 'F1', 'hunk' => hid, 'severity' => 'P2', 'title' => 'An example concern', 'body' => 'Synthetic concern', 'comment_id' => 'value-note'}],
              'context' => ReviewSeries.contexts(snapshot, ['delete.txt'])}
    DynamicReviews.render(snapshot: snapshot, review: review, name: 'initial')
  end

  def increment(out, finding: true)
    plan = ReviewSeries.read(File.join(out, 'plan.json'))
    draft = ReviewSeries.read(File.join(out, 'draft.json'))
    group = draft['groups'].first
    layer = group['layers'].first
    items = plan['changes']['required_hunks'].group_by { |h| h['file'] }.map do |fid, hunks|
      {'group' => group['id'], 'layer' => layer['id'], 'file' => fid, 'summaries' => hunks.to_h { |h| [h['hunk'], 'Explain the changed behavior.'] }}
    end
    decision = if finding
      old = plan['previous_findings'].first
      mapped = plan['changes']['mapping'][old['hunk']]
      [{'id' => 'F1', 'status' => 'open', 'reason' => 'Rechecked the example concern.', 'finding' => old.merge('hunk' => mapped['hunk'])}]
    else
      [{'id' => 'F1', 'status' => 'needs-rechecking', 'reason' => 'The code left this scope; this is not proof of resolution.'}]
    end
    {'since_previous' => 'A new increment.', 'review' => {'coverage' => 'Inspected new ranges and related callers.', 'validation' => ['Current checks not run: synthetic fixture.']}, 'items' => items, 'finding_updates' => decision}
  end

  def run
    checks = {}
    checks['reorders existing groups explicitly and remaps related tests by file identity'] = lambda do
      draft = {'groups' => [{'id' => 'consumer', 'layers' => [{'id' => 'display', 'items' => [{'file' => 'f1'}]}]},
                           {'id' => 'producer', 'layers' => [{'id' => 'capture', 'items' => [{'file' => 'f2'}]}]}], 'comments' => []}
      reordered = ReviewSeries.apply_update(draft, {'group_order' => ['producer', 'consumer']})
      assert(reordered['groups'].map { |group| group['id'] } == ['producer', 'consumer'], 'Existing groups did not move')
      rejects('Accepted incomplete group order') { ReviewSeries.apply_update(draft, {'group_order' => ['producer']}) }
      rejects('Accepted duplicate group IDs') { ReviewSeries.apply_update(draft, {'group_order' => ['producer', 'producer']}) }
      panel = {'title' => 'Related tests', 'summary' => 'Values remain valid.', 'entities' => ['f1'], 'files' => ['f2']}
      old = {'groups' => [{'layers' => [{'items' => [{'file' => 'f1', 'summaries' => {'h1' => 'Value'}}, {'file' => 'f2', 'summaries' => {'h2' => 'Coverage'}}], 'related_tests' => [panel]}]}]}
      current = {'files' => [{'id' => 'f8', 'hunks' => [{'id' => 'h8'}]}, {'id' => 'f9', 'hunks' => [{'id' => 'h9'}]}]}
      changes = {'files' => [{'previous_file' => 'f1', 'file' => 'f8'}, {'previous_file' => 'f2', 'file' => 'f9'}],
                 'mapping' => {'h1' => {'hunk' => 'h8'}, 'h2' => {'hunk' => 'h9'}}}
      remapped = ReviewSeries.draft_review(old, current, changes).dig('groups', 0, 'layers', 0, 'related_tests', 0)
      assert(remapped['entities'] == ['f8'] && remapped['files'] == ['f9'], 'Related tests kept stale file IDs')
      changes['mapping'].delete('h2')
      assert(!ReviewSeries.draft_review(old, current, changes).dig('groups', 0, 'layers', 0).key?('related_tests'), 'Removed test ranges kept an empty panel')
    end
    checks['matches ranges despite changed IDs/offsets; rejects ambiguous content'] = lambda do
      old_hunk = DynamicReviews.hunks("@@ -10,2 +10,2 @@\n-old\n+new\n same\n", 'f2').first
      new_hunk = DynamicReviews.hunks("@@ -20,2 +22,2 @@\n-old\n+new\n same\n", 'f9').first
      old = {'files' => [{'id' => 'f2', 'path' => 'x.rb', 'hunks' => [old_hunk]}]}
      current = {'files' => [{'id' => 'f9', 'path' => 'x.rb', 'hunks' => [new_hunk]}]}
      result = ReviewSeries.compare(old, current)
      assert(result['mapping']['f2h1']['new_offset'] == 12, 'New-side remap lost offset')
      review = {'groups' => [{'layers' => [{'items' => [{'file' => 'f2', 'summaries' => {'f2h1' => 'Explanation'}, 'titles' => {'f2h1' => 'Short title'}}]}]}], 'comments' => [{'id' => 'note', 'hunk' => 'f2h1', 'side' => 'new', 'start' => 10, 'end' => 11}]}
      remapped = ReviewSeries.draft_review(review, current, result)
      assert(remapped['comments'][0].values_at('hunk', 'start', 'end') == ['f9h1', 22, 23], 'Comment did not follow content')
      assert(remapped.dig('groups', 0, 'layers', 0, 'items', 0, 'titles') == {'f9h1' => 'Short title'}, "A note's title did not follow its note")
      current['files'][0]['hunks'] << new_hunk.merge('id' => 'f9h2')
      assert(ReviewSeries.compare(old, current)['mapping'].empty?, 'Ambiguous identical ranges were reused')
    end
    checks['saves immutable history, incrementally fills gaps and survives committing'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-increment-') do |out|
          report = initial(root)
          first = ReviewSeries.start(repo: root, name: 'values', report: report)
          original_bytes = File.binread(first)
          refreshed = ReviewSeries.refresh(repo: root, name: 'values')
          assert(DynamicReviews.extract(refreshed)['snapshot'] == DynamicReviews.extract(first)['snapshot'], 'UI refresh changed captured code')
          assert(ReviewSeries.manifest(File.dirname(refreshed))['revisions'].length == 1, 'UI refresh invented a revision')
          assert(File.binread(first) == original_bytes, 'UI refresh rewrote history')
          File.write(File.join(root, 'aaa.rb'), "NEW_VALUE = 3\n")
          result = ReviewSeries.prepare(repo: root, name: 'values', out: out)
          assert(result['reusable_ranges'] == 1 && result['ranges_to_inspect'].length == 1, 'Unchanged explanation not reused')
          draft = ReviewSeries.read(File.join(out, 'draft.json'))
          assert(draft['comments'][0]['hunk'] == 'f2h1', 'Sequential file ID change broke comment anchor')
          assert(draft['validation'].empty? && draft['findings'].empty?, 'Historical claims copied as fresh')
          update = increment(out)
          missing = ReviewSeries.copy(update); missing.delete('finding_updates')
          rejects('Old finding silently vanished') { ReviewSeries.publish(prepared: out, update: missing) }
          second = ReviewSeries.publish(prepared: out, update: update)
          payload = DynamicReviews.extract(second)
          assert(payload['review']['history']['revision'] == 2, 'Revision numbering failed')
          assert(payload['review']['findings'][0]['hunk'] == 'f2h1', 'Finding not remapped/reassessed')
          assert(File.binread(first) == original_bytes, 'Original revision changed')
          series_path = File.dirname(File.dirname(first))
          older_view = DynamicReviews.extract(File.join(series_path, 'revision-001.html'))
          original = DynamicReviews.extract(first)
          assert(older_view['snapshot'] == original['snapshot'], 'Browsing older revision changed its code')
          assert(older_view['review'].reject { |key, _| key == 'history' } == original['review'].reject { |key, _| key == 'history' }, 'Browsing older revision changed its conclusions')
          assert(older_view['review']['history']['revision'] == 1, 'Older view lost its revision identity')
          assert(older_view['review']['history']['entries'].map { |entry| entry['number'] } == [1, 2], 'Older view cannot navigate to the newer revision')
          ReviewSeries.refresh(repo: root, name: 'values')
          assert(File.binread(first) == original_bytes, 'Refreshing navigation rewrote original snapshot')
          assert(DynamicReviews.extract(File.join(series_path, 'revision-001.html')) == older_view, 'Refresh changed older review data')
          assert(File.read(File.join(root, '.reviews/values/index.html')).include?('002.html'), 'Index not advanced')
          rejects('Stale prepared review overwritten') { ReviewSeries.publish(prepared: out, update: update) }
          DynamicReviews.git(root, 'add', '.')
          tree = DynamicReviews.git(root, 'write-tree').strip
          parent = DynamicReviews.sha(root, 'HEAD')
          committed = DynamicReviews.git(root, 'commit-tree', tree, '-p', parent, '-m', 'test: commit reviewed changes').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', committed)
          unchanged = ReviewSeries.prepare(repo: root, name: 'values', out: out)
          assert(unchanged['status'] == 'unchanged', 'Committing alone created a fresh change')
          rejects('No-op revision created by default') { ReviewSeries.publish(prepared: out, update: update) }
          # The same code reviewed again on purpose is the same revision, although the commit gave
          # it another fingerprint: what the reader has on it goes with it.
          state = DCR::State.new(series_path)
          key = ->(page) { DCR::State.review_key(DynamicReviews.extract(page)['snapshot']['fingerprint'], 'values', 2) }
          was = key.call(second)
          state.save_blob(was, {'viewedFiles' => ['aaa.rb']})
          again = ReviewSeries.publish(prepared: out, update: increment(out).merge('since_previous' => 'Checked again after committing.'), record: true)
          account = DynamicReviews.extract(again)['review']['history']
          entries = ReviewSeries.manifest(series_path)['revisions']
          assert(again == second && entries.length == 2 && entries.last['saves'].map { |save| save['summary'] } == ['Checked again after committing.'] && account.values_at('revision', 'save') == [2, 1], 'A review of unchanged code became a new revision')
          assert(account['files'].any? { |file| file['state'] != 'unchanged' }, 'The revision forgot which files it changed')
          assert(key.call(again) != was && state.read['blobs'] == {key.call(again) => {'viewedFiles' => ['aaa.rb']}}, 'The reader\'s progress did not follow the revision to its committed code')
          File.write(File.join(root, 'delete.txt'), "dependency changed\n")
          changed = ReviewSeries.prepare(repo: root, name: 'values', out: out)
          assert(changed['changed_context'] == ['delete.txt'] && changed['reusable_ranges'].zero?, 'Dependency edit did not invalidate reuse')
          update = increment(out, finding: false)
          third = ReviewSeries.publish(prepared: out, update: update)
          concern = DynamicReviews.extract(third)['review']['history']['finding_states'].find { |s| s['id'] == 'F1' }
          assert(concern['status'] == 'needs-rechecking', 'Unanchored concern was treated as resolved')
        end
      end
    end
    checks['detects edits after preparation and protects history paths'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-stale-') do |out|
          report = initial(root)
          ReviewSeries.start(repo: root, name: 'values', report: report)
          File.write(File.join(root, 'aaa.rb'), "VALUE = 1\n")
          ReviewSeries.prepare(repo: root, name: 'values', out: out)
          update = increment(out)
          File.write(File.join(root, 'aaa.rb'), "VALUE = 2\n")
          rejects('Published stale code') { ReviewSeries.publish(prepared: out, update: update) }
          rejects('Series was overwritten') { ReviewSeries.start(repo: root, name: 'values', report: report) }
          rejects('Accepted path traversal') { ReviewSeries.directory(root, '../escape', create: true) }
          File.symlink(out, File.join(root, '.reviews/escape'))
          rejects('Followed series symlink') { ReviewSeries.directory(root, 'escape', create: true) }
          File.write(File.join(out, 'private.txt'), 'outside')
          File.symlink(out, File.join(root, 'context-link'))
          rejects('Read context outside checkout') { ReviewSeries.context_digest({'repo' => root, 'mode' => 'uncommitted'}, 'context-link/private.txt') }
        end
      end
    end
    checks['keeps PR scope committed and rejects moved bases or rewritten history'] = lambda do
      ReviewChecks.fixture do |root, first|
        Dir.mktmpdir('review-pr-') do |out|
          original = DynamicReviews.extract(initial(root))
          DynamicReviews.git(root, 'add', 'sample.rb')
          tree = DynamicReviews.git(root, 'write-tree').strip
          second = DynamicReviews.git(root, 'commit-tree', tree, '-p', first, '-m', 'test: create PR snapshot').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', second)
          snapshot = DynamicReviews.collect(repo: root, mode: 'pr', base: first, head: second)
          report = DynamicReviews.render(snapshot: snapshot, review: original['review'], name: 'pr')
          ReviewSeries.start(repo: root, name: 'pr-values', report: report)
          current = DynamicReviews.extract(File.join(root, '.reviews/pr-values/current.html'))
          assert(current['review']['history']['origin_mode'] == 'pr', 'PR comparison type lost in browsing view')
          labels = {'base' => first, 'head' => second, 'base_label' => 'main', 'head_label' => 'feature'}
          updated = ReviewSeries.apply_update(current['review'], {'review' => {'comparison' => labels}})
          assert(updated['comparison'] == labels, 'Comparison labels lost in review update')
          File.write(File.join(root, 'sample.rb'), "dirty working content\n")
          rejects('PR continued without verified refs') { ReviewSeries.prepare(repo: root, name: 'pr-values', out: out) }
          unchanged = ReviewSeries.prepare(repo: root, name: 'pr-values', out: out, base: first, head: second)
          assert(unchanged['status'] == 'unchanged', 'PR included dirty worktree content')
          amended = DynamicReviews.git(root, 'commit-tree', tree, '-p', first, '-m', 'test: amended PR snapshot').strip
          amended_prepare = ReviewSeries.prepare(repo: root, name: 'pr-values', out: out, base: first, head: amended)
          assert(amended_prepare['status'] == 'unchanged', 'Amended PR head with identical content was not accepted as unchanged')
          mixed = ReviewSeries.prepare(repo: root, name: 'pr-values', out: out, base: first, head: second, working_tree: true)
          captured = ReviewSeries.read(File.join(out, 'snapshot.json'))
          assert(mixed['status'] == 'changed' && captured['working_tree'], 'Explicit local scope was not captured')
          assert(captured['files'].any? { |file| file['patch'].include?('dirty working content') }, 'Current file content missing')
          rejects('Mismatched checkout accepted') { ReviewSeries.prepare(repo: root, name: 'pr-values', out: out, base: first, head: first, working_tree: true) }
          rejects('Moved PR base was accepted') { ReviewSeries.prepare(repo: root, name: 'pr-values', out: out, base: second, head: second) }
          rejects('Rewound PR head was accepted') { ReviewSeries.prepare(repo: root, name: 'pr-values', out: out, base: first, head: first) }
          old = original['snapshot']
          metadata_only = ReviewSeries.copy(old)
          metadata_only['files'][0]['patch'] = "old mode 100644\nnew mode 100755\n" + metadata_only['files'][0]['patch']
          assert(ReviewSeries.code_key(old) != ReviewSeries.code_key(metadata_only), 'Executable-bit change was ignored')
        end
      end
    end
    checks['a review of the checkout switches to its pull request, keeping what the reader has, and goes on showing the checkout when that has more'] = lambda do
      require_relative '../lib/dcr/github'
      [false, true].each do |ahead|
        ReviewChecks.fixture do |root, first|
          DynamicReviews.git(root, 'branch', 'main', first) unless DynamicReviews.git(root, 'branch', '--show-current').strip == 'main'
          DynamicReviews.git(root, 'checkout', '-q', '-b', 'feat/value')
          ReviewSeries.start(repo: root, name: 'mine', report: initial(root))
          series = File.join(root, '.reviews/mine')
          state = DCR::State.new(series)
          before = DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']
          state.user_message(DCR::State.review_key(before['fingerprint'], 'mine', 1), 'value-note', 'Why two?')
          DynamicReviews.git(root, 'add', 'sample.rb')
          second = DynamicReviews.git(root, 'commit-tree', DynamicReviews.git(root, 'write-tree').strip, '-p', first, '-m', 'test: push the change').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', second)
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n") if ahead
          pull = {'head' => second, 'base' => first, 'number' => 7, 'url' => 'https://github.com/acme/app/pull/7', 'title' => 'Keep the value', 'head_label' => 'feat/value', 'base_label' => 'main'}
          result = ReviewSeries.switch(repo: root, name: 'mine', pull: pull)
          history = ReviewSeries.manifest(series)
          assert(history['origin_mode'] == 'pr' && history['base'] == first && !history.key?('pinned_head') == !ahead, "The review is not the pull request's: #{history.except('revisions')}")
          # The pull request has the code revision 1 showed, so revision 1 became the pull request's.
          pushed = DynamicReviews.extract(File.join(series, 'revisions', '001.html'))
          assert(pushed['review']['comparison'].values_at('pr_url', 'pr_number', 'base', 'head', 'head_label') == ['https://github.com/acme/app/pull/7', 7, first, second, 'feat/value'], "Revision 1 does not name the pull request: #{pushed['review']['comparison']}")
          key = DCR::State.review_key(pushed['snapshot']['fingerprint'], 'mine', 1)
          assert(DCR::GitHub.new(series).send(:target, key).values_at(:commit, :unpushed) == [second, []], 'GitHub does not take comments on the pull request')
          assert(state.read.dig('threads', key, 'value-note', 'messages').map { |message| message['body'] } == ['Why two?'], 'The conversation was lost')
          if ahead
            assert(result.values_at('status', 'revision', 'followed') == ['updated', 2, true] && history['follows'] == 'checkout', "The checkout's extra file was not shown: #{result.except('unreviewed')}")
            local = DynamicReviews.extract(File.join(series, 'current.html'))
            target = DCR::GitHub.new(series).send(:target, DCR::State.review_key(local['snapshot']['fingerprint'], 'mine', 2))
            assert(local['review']['history']['local'] && target.values_at(:commit, :unpushed) == [second, ['extra.rb']], 'Comments could reach GitHub on code that is not pushed')
            assert(ReviewSeries.stale(repo: root, name: 'mine') == {'changed' => 0, 'pr' => true}, 'The checkout it shows was offered as an update')
          else
            assert(result.values_at('status', 'revision', 'followed') == ['updated', 1, false] && !history.key?('follows'), "The same code was saved as another revision: #{result.except('unreviewed')}")
            assert(ReviewSeries.stale(repo: root, name: 'mine') == {'changed' => 0, 'pinned' => true, 'pr' => true}, 'The review does not follow its pull request')
          end
          rejects('A review was switched twice') { ReviewSeries.switch(repo: root, name: 'mine', pull: pull) }
        end
      end
    end
    checks['a save of the same code under another commit that fails leaves the conversations where the page reads them'] = lambda do
      ReviewChecks.fixture do |root, first|
        Dir.mktmpdir('review-failed-save-') do |out|
          DynamicReviews.git(root, 'branch', 'main', first) unless DynamicReviews.git(root, 'branch', '--show-current').strip == 'main'
          DynamicReviews.git(root, 'checkout', '-q', '-b', 'feat/value')
          ReviewSeries.start(repo: root, name: 'mine', report: initial(root))
          series = File.join(root, '.reviews/mine')
          fingerprint = DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint']
          key = DCR::State.review_key(fingerprint, 'mine', 1)
          state = DCR::State.new(series)
          state.user_message(key, 'value-note', 'Why two?')
          DynamicReviews.git(root, 'add', 'sample.rb')
          second = DynamicReviews.git(root, 'commit-tree', DynamicReviews.git(root, 'write-tree').strip, '-p', first, '-m', 'test: push the change').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', second)
          pull = {'head' => second, 'base' => first, 'number' => 7, 'url' => 'https://github.com/acme/app/pull/7', 'title' => 'Keep the value', 'head_label' => 'feat/value', 'base_label' => 'main'}
          # The revision cannot be written, so saving it as the pushed commit's fails.
          revisions = File.join(series, 'revisions')
          begin
            File.chmod(0o555, revisions)
            failed = begin
              ReviewSeries.switch(repo: root, name: 'mine', pull: pull)
              false
            rescue Errno::EACCES
              true
            end
            assert(failed, 'The save was expected to fail')
          ensure
            File.chmod(0o755, revisions)
          end
          entry = ReviewSeries.manifest(series)['revisions'].last
          assert(entry['fingerprint'] == fingerprint, 'The failed save changed the revision')
          after = state.read
          assert(Array(after.dig('threads', key, 'value-note', 'messages')).map { |message| message['body'] } == ['Why two?'] && !after['moved']&.key?(key),
                 "The conversation left the key the page reads: #{after['threads'].keys}")
        end
      end
    end
    checks['the page offers a review of the checkout its branch\'s pull request, and switches to it'] = lambda do
      require_relative '../lib/dcr/live_api'
      ReviewChecks.fixture do |root, first|
        Dir.mktmpdir('review-switch-') do |out|
          DynamicReviews.git(root, 'branch', 'main', first) unless DynamicReviews.git(root, 'branch', '--show-current').strip == 'main'
          DynamicReviews.git(root, 'checkout', '-q', '-b', 'feat/value')
          DynamicReviews.git(root, 'remote', 'add', 'origin', 'git@github.com:acme/app.git')
          ReviewSeries.start(repo: root, name: 'mine', report: initial(root))
          series = File.join(root, '.reviews/mine')
          DynamicReviews.git(root, 'add', 'sample.rb')
          second = DynamicReviews.git(root, 'commit-tree', DynamicReviews.git(root, 'write-tree').strip, '-p', first, '-m', 'test: push the change').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', second)
          gh = File.join(out, 'gh')
          File.write(gh, "#!/bin/sh\ncat #{File.join(out, 'pulls.json')}\n")
          File.chmod(0o755, gh)
          pulls = ->(list) { File.write(File.join(out, 'pulls.json'), JSON.generate(list)) }
          api = -> { DCR::LiveAPI.new(series, github: DCR::GitHub.new(series, gh: gh)) }
          pulls.call([])
          assert(!api.call.call('GET', '/api/sync', nil)[1].key?('pull'), 'A branch with no pull request was offered one')
          assert(api.call.call('POST', '/api/switch', -> { '{}' })[1]['error'].include?('no open pull request'), 'A switch went ahead with no pull request')
          pulls.call([{'number' => 7, 'html_url' => 'https://github.com/acme/app/pull/7', 'title' => 'Keep the value', 'head' => {'sha' => second, 'ref' => 'feat/value'}, 'base' => {'sha' => first, 'ref' => 'main'}}])
          offered = api.call.call('GET', '/api/sync', nil)[1]
          assert(offered['pull'] == {'number' => 7, 'url' => 'https://github.com/acme/app/pull/7', 'title' => 'Keep the value'}, "The branch's pull request was not offered: #{offered}")
          switched = api.call.call('POST', '/api/switch', -> { '{}' })
          assert(switched[0] == 200 && switched[1].values_at('status', 'revision', 'followed') == ['updated', 1, false], "The switch did not save the pull request: #{switched}")
          after = api.call.call('GET', '/api/sync', nil)[1]
          assert(after.slice('pr', 'pinned', 'pull') == {'pr' => true, 'pinned' => true}, "The review does not follow its pull request: #{after}")
        end
      end
    end
    checks['a pull request review saved without its address is offered its pull request, and linked to it'] = lambda do
      require 'stringio'
      require_relative '../lib/dcr/live_api'
      ReviewChecks.fixture do |root, first|
        Dir.mktmpdir('review-unlinked-') do |out|
          DynamicReviews.git(root, 'branch', 'main', first) unless DynamicReviews.git(root, 'branch', '--show-current').strip == 'main'
          DynamicReviews.git(root, 'checkout', '-q', '-b', 'feat/value')
          DynamicReviews.git(root, 'remote', 'add', 'origin', 'git@github.com:acme/app.git')
          report = initial(root)
          DynamicReviews.git(root, 'add', 'sample.rb')
          second = DynamicReviews.git(root, 'commit-tree', DynamicReviews.git(root, 'write-tree').strip, '-p', first, '-m', 'test: push the change').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', second)
          original = DynamicReviews.extract(report)
          snapshot = DynamicReviews.collect(repo: root, mode: 'pr', base: first, head: second)
          # The agent named the branches and left the address out.
          report = DynamicReviews.render(snapshot: snapshot, name: 'bare', review: original['review'].merge('comparison' => {'base' => first, 'head' => second, 'base_label' => 'main', 'head_label' => 'feat/value'}))
          said = StringIO.new
          $stderr = said
          ReviewSeries.start(repo: root, name: 'bare', report: report)
          $stderr = STDERR
          assert(said.string.include?('does not say which pull request it is'), 'The agent was not told that the pull request is missing')
          series = File.join(root, '.reviews/bare')
          gh = File.join(out, 'gh')
          File.write(gh, "#!/bin/sh\ncat #{File.join(out, 'pulls.json')}\n")
          File.chmod(0o755, gh)
          pull = {'number' => 7, 'html_url' => 'https://github.com/acme/app/pull/7', 'title' => 'Keep the value', 'head' => {'sha' => second, 'ref' => 'feat/value'}, 'base' => {'sha' => first, 'ref' => 'main'}}
          File.write(File.join(out, 'pulls.json'), JSON.generate([pull]))
          api = -> { DCR::LiveAPI.new(series, github: DCR::GitHub.new(series, gh: gh)) }
          key = DCR::State.review_key(DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint'], 'bare', 1)
          assert(api.call.send(:code_check, key, false).values_at('done', 'kind') == [false, 'switch'], 'Publish did not offer the pull request')
          offered = api.call.call('GET', '/api/sync', nil)[1]
          assert(!offered['pr'] && offered.dig('pull', 'number') == 7, "Update did not offer the pull request: #{offered}")
          # Work in the checkout that is not pushed stays out: this review never followed it.
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          linked = api.call.call('POST', '/api/switch', -> { '{}' })
          assert(linked[0] == 200 && linked[1].values_at('status', 'revision', 'followed') == ['updated', 1, false], "The review was not linked in place: #{linked}")
          saved = DynamicReviews.extract(File.join(series, 'current.html'))
          assert(saved['review']['comparison'].values_at('pr_url', 'pr_number', 'head') == ['https://github.com/acme/app/pull/7', 7, second] && !ReviewSeries.manifest(series).key?('follows'), "The review does not name its pull request: #{saved['review']['comparison']}")
          assert(!ReviewSeries.stale(repo: root, name: 'bare').key?('unlinked'), 'A linked review still reads as unlinked')
          target = DCR::GitHub.new(series).send(:target, DCR::State.review_key(saved['snapshot']['fingerprint'], 'bare', 1))
          assert(target.values_at(:number, :commit, :unpushed) == [7, second, []], 'GitHub does not take the review on the pull request')
        end
      end
    end
    checks['a pull request review follows the checkout only once its reviewer says so, and returns to the verified head'] = lambda do
      require_relative '../lib/dcr/github'
      ReviewChecks.fixture do |root, first|
        Dir.mktmpdir('review-pr-follow-') do |out|
          original = DynamicReviews.extract(initial(root))
          DynamicReviews.git(root, 'add', 'sample.rb')
          second = DynamicReviews.git(root, 'commit-tree', DynamicReviews.git(root, 'write-tree').strip, '-p', first, '-m', 'test: create PR snapshot').strip
          DynamicReviews.git(root, 'update-ref', 'HEAD', second)
          snapshot = DynamicReviews.collect(repo: root, mode: 'pr', base: first, head: second)
          review = original['review'].merge('comparison' => {'base' => snapshot['base'], 'head' => second, 'pr_url' => 'https://github.com/acme/app/pull/7'})
          ReviewSeries.start(repo: root, name: 'pr-follow', report: DynamicReviews.render(snapshot: snapshot, review: review, name: 'pr-follow'))
          series = File.join(root, '.reviews/pr-follow')
          assert(ReviewSeries.stale(repo: root, name: 'pr-follow') == {'changed' => 0, 'pinned' => true, 'pr' => true}, 'A pull request review did not say it follows the pull request')
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          assert(ReviewSeries.stale(repo: root, name: 'pr-follow') == {'changed' => 1, 'pinned' => true, 'pr' => true}, 'The checkout was not compared with the pull request')
          rejects('A pull request review took the checkout unasked') { ReviewSeries.sync(repo: root, name: 'pr-follow') }
          result = ReviewSeries.sync(repo: root, name: 'pr-follow', follow: true)
          assert(result.values_at('status', 'revision') == ['updated', 2], 'Following the checkout did not save it')
          assert(ReviewSeries.manifest(series).values_at('follows', 'pinned_head') == ['checkout', second], 'The choice to follow the checkout was not kept')
          local = DynamicReviews.extract(File.join(series, 'current.html'))
          assert(local['review']['history']['local'] == true && local['snapshot']['working_tree'], 'The revision does not say it shows the checkout')
          assert(ReviewSeries.stale(repo: root, name: 'pr-follow') == {'changed' => 0, 'pr' => true}, 'A review that follows the checkout still asks')
          # GitHub takes comments only where the checkout shows what the pull request has.
          target = DCR::GitHub.new(series).send(:target, DCR::State.review_key(local['snapshot']['fingerprint'], 'pr-follow', 2))
          assert(target.values_at(:commit, :unpushed) == [second, ['extra.rb']] && target[:hunks].keys == ['sample.rb'], 'Comments could reach GitHub on code that is not pushed')
          File.write(File.join(root, 'extra.rb'), "EXTRA = 2\n")
          assert(ReviewSeries.sync(repo: root, name: 'pr-follow')['revision'] == 3, 'A later update asked again')
          # While it follows a checkout that has more than the pull request, an increment reviews the
          # checkout: a verified head would quietly drop that work, so it is refused.
          rejects('A verified head dropped the checkout\'s work from the review') { ReviewSeries.prepare(repo: root, name: 'pr-follow', out: out, base: first, head: second) }
          following = DynamicReviews.extract(File.join(series, 'current.html'))
          third_key = DCR::State.review_key(following['snapshot']['fingerprint'], 'pr-follow', 3)
          DCR::State.new(series).update { |saved| (saved['threads'][third_key] ||= {})['value-note'] = {'delivery' => 'delivered', 'live' => true, 'messages' => [], 'fix' => {'state' => 'done', 'at' => '2026-12-10T18:00:00Z'}} }
          File.write(File.join(root, 'extra.rb'), "EXTRA = 3\n")
          ReviewSeries.prepare(repo: root, name: 'pr-follow', out: out)
          ReviewSeries.publish(prepared: out, update: increment(out))
          moved_on = DynamicReviews.extract(File.join(series, 'current.html'))
          assert(moved_on['snapshot']['working_tree'] && moved_on['review']['history']['revision'] == 4 && ReviewSeries.manifest(series)['follows'] == 'checkout', 'An increment of a followed checkout did not show the checkout')
          fourth_key = DCR::State.review_key(moved_on['snapshot']['fingerprint'], 'pr-follow', 4)
          assert(DCR::State.new(series).read.dig('threads', fourth_key, 'value-note', 'fix', 'state') == 'done', 'A published increment left the conversations on the revision before it')
          # A review of the verified head again ends it, although local revisions came in between.
          File.unlink(File.join(root, 'extra.rb'))
          ReviewSeries.prepare(repo: root, name: 'pr-follow', out: out, base: first, head: second)
          ReviewSeries.publish(prepared: out, update: increment(out).merge('items' => []))
          assert(!ReviewSeries.manifest(series).key?('follows') && !DynamicReviews.extract(File.join(series, 'current.html'))['review']['history'].key?('local'), 'A review of the pull request did not end following the checkout')
          assert(ReviewSeries.stale(repo: root, name: 'pr-follow')['pinned'] == true, 'The review does not follow the pull request again')
          # Fix this asks for a change in the checkout, so it makes that choice itself.
          require_relative '../lib/dcr/live_api'
          current = DynamicReviews.extract(File.join(series, 'current.html'))
          key = DCR::State.review_key(current['snapshot']['fingerprint'], 'pr-follow', current['review']['history']['revision'])
          asked = DCR::LiveAPI.new(series).call('POST', '/api/fix', -> { JSON.generate({key: key, id: 'value-note', text: 'Use a named constant.'}) })
          assert(asked[0] == 200 && asked[1]['followed'] == true && !asked[1].key?('revision') && ReviewSeries.manifest(series)['follows'] == 'checkout', "A fix on a pull request's review did not have it follow the checkout: #{asked}")
          assert(DCR::State.new(series).read.dig('threads', key, 'value-note', 'fix', 'state') == 'requested', 'The fix did not reach the agent')
        end
      end
    end
    checks['Update on a pull request review takes the newer push from GitHub; the checkout only when the reader says so'] = lambda do
      require_relative '../lib/dcr/github'
      require_relative '../lib/dcr/live_api'
      ReviewChecks.fixture do |root, first|
        Dir.mktmpdir('review-pr-push-') do |out|
          original = DynamicReviews.extract(initial(root))
          git = ->(*args) { DynamicReviews.git(root, *args).strip }
          git.call('add', 'sample.rb')
          second = git.call('commit-tree', git.call('write-tree'), '-p', first, '-m', 'test: the pull request')
          git.call('update-ref', 'HEAD', second)
          snapshot = DynamicReviews.collect(repo: root, mode: 'pr', base: first, head: second)
          review = original['review'].merge('comparison' => {'base' => snapshot['base'], 'head' => second, 'pr_url' => 'https://github.com/acme/app/pull/7'})
          ReviewSeries.start(repo: root, name: 'pushed', report: DynamicReviews.render(snapshot: snapshot, review: review, name: 'pushed'))
          series = File.join(root, '.reviews/pushed')
          # Someone pushes a commit the checkout does not have checked out.
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          git.call('add', 'extra.rb')
          third = git.call('commit-tree', git.call('write-tree'), '-p', second, '-m', 'test: a newer push')
          git.call('rm', '-q', '--cached', 'extra.rb')
          File.unlink(File.join(root, 'extra.rb'))
          gh = File.join(out, 'gh')
          File.write(gh, "#!/bin/sh\ncat #{File.join(out, 'pull.json')}\n")
          File.chmod(0o755, gh)
          at = ->(head) { File.write(File.join(out, 'pull.json'), JSON.generate('head' => {'sha' => head}, 'base' => {'sha' => first, 'ref' => 'main'})) }
          api = ->(method, body = {}) { DCR::LiveAPI.new(series, github: DCR::GitHub.new(series, gh: gh)).call(method, '/api/sync', -> { JSON.generate(body) })[1] }
          at.call(second)
          assert(api.call('GET').slice('pinned', 'pr', 'remote') == {'pinned' => true, 'pr' => true}, "A pull request with nothing new was reported as pushed to: #{api.call('GET')}")
          assert(api.call('POST', {'from' => 'pr'})['status'] == 'unchanged', 'An update from a pull request with nothing new saved a revision')
          at.call(third)
          assert(api.call('GET')['remote'].slice('head', 'changed') == {'head' => third, 'changed' => 1}, "A newer push was not noticed: #{api.call('GET')}")
          assert(api.call('POST', {'from' => 'pr'}).values_at('status', 'revision') == ['updated', 2], 'The newer push was not saved as the next revision')
          saved = DynamicReviews.extract(File.join(series, 'current.html'))
          assert(saved['snapshot']['head'] == third && !saved['snapshot']['working_tree'] && !saved['review']['history'].key?('local') && saved['snapshot']['files'].map { |file| file['path'] } == %w[extra.rb sample.rb], 'The revision does not show the pull request as pushed')
          assert(!api.call('GET').key?('remote'), 'A push the review already shows is still offered')
          # The checkout is shown when the reader chooses it, and the pull request takes it back.
          # A checkout that does not have the push yet cannot be shown, and stops nothing else.
          assert(api.call('GET').slice('changed', 'behind', 'unavailable') == {'changed' => 0, 'behind' => 'This checkout is behind the code the review shows: pull the branch first, or ask your agent for a new review'}, "A checkout behind the pull request made the review unavailable: #{api.call('GET')}")
          git.call('update-ref', 'HEAD', third)
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          File.write(File.join(root, 'local.rb'), "LOCAL = 1\n")
          assert(api.call('GET').slice('changed', 'remote', 'behind') == {'changed' => 1}, "The checkout's own differences were lost: #{api.call('GET')}")
          assert(api.call('POST', {'follow' => true})['revision'] == 3 && ReviewSeries.manifest(series)['follows'] == 'checkout', 'The checkout was not followed when asked')
          assert(api.call('POST', {'from' => 'pr'})['revision'] == 4 && !ReviewSeries.manifest(series).key?('follows'), 'An update from the pull request did not take the review back to it')
          assert(DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['head'] == third, 'The review went back to something other than the pushed head')
          target = ->(revision) { DCR::GitHub.new(series, gh: gh).send(:target, DCR::State.review_key(DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint'], 'pushed', revision)) }
          assert(target.call(4).values_at(:commit, :unpushed) == [third, []], 'GitHub refused comments on the pull request it was updated to')
          # The reader pushes what the checkout showed: that revision becomes the pull request's, with no Update.
          assert(api.call('POST', {'follow' => true})['revision'] == 5 && target.call(5)[:unpushed].include?('local.rb'), 'The checkout was not followed again')
          checked = DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint']
          File.write(File.join(out, 'qa.json'), JSON.generate('qa' => {'status' => 'skipped', 'fingerprint' => checked, 'summary' => 'Checked on the checkout.'}, 'previews' => []))
          ReviewSeries.enrich(repo: root, name: 'pushed', revision: 5, update: File.join(out, 'qa.json'))
          git.call('add', 'extra.rb', 'local.rb')
          fourth = git.call('commit-tree', git.call('write-tree'), '-p', third, '-m', 'test: push the checkout')
          git.call('update-ref', 'HEAD', fourth)
          at.call(fourth)
          assert(!api.call('GET').key?('remote'), "A push of the code the review shows was offered as an update: #{api.call('GET')}")
          assert(ReviewSeries.manifest(series)['revisions'].length == 5, 'A push of the code the review shows saved a revision')
          saved = DynamicReviews.extract(File.join(series, 'current.html'))
          assert(saved['snapshot']['head'] == fourth && !saved['review']['history'].key?('local') && !ReviewSeries.manifest(series).key?('follows'), 'The revision does not show the pull request as pushed')
          assert(saved['review']['qa'].values_at('summary', 'fingerprint') == ['Checked on the checkout.', saved['snapshot']['fingerprint']], "The checkout's QA did not stay with the pushed code: #{saved['review']['qa']}")
          assert(target.call(5).values_at(:commit, :unpushed) == [fourth, []], 'GitHub still refused comments on pushed code')
        end
      end
    end
    checks['a branch that took in its base branch is updated from where it starts now, without what the base gained'] = lambda do
      ReviewChecks.fixture do |root, first|
        original = DynamicReviews.extract(initial(root))
        git = ->(*args) { DynamicReviews.git(root, *args).strip }
        git.call('add', 'sample.rb')
        second = git.call('commit-tree', git.call('write-tree'), '-p', first, '-m', 'test: the branch')
        git.call('update-ref', 'HEAD', second)
        git.call('update-ref', 'refs/heads/trunk', first)
        snapshot = DynamicReviews.collect(repo: root, mode: 'pr', base: first, head: second)
        review = original['review'].merge('comparison' => {'base' => snapshot['base'], 'head' => second, 'base_label' => 'trunk', 'pr_url' => 'https://github.com/acme/app/pull/7'})
        ReviewSeries.start(repo: root, name: 'merged', report: DynamicReviews.render(snapshot: snapshot, review: review, name: 'merged'))
        # trunk gains a change of its own, and the branch merges it in.
        File.write(File.join(root, 'delete.txt'), "newer\n")
        git.call('read-tree', first)
        git.call('add', 'delete.txt')
        trunk = git.call('commit-tree', git.call('write-tree'), '-p', first, '-m', 'test: trunk moves on')
        git.call('update-ref', 'refs/heads/trunk', trunk)
        git.call('add', 'sample.rb')
        git.call('update-ref', 'HEAD', git.call('commit-tree', git.call('write-tree'), '-p', second, '-p', trunk, '-m', 'test: merge trunk'))
        assert(ReviewSeries.stale(repo: root, name: 'merged') == {'changed' => 0, 'pinned' => true, 'pr' => true}, "What the base branch gained counts as the branch's change: #{ReviewSeries.stale(repo: root, name: 'merged')}")
        File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
        result = ReviewSeries.sync(repo: root, name: 'merged', follow: true)
        assert(result['files'] == [{'path' => 'extra.rb', 'state' => 'added'}] && ReviewSeries.manifest(File.join(root, '.reviews/merged'))['base'] == trunk, "The update did not go on from where the branch starts now: #{result['files']}")
        assert(DynamicReviews.extract(File.join(root, '.reviews/merged/current.html'))['snapshot']['files'].map { |file| file['path'] } == %w[extra.rb sample.rb], 'The review shows code the branch did not change')
        # A base branch that was rewritten (here: put back) is not somewhere to go on from: the reader is told.
        git.call('update-ref', 'refs/heads/trunk', first)
        assert(ReviewSeries.stale(repo: root, name: 'merged')['warning'].to_s.include?('Ask your agent for a new review'), 'A rewritten base branch was not reported')
      end
    end
    checks['attaches offline QA to the revision of its code without rewriting findings; rejects stale inputs'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-qa-check-') do |out|
          first = ReviewSeries.start(repo: root, name: 'qa-check', report: initial(root))
          payload = DynamicReviews.extract(first)
          png = Base64.strict_decode64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=')
          File.binwrite(File.join(out, 'state.png'), png)
          gif = Base64.strict_decode64('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')
          File.binwrite(File.join(out, 'motion.gif'), gif)
          File.binwrite(File.join(out, 'motion.webm'), "\x1a\x45\xdf\xa3".b + 'video fixture')
          qa = {'status' => 'complete', 'fingerprint' => payload['snapshot']['fingerprint'], 'summary' => 'A synthetic state was captured.', 'environment' => 'Synthetic fixture, not an application test.',
                'flows' => [{'title' => 'Inspect state', 'steps' => ['Inspect a synthetic state'], 'expected' => 'A sample image', 'observed' => 'Sample image attached', 'result' => 'passed',
                             'motion_preview' => {'path' => 'motion.webm', 'caption' => 'Synthetic video fixture'},
                             'assets' => [{'path' => 'state.png', 'caption' => 'Synthetic fixture', 'comment_id' => 'value-note'},
                                          {'path' => 'motion.gif', 'caption' => 'Synthetic animation'}]}]}
          input = File.join(out, 'qa.json')
          File.write(input, JSON.generate(qa))
          second = ReviewSeries.qa(repo: root, name: 'qa-check', revision: 1, update: input)
          after = DynamicReviews.extract(second)
          assert(File.read(second).include?('media-src data:;'), 'Offline media blocked by report CSP')
          entry = ReviewSeries.manifest(File.dirname(File.dirname(first)))['revisions'].last
          assert(second == first && entry['number'] == 1 && entry['saves'].map { |save| save['summary'] } == ['QA evidence updated: A synthetic state was captured.'], 'QA of the same code is not a save into its revision')
          assert(after['review']['history'].values_at('revision', 'save', 'summary') == [1, 1, payload['review']['history']['summary']], 'The page does not say it is the same revision, saved once more')
          assert(after['snapshot'] == payload['snapshot'] && after['review']['findings'] == payload['review']['findings'], 'QA changed code conclusions')
          assert(after['review']['qa']['flows'][0]['assets'][0]['data_uri'].start_with?('data:image/png;base64,'), 'Media not embedded')
          assert(after['review']['qa']['flows'][0]['assets'][1]['data_uri'].start_with?('data:image/gif;base64,'), 'GIF not embedded')
          assert(after['review']['qa']['flows'][0]['motion_preview']['data_uri'].start_with?('data:video/webm;base64,'), 'Motion preview not embedded')
          assert(!after['review']['qa']['flows'][0]['assets'][0].key?('path'), 'Scratch path leaked into report')
          rejects('The same QA saved twice') { ReviewSeries.qa(repo: root, name: 'qa-check', revision: 1, update: input) }
          qa['summary'] = 'New evidence'; File.write(input, JSON.generate(qa))
          rejects('QA for another revision accepted') { ReviewSeries.qa(repo: root, name: 'qa-check', revision: 2, update: input) }
          qa['fingerprint'] = 'wrong'; File.write(input, JSON.generate(qa))
          rejects('Wrong snapshot accepted') { ReviewSeries.qa(repo: root, name: 'qa-check', revision: 1, update: input) }
          qa['fingerprint'] = payload['snapshot']['fingerprint']; File.write(input, JSON.generate(qa))
          File.write(File.join(root, 'sample.rb'), "changed after capture\n")
          rejects('Changed source accepted') { ReviewSeries.qa(repo: root, name: 'qa-check', revision: 1, update: input) }
          draft = ReviewSeries.draft_review(after['review'], after['snapshot'], ReviewSeries.compare(after['snapshot'], after['snapshot']))
          assert(!draft.key?('qa'), 'An increment silently reused historical QA')
          saved = ReviewSeries.manifest(File.dirname(File.dirname(first)))['revisions']
          assert(saved.length == 1 && saved.last['saves'].length == 1, 'Rejected QA was saved')
        end
      end
    end
    checks['opens an outline in progress, keeps posted comments and finishes in the same revision'] = lambda do
      require_relative '../lib/dcr/live_cli'
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-in-progress-') do |out|
          File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    2\n  end\nend\n")
          snapshot = DynamicReviews.collect(repo: root)
          file = snapshot['files'].first
          hid = file['hunks'].first['id']
          outline = {'title' => 'Sample review', 'summary' => '', 'comparison' => {'url' => 'https://github.com/acme/shop/pull/7', 'number' => 7, 'base_label' => 'main'}, 'groups' => [{'title' => 'Values', 'summary' => 'Values.', 'layers' => [{'title' => 'Return a value', 'items' => [{'file' => file['id']}]}]}]}
          File.write(File.join(out, 'snapshot.json'), JSON.generate(snapshot))
          File.write(File.join(out, 'outline.json'), JSON.generate(outline))
          rejects('An unexplained review was saved as finished') { ReviewSeries.start(repo: root, name: 'live-check', snapshot: File.join(out, 'snapshot.json'), review: File.join(out, 'outline.json')) }
          first = ReviewSeries.start(repo: root, name: 'live-check', snapshot: File.join(out, 'snapshot.json'), review: File.join(out, 'outline.json'), in_progress: true)
          opened = DynamicReviews.extract(first)['review']
          assert(opened['status'] == 'in_progress', 'The outline was not marked in progress')
          assert(opened['comparison'].values_at('base', 'head') == snapshot.values_at('base', 'head') && opened.dig('comparison', 'pr_url').end_with?('/pull/7'), "Labels given without the code they name were not bound to it, so the page would ignore them: #{opened['comparison']}")
          assert(opened['comparison'].values_at('pr_number', 'url', 'number') == [7, nil, nil], "GitHub's names for the pull request (url, number, as dcr pr prints them) were not read as the review's, so its GitHub actions would not show: #{opened['comparison']}")
          assert(opened.dig('groups', 0, 'layers', 0, 'items', 0, 'summaries') == {hid => ''}, 'The outline did not give the walkthrough its ranges')
          series = File.dirname(File.dirname(first))
          state = DCR::State.new(series)
          comment = {'id' => 'value-two', 'hunk' => hid, 'side' => 'new', 'start' => 3, 'end' => 3, 'label' => 'question', 'decoration' => 'non-blocking', 'subject' => 'Why two?'}
          post = lambda do |value|
            File.write(File.join(out, 'comment.json'), JSON.generate(value))
            DCR::LiveCLI.comment(state, {file: File.join(out, 'comment.json')}, series)
          end
          post.call(comment)
          key = DCR::State.review_key(snapshot['fingerprint'], 'live-check', 1)
          assert(state.read.dig('comments', key).map { |entry| entry['id'] } == ['value-two'], 'The posted comment is not on the open review')
          rejects('A duplicate comment id was posted') { post.call(comment) }
          rejects('A comment outside its hunk was posted') { post.call(comment.merge('id' => 'far', 'start' => 40, 'end' => 40)) }
          rejects('A comment on only closing lines was posted') { post.call(comment.merge('id' => 'closing', 'start' => 4, 'end' => 5)) }
          # The Risk ranking arrives while the reader is on the diff, checked against the snapshot.
          risk = {'summary' => 'The value changes for every caller.', 'files' => [{'file' => file['id'], 'score' => 72, 'tags' => %w[shared-code user-facing], 'reason' => 'Every caller of value now gets two.', 'line' => 3}]}
          map = lambda do |value|
            File.write(File.join(out, 'risk.json'), JSON.generate(value))
            DCR::LiveCLI.risk_ranking(state, {file: File.join(out, 'risk.json')}, series)
          end
          rejects('An empty risk ranking was posted') { map.call(risk.merge('files' => [])) }
          rejects('A ranking of an unknown file was posted') { map.call(risk.merge('files' => [risk['files'][0].merge('file' => 'nope')])) }
          rejects('A tag outside the rubric was posted') { map.call(risk.merge('files' => [risk['files'][0].merge('tags' => ['browser-history'])])) }
          rejects('A file ranked twice was posted') { map.call(risk.merge('files' => risk['files'] * 2)) }
          rejects('A reason with a line break was posted') { map.call(risk.merge('files' => [risk['files'][0].merge('reason' => "One\nTwo")])) }
          rejects('A title longer than a line was posted') { map.call(risk.merge('files' => [risk['files'][0].merge('title' => 'x' * 61)])) }
          DCR::LiveCLI.risk_ranking(state, {none: 'Only copy changed'}, series)
          assert(state.read.dig('risk_rankings', key, 'none') == 'Only copy changed', 'Saying no file stands out was not kept')
          File.binwrite(File.join(out, 'screen.png'), "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==".unpack1('m'))
          File.write(File.join(out, 'shot.json'), JSON.generate('id' => 'two', 'path' => 'screen.png', 'title' => 'The value shows two', 'paths' => ['sample.rb']))
          DCR::LiveCLI.screenshot(state, {file: File.join(out, 'shot.json')}, series)
          map.call(risk.merge('files' => [risk['files'][0].merge('title' => 'Every caller gets two')]))
          map.call(risk)
          assert(state.read.dig('risk_rankings', key, 'files').length == 1, 'The posted risk ranking is not on the open review')
          rejects('An increment built on an unfinished review') { ReviewSeries.prepare(repo: root, name: 'live-check', out: File.join(out, 'prepared')) }
          full = outline.merge('summary' => 'Return two.', 'groups' => [{'title' => 'Values', 'summary' => 'Values.', 'layers' => [{'title' => 'Return a value', 'items' => [{'file' => file['id'], 'summaries' => {hid => 'Return two.'}}]}]}])
          File.write(File.join(out, 'full.json'), JSON.generate(full))
          second = ReviewSeries.finish(repo: root, name: 'live-check', review: File.join(out, 'full.json'))
          finished = DynamicReviews.extract(second)['review']
          assert(second == first && !finished.key?('status') && finished['history'].values_at('revision', 'save', 'summary') == [1, 1, 'Full review ready: walkthrough explanations, findings and validation.'], 'Finishing did not complete the revision the outline opened')
          assert(ReviewSeries.manifest(series)['revisions'].map { |entry| entry.values_at('number', 'summary') } == [[1, finished['history']['summary']]], 'The same code became a second revision')
          assert(finished['comments'].map { |entry| entry['id'] } == ['value-two'], 'Finishing lost the comment posted while in progress')
          assert(finished['risk_ranking'] == risk, 'Finishing lost the risk ranking posted while in progress')
          assert(finished['screenshots'].map { |shot| shot['id'] } == ['two'], 'Finishing lost the screenshot posted while in progress')
          rejects('A finished review was finished again') { ReviewSeries.finish(repo: root, name: 'live-check', review: File.join(out, 'full.json')) }
          rejects('A comment was posted to a finished review') { post.call(comment.merge('id' => 'late')) }
          # Rank again, on the finished review: the page shows it ranking and dcr wait hands the agent the task.
          done_key = key # the same code, so the same review: what the reader has on it stays
          state.request_risk_ranking(done_key)
          assert(state.read.dig('risk_rankings', done_key, 'requested'), 'A requested risk ranking does not show as being ranked')
          printed = DCR::LiveCLI.render(state.pending.last(1), '--repo r --name s')
          assert(printed.start_with?('RISK RANKING REQUEST.') && printed.include?('Rank the risk') && printed.include?('dcr risk-ranking --repo r --name s --file') && !printed.include?('REPLY ONLY'), "dcr wait must hand over the risk ranking request as a task:\n#{printed}")
          map.call(risk)
          assert(state.read.dig('risk_rankings', done_key, 'files').length == 1, 'A ranking redone on a finished review was not kept')
        end
      end
    end
    checks['offers no update for a file it cannot compare, once that is saved'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-symlink-') do |out|
          ReviewSeries.start(repo: root, name: 'link', report: initial(root))
          File.symlink('sample.rb', File.join(root, 'linked.rb'))
          assert(ReviewSeries.stale(repo: root, name: 'link') == {'changed' => 1}, 'A new untracked symlink was not noticed')
          assert(ReviewSeries.sync(repo: root, name: 'link')['status'] == 'updated', 'The symlink was not saved')
          # Before, Update still said 1 file here, and found nothing to do.
          assert(ReviewSeries.stale(repo: root, name: 'link') == {'changed' => 0}, "A saved symlink was still offered as an update: #{ReviewSeries.stale(repo: root, name: 'link')}")
        end
      end
    end
    checks['a written increment places the files an update parked at the end'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-place-') do |out|
          first = ReviewSeries.start(repo: root, name: 'place', report: initial(root))
          series = File.dirname(File.dirname(first))
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          ReviewSeries.sync(repo: root, name: 'place')
          assert(DynamicReviews.extract(File.join(series, 'current.html'))['review']['groups'].last['id'] == 'updates', 'The update did not park the new file')
          ReviewSeries.prepare(repo: root, name: 'place', out: out)
          update = increment(out, finding: false)
          parked = update.merge('items' => update['items'].map { |item| item['file'] == 'f1' ? item.merge('group' => 'updates', 'layer' => 'updates-step-1') : item })
          error = begin ReviewSeries.publish(prepared: out, update: parked); nil
                  rescue ArgumentError => e then e.message
                  end
          assert(error.to_s.include?('Added since the review'), "An increment kept new files parked at the end: #{error.inspect}")
          ReviewSeries.publish(prepared: out, update: update)
          groups = DynamicReviews.extract(File.join(series, 'current.html'))['review']['groups']
          placed = groups.first['layers'].first['items'].map { |item| item['file'] }
          assert(groups.none? { |group| group['id'] == 'updates' } && placed.include?('f1') && ReviewSeries.manifest(series)['revisions'].length == 2, 'The new file was not placed in its step, or placing it made another revision')
        end
      end
    end

    checks['a written increment keeps every comment, outdated ones included'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-keep-') do |out|
          first = ReviewSeries.start(repo: root, name: 'keep', report: initial(root))
          series = File.dirname(File.dirname(first))
          comments = -> { DynamicReviews.extract(File.join(series, 'current.html'))['review']['comments'] }
          File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    3\n  end\nend\n")
          ReviewSeries.prepare(repo: root, name: 'keep', out: out)
          draft = ReviewSeries.read(File.join(out, 'draft.json'))['comments']
          recheck = ReviewSeries.read(File.join(out, 'plan.json'))['comments_to_recheck']
          assert(draft.map { |comment| comment['id'] } == ['value-note'] && draft.first.dig('outdated', 'lines') == ['    2'] && recheck.map { |comment| comment['id'] } == ['value-note'], "A comment on changed code was not kept as outdated and handed over: #{draft}")
          ReviewSeries.publish(prepared: out, update: increment(out, finding: false))
          assert(comments.call.map { |comment| comment['id'] } == ['value-note'], 'Publishing an increment dropped the outdated comment')
          File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    4\n  end\nend\n")
          ReviewSeries.prepare(repo: root, name: 'keep', out: out)
          assert(ReviewSeries.read(File.join(out, 'plan.json'))['comments_to_recheck'].empty?, 'A comment outdated earlier was handed over again')
          ReviewSeries.publish(prepared: out, update: increment(out, finding: false).merge('finding_updates' => []))
          assert(comments.call.map { |comment| comment.values_at('id', 'general') } == [['value-note', true]], 'A comment outdated in an earlier revision was dropped by the next increment')
        end
      end
    end

    # A checkout reviewed, the review taken back to the pull request before the push, then the push:
    # the last revision has the code of the one the reviewer already read, and goes on from it.
    checks['an update to code an earlier revision had brings back what was read and settled there'] = lambda do
      require_relative '../lib/dcr/live_cli'
      ReviewChecks.fixture do |root, _commit|
        first = ReviewSeries.start(repo: root, name: 'again', report: initial(root))
        series = File.dirname(File.dirname(first))
        state = DCR::State.new(series)
        original = File.read(File.join(root, 'sample.rb'))
        changed = "class Sample\n  def value\n    3\n  end\nend\n"
        key_of = ->(number) { DCR::State.review_key(ReviewSeries.manifest(series)['revisions'].find { |revision| revision['number'] == number }['fingerprint'], 'again', number) }
        File.write(File.join(root, 'sample.rb'), changed)
        assert(ReviewSeries.sync(repo: root, name: 'again')['revision'] == 2, 'The change was not saved as revision 2')
        state.save_blob(key_of.call(2), state.read.dig('blobs', key_of.call(2)).to_h.merge('viewedFiles' => ['sample.rb']))
        said = ->(number, word) { DCR::LiveCLI.reply(state, {dir: series, outcome: word, second_opinion: false, agent: 'claude'}, ['value-note', "Said of revision #{number}."], nil) }
        said.call(2, 'addressed')
        File.write(File.join(root, 'sample.rb'), original)
        assert(ReviewSeries.sync(repo: root, name: 'again')['revision'] == 3, 'Going back was not saved as revision 3')
        said.call(3, 'still-applies')
        File.write(File.join(root, 'sample.rb'), changed)
        result = ReviewSeries.sync(repo: root, name: 'again')
        assert(result['revision'] == 4 && result['outdated_comments'].empty? && result['summary'].include?('the code of revision 2'), "The same code came back as new: #{result.slice('revision', 'summary', 'outdated')}")
        key = key_of.call(4)
        assert(state.read.dig('blobs', key, 'viewedFiles') == ['sample.rb'], 'A file read in revision 2 has to be read again in the same code')
        note = DynamicReviews.extract(File.join(series, 'current.html'))['review']['comments'].find { |comment| comment['id'] == 'value-note' }
        assert(note.dig('outdated', 'revision') == 1, "The comment is not where it was in revision 2: #{note}")
        thread = state.read.dig('threads', key, 'value-note')
        assert(thread['outcome'].values_at('verdict', 'revision') == ['addressed', 2], "What became of the comment in revision 2 did not come back: #{thread['outcome']}")
        assert(thread['messages'].map { |message| message['body'] }.include?('Said of revision 3.'), 'What was said since was dropped from the conversation')
      end
    end

    checks['updates a review to the current code: comments follow their lines or become outdated'] = lambda do
      require_relative '../lib/dcr/live_cli'
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-sync-') do |out|
          first = ReviewSeries.start(repo: root, name: 'live', report: initial(root))
          series = File.dirname(File.dirname(first))
          state = DCR::State.new(series)
          before = DynamicReviews.extract(first)['snapshot']
          hid = before['files'].first['hunks'].first['id']
          old_key = DCR::State.review_key(before['fingerprint'], 'live', 1)
          mine = ->(id, line) { {'id' => id, 'hunk' => hid, 'side' => 'new', 'start' => line, 'end' => line, 'label' => 'note', 'decoration' => 'non-blocking', 'subject' => id} }
          state.save_blob(old_key, {'personalComments' => [mine.call('mine-kept', 2), mine.call('mine-gone', 3), mine.call('mine-asked', 3).merge('label' => 'question')], 'viewedFiles' => ['sample.rb'], 'autoReviewed' => ['sample.rb'], 'notes' => {'group-1-step-1' => 'Mine'}})
          state.user_message(old_key, 'mine-kept', 'Why this name?')
          state.await_opinions(old_key, 'value-note', 'codex')
          state.add_opinion(old_key, 'value-note', 'codex', 'It should be three.', verdict: 'disagree', adversary: true)
          assert(ReviewSeries.sync(repo: root, name: 'live')['status'] == 'unchanged', 'Unchanged code was saved as an update')
          assert(ReviewSeries.stale(repo: root, name: 'live') == {'changed' => 0}, 'Unchanged code was reported as moved')
          File.write(File.join(root, 'sample.rb'), "# frozen_string_literal: true\nclass Sample\n  def value\n    3\n  end\nend\n")
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          assert(ReviewSeries.stale(repo: root, name: 'live') == {'changed' => 2}, 'Moved code was not noticed')
          result = ReviewSeries.sync(repo: root, name: 'live')
          assert(result.values_at('status', 'revision') == ['updated', 2] && result['outdated'] == ['value-note'], 'The update did not save the next revision')
          assert(result['unreviewed'].map { |range| range['path'] } == ['extra.rb', 'sample.rb'], 'The changed ranges were not handed over')
          saved = DynamicReviews.extract(File.join(series, 'current.html'))
          review = saved['review']
          # What this revision changed since the one before, as its own diff: the value went from 2 to 3
          # there, although the whole change still shows it going from 1 to 3.
          since = review['history']['since']
          lines = ->(path) { since['files'].find { |file| file['path'] == path }['hunks'].flat_map { |hunk| hunk['rows']['unified'] }.reject { |row| row['kind'] == 'context' }.map { |row| [row['kind'], row['text']] } }
          assert(since['revision'] == 1 && since['files'].map { |file| file.values_at('path', 'state') } == [%w[extra.rb joined], %w[sample.rb changed]], 'The revision does not say which files it changed since the previous one')
          assert(lines.call('sample.rb') == [['add', '# frozen_string_literal: true'], ['del', '    2'], ['add', '    3']] && lines.call('extra.rb') == [['add', 'EXTRA = 1']], "The diff since the previous revision is not between the two captured files: #{lines.call('sample.rb')}")
          # The page shows each file whole, so both texts travel with the diff.
          sample = since['files'].find { |file| file['path'] == 'sample.rb' }
          assert(sample['source']['new'] == File.read(File.join(root, 'sample.rb')) && sample['source']['old'].include?("    2\n"), 'The since view cannot show the file whole: its texts were not saved')
          # Nothing is committed yet, so what is not committed is the whole change, against the last commit.
          uncommitted = review['history']['uncommitted']
          assert(uncommitted['commit'] == saved['snapshot']['head'] && uncommitted['files'].map { |file| file.values_at('path', 'state') } == [%w[extra.rb joined], %w[sample.rb changed]], "What is not committed is not the checkout against its last commit: #{uncommitted['files'].map { |file| file['path'] }}")
          assert(uncommitted['files'].last['source']['new'] == File.read(File.join(root, 'sample.rb')) && uncommitted['files'].last['hunks'].first['rows'], 'What is not committed cannot be read whole')
          note = review['comments'].find { |comment| comment['id'] == 'value-note' }
          assert(note['general'] && !note.key?('hunk') && note['outdated'] == {'side' => 'new', 'start' => 3, 'end' => 3, 'path' => 'sample.rb', 'lines' => ['    2'], 'revision' => 1}, 'A comment on a changed line was not kept as outdated')
          assert(review['unreviewed'] == %w[f2h1 f1h1] && review['groups'].last['id'] == 'updates', 'New code was not placed unexplained')
          assert(review['findings'].empty? && review['history']['finding_states'].first['status'] == 'needs-rechecking', 'A finding on changed code stayed open unchecked')
          # Its comment is named, so the page knows it shows the finding (its title is not the comment's).
          assert(review['history']['finding_states'].first['comment_id'] == 'value-note', 'A finding to recheck lost the comment that shows it')
          new_key = DCR::State.review_key(saved['snapshot']['fingerprint'], 'live', 2)
          blob = state.read['blobs'][new_key]
          kept, gone = blob['personalComments']
          assert(kept.values_at('hunk', 'start', 'end') == ['f2h1', 3, 3], 'A comment on a line that only moved did not follow it')
          assert(gone['general'] && gone.dig('outdated', 'lines') == ['    2'], 'The reader\'s comment on a changed line was lost')
          assert(blob['viewedFiles'].empty? && blob['notes'] == {'group-1-step-1' => 'Mine'}, 'Progress did not come along as it should')
          # JevMyPR's verdict on the changed file marks it reviewed again, as it did the first time.
          assert(blob['autoReviewed'].empty?, 'A changed file stayed counted as marked by JevMyPR, so its new verdict could not mark it')
          assert(state.read.dig('threads', new_key, 'mine-kept', 'messages', 0, 'body') == 'Why this name?', 'The conversation did not come along')
          assert(ReviewSeries.sync(repo: root, name: 'live')['status'] == 'unchanged' && ReviewSeries.manifest(series)['revisions'].length == 2, 'A second update invented a revision')
          # What became of each comment the update outdated is the agent's to say. It is handed the
          # comment, the code it was written on, what changed since and what other agents said of it.
          lost = result['outdated_comments']
          assert(lost.map { |comment| comment.values_at('id', 'reader') } == [['value-note', nil], ['mine-gone', true]] && lost.none? { |comment| comment['id'] == 'mine-asked' } && lost.all? { |comment| comment['patch'].include?("-    2\n+    3") }, 'The outdated comments were not handed over with what changed under them, or the reader\'s question was asked for an outcome')
          brief = ReviewSeries.sync_brief(result)
          assert(brief.include?('OUTDATED COMMENT value-note (by ') && brief.include?('OUTDATED COMMENT mine-gone (written by the reviewer)') && brief.include?("revision 1):\n    2") && brief.include?('What changed in sample.rb since revision 1:'), "The agent is not told what each outdated comment was about:\n#{brief}")
          assert(brief.include?('- Codex (second reviewer, disagree): It should be three.') && brief.scan('What other agents said of it').length == 1, 'What the adversaries said of an outdated comment was not passed on')
          outcome = ->(id, word) { DCR::LiveCLI.reply(state, {dir: series, outcome: word, second_opinion: false, agent: 'claude'}, [id, 'The value is three now.'], nil) }
          outcome.call('value-note', 'addressed')
          said = state.read.dig('threads', new_key, 'value-note')
          assert(said['outcome'].values_at('verdict', 'revision', 'agent') == ['addressed', 2, 'claude'] && said['messages'].last.values_at('outcome', 'body') == ['addressed', 'The value is three now.'], 'The outcome was not kept on the comment\'s thread')
          assert(!state.read.dig('blobs', new_key, 'resolvedComments').to_a.include?('value-note'), 'An outcome resolved a comment; only the reviewer does')
          outcome.call('mine-gone', 'not-relevant')
          assert(state.read.dig('threads', new_key, 'mine-gone', 'outcome', 'verdict') == 'not-relevant', 'The agent could not say what became of the reader\'s own comment')
          rejects('An outcome on a comment the review does not have') { outcome.call('nobody', 'addressed') }
          rejects('An outcome outside the three') { outcome.call('value-note', 'fixed') }
          # The agent comments on what came in; the next full review still has to explain it. A
          # comment that takes up an outdated one says which.
          rejects('A follow-up of an unknown comment was posted') do
            File.write(File.join(out, 'comment.json'), JSON.generate(mine.call('lost-note', 1).merge('hunk' => 'f1h1', 'follows' => 'nobody')))
            DCR::LiveCLI.comment(state, {file: File.join(out, 'comment.json'), second_opinion: false}, series)
          end
          File.write(File.join(out, 'comment.json'), JSON.generate(mine.call('extra-note', 1).merge('hunk' => 'f1h1', 'follows' => 'value-note')))
          DCR::LiveCLI.comment(state, {file: File.join(out, 'comment.json'), second_opinion: false}, series)
          assert(state.read.dig('comments', new_key).last.values_at('id', 'follows') == %w[extra-note value-note], 'A follow-up lost the comment it takes up')
          prepared = ReviewSeries.prepare(repo: root, name: 'live', out: out)
          assert(prepared['status'] == 'changed' && prepared['ranges_to_inspect'].map { |range| range['hunk'] }.sort == %w[f1h1 f2h1], 'Unreviewed ranges were not left to inspect')
          assert(ReviewSeries.read(File.join(out, 'draft.json'))['comments'].map { |comment| comment['id'] } == %w[value-note extra-note], 'A comment posted after the update, or the outdated one it follows, was not kept')
          # Fix this: the one request that changes code, one at a time, so the revision a fix ends
          # in holds that fix and nothing else. For the same reason a review behind its code is
          # updated first, unasked: what was already different gets a revision of its own.
          require_relative '../lib/dcr/live_api'
          api = DCR::LiveAPI.new(series)
          fix = ->(id, extra = {}) { api.call('POST', '/api/fix', -> { JSON.generate({key: new_key, id: id, text: 'Use a named constant.'}.merge(extra)) }) }
          File.write(File.join(root, 'other.rb'), "OTHER = 1\n")
          behind = fix.call('extra-note')
          assert(behind[0] == 200 && behind[1].values_at('revision', 'followed') == [3, false] && ReviewSeries.stale(repo: root, name: 'live') == {'changed' => 0}, "A fix on a review behind its code did not update it first: #{behind}")
          new_key = DCR::State.review_key(DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint'], 'live', 3)
          assert(state.read.dig('threads', new_key, 'extra-note').values_at('delivery', 'live') == ['sent', true], 'Fix this did not reach the agent on the revision the update saved')
          asked = DCR::LiveCLI.render(state.pending.last(1), '--repo r --name s')
          assert(asked.start_with?('FIX REQUEST.') && asked.include?('Use a named constant.') && asked.include?('dcr sync --repo r --name s') && asked.include?("--outcome addressed extra-note") && asked.include?('STILL OPEN') && !asked.include?('REPLY ONLY') && asked.include?('No commits'), "dcr wait must hand over a fix as a task that changes code:\n#{asked}")
          # Asked while that one runs, others queue: any number, close together, from any page of the
          # review. Nothing is updated meanwhile, as the checkout may hold half of the running fix.
          fix_of = ->(id) { state.read.dig('threads', new_key, id, 'fix') || {} }
          handed = lambda do
            before = $stdout
            $stdout = StringIO.new
            DCR::LiveCLI.wait(state, {dir: series, timeout: 1})
            $stdout.string
          ensure
            $stdout = before
          end
          handed.call
          File.write(File.join(root, 'other.rb'), "OTHER = 2\n")
          answers = %w[value-note mine-kept].map { |id| Thread.new { fix.call(id) } }.map(&:value)
          assert(answers.all? { |answer| answer[0] == 200 && answer[1].dig('entry', 'state') == 'queued' }, "Fixes asked for close together were not queued: #{answers}")
          assert(ReviewSeries.manifest(series)['revisions'].length == 3, 'A half-made fix was saved as a revision')
          first, second = %w[value-note mine-kept].sort_by { |id| fix_of.call(id)['place'] }
          assert(fix.call(first)[0] == 200 && fix_of.call(first)['place'] == 1 && fix.call('extra-note')[1].dig('entry', 'state') == 'requested', 'Asking again moved a fix, or started one twice')
          assert(handed.call.include?('Timed out'), 'A queued fix was handed over while another one runs')
          update = api.call('POST', '/api/sync', -> { '{}' })
          assert(update[0] == 400 && update[1]['error'].include?('is changing the code'), "Update saved a revision of a half-made fix: #{update}")
          outcome.call('extra-note', 'addressed')
          assert(state.read.dig('threads', new_key, 'extra-note', 'fix', 'state') == 'done', 'Saying what was done did not end the fix')
          # Its turn: what the checkout has by then is saved first, as for a fix that starts at once.
          given = handed.call
          new_key = DCR::State.review_key(DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint'], 'live', 4)
          assert(given.include?("Thread: #{first}") && given.include?('FIX REQUEST.') && !given.include?("Thread: #{second}") && given.include?('They asked on revision 3, and the review is at revision 4 now'), "The next fix was not handed over alone, in its turn:\n#{given}")
          assert(fix_of.call(first)['state'] == 'requested' && fix_of.call(second)['state'] == 'queued', 'The queue did not come along to the new revision')
          # Asked from a page still on the revision before: it goes on in the latest one.
          stale_page = api.call('POST', '/api/fix', -> { JSON.generate(key: new_key.sub(/[0-9a-f]{64}:live:4/, "#{ReviewSeries.manifest(series)['revisions'][2]['fingerprint']}:live:3"), id: 'extra-note', text: 'Again.') })
          assert(stale_page[1].values_at('revision') == [4] && fix_of.call('extra-note')['state'] == 'queued', "A fix asked for on an earlier revision's page was lost there: #{stale_page}")
          # The running fix dealt with a queued one; another is resolved by the reader. Neither is handed over.
          outcome.call(second, 'addressed')
          state.save_blob(new_key, state.read['blobs'][new_key].merge('resolvedComments' => ['extra-note']))
          outcome.call(first, 'addressed')
          assert(fix_of.call(second)['state'] == 'done' && handed.call.include?('Timed out'), 'A fix that is no longer wanted was handed over')
          state.update { |saved| saved['blobs'][new_key]['resolvedComments'] = [] }
          # Its own lines change before its turn: the agent first says what became of the comment.
          File.write(File.join(root, 'extra.rb'), "EXTRA = 3\n")
          given = handed.call
          new_key = DCR::State.review_key(DynamicReviews.extract(File.join(series, 'current.html'))['snapshot']['fingerprint'], 'live', 5)
          assert(given.include?('OUTDATED COMMENT extra-note') && !given.include?('FIX REQUEST.') && fix_of.call('extra-note')['state'] == 'queued', "A queued fix was handed over on code that had already changed:\n#{given}")
          outcome.call('extra-note', 'addressed')
          assert(fix_of.call('extra-note')['state'] == 'done' && handed.call.include?('Timed out'), 'A queued fix the new code already dealt with was handed over')
          # A page still open on the revision they were asked on shows what became of them.
          third = "dynamic-review:#{ReviewSeries.manifest(series)['revisions'][2]['fingerprint']}:live:3"
          left_open = api.call('GET', "/api/state?key=#{third}", nil)[1]['threads']
          assert(state.read.dig('threads', third, second, 'fix', 'state') == 'queued' && [first, second, 'extra-note'].all? { |id| left_open.dig(id, 'fix', 'state') == 'done' && left_open[id]['outcome'] }, "A page open on an earlier revision still shows its fixes as running: #{left_open.transform_values { |thread| thread['fix'] }}")
          File.write(File.join(out, 'comment.json'), JSON.generate(mine.call('extra-again', 1).merge('hunk' => 'f1h1')))
          DCR::LiveCLI.comment(state, {file: File.join(out, 'comment.json'), second_opinion: false}, series)
          # What is asked depends on the comment: a suggestion is applied, and a question is acted
          # on with the reader's answer, which joins the conversation.
          assert(fix.call('value-note', ask: 'answer')[0] == 400 && fix.call('value-note', ask: 'rewrite')[0] == 400, 'A question was acted on without an answer, or an unknown request was taken')
          assert(fix.call('value-note', ask: 'answer', note: 'Yes, make it three.')[0] == 200, 'Acting on an answered question did not reach the agent')
          acted = DCR::LiveCLI.render(state.pending.last(1), '--repo r --name s')
          assert(acted.include?('What the reviewer asks: do what their latest message under the comment says') && state.read.dig('threads', new_key, 'value-note', 'messages').last.values_at('author', 'body') == ['user', 'Yes, make it three.'], "The answer did not go with the request:\n#{acted}")
          assert(asked.include?('What the reviewer asks: fix what the comment says.'), 'A plain fix does not say what is asked')
          # An agent that changes nothing and says why ends the fix too, without counting it as fixed.
          state.agent_reply('value-note', 'No change: the comment is wrong.', key: new_key)
          assert(state.read.dig('threads', new_key, 'value-note', 'fix', 'state') == 'declined' && fix.call('value-note')[0] == 200, 'A reply without a change left the other fixes blocked')
          # A fix handed over with a conversation keeps the two apart: only the fix changes code.
          state.send_items(new_key, [{'id' => 'mine-kept', 'text' => 'Why this name?'}])
          both = DCR::LiveCLI.render(state.pending.last(2), '--repo r --name s')
          assert(both.include?('REPLY ONLY') && both.include?('FIX REQUEST.') && both.end_with?('Every other thread is reply only. No commits, no pushes.'), "A fix beside a conversation ends on the wrong reminder:\n#{both.lines.last}")
          # A comment whose own lines the checkout already changed is outdated by that update:
          # there is nothing left to fix as it was written, and the agent says what became of it.
          state.agent_reply('value-note', 'No change.', key: new_key)
          File.write(File.join(root, 'extra.rb'), "EXTRA = 2\n")
          gone = fix.call('extra-again')
          assert(gone[0] == 200 && gone[1].values_at('revision', 'outdated', 'entry') == [6, true, nil], "A fix was asked for on code that had already changed: #{gone}")
        end
      end
    end
    checks['keeps the agent\'s screenshots: on the open page, in saved revisions, through an update while their files hold'] = lambda do
      require_relative '../lib/dcr/live_cli'
      require_relative '../lib/dcr/evidence'
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-screenshots-') do |out|
          first = ReviewSeries.start(repo: root, name: 'shots', report: initial(root))
          series = File.dirname(File.dirname(first))
          state = DCR::State.new(series)
          png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==".unpack1('m')
          File.binwrite(File.join(out, 'screen.png'), png)
          File.write(File.join(out, 'notes.txt'), 'not an image')
          post = lambda do |value|
            File.write(File.join(out, 'shots.json'), JSON.generate(value))
            DCR::LiveCLI.screenshot(state, {file: File.join(out, 'shots.json')}, series)
          end
          shown = {'id' => 'home', 'path' => 'screen.png', 'title' => 'The value on the home page', 'page' => '/', 'paths' => ['sample.rb']}
          post.call([shown, {'id' => 'on-note', 'path' => 'screen.png', 'title' => 'The value, wrong', 'comment_id' => 'value-note'}])
          key = ->(number, saved) { DCR::State.review_key(saved['snapshot']['fingerprint'], 'shots', number) }
          posted = state.read.dig('screenshots', key.call(1, DynamicReviews.extract(first)))
          assert(posted.map { |shot| shot.values_at('id', 'paths', 'comment_id') } == [['home', ['sample.rb'], nil], ['on-note', ['sample.rb'], 'value-note']], 'The screenshots are not on the open review, each with its files')
          # The page gets the records with its state and each image once, on its own.
          require_relative '../lib/dcr/live_api'
          require_relative '../lib/dcr/qa_request'
          api = DCR::LiveAPI.new(series)
          first_key = key.call(1, DynamicReviews.extract(first))
          listed = api.call('GET', "/api/state?key=#{first_key}", nil)[1]['screenshots']
          assert(listed.map { |shot| shot['id'] } == %w[home on-note] && listed.none? { |shot| shot.key?('file') || shot.key?('data_uri') }, 'The page was not told of the screenshots')
          assert(api.call('GET', "/api/screenshot?key=#{first_key}&id=home", nil)[1]['data_uri'].start_with?('data:image/png;base64,'), 'The page cannot fetch a screenshot')
          assert(api.call('GET', "/api/screenshot?key=#{first_key}&id=nope", nil)[0] == 400, 'An unknown screenshot was served')
          # Start QA review hands them over, so a clip can take a screenshot's place.
          DCR::QARequest.call(series_dir: series, state: state, key: first_key, route: '/', origin: 'http://127.0.0.1:1', app: nil, capture_dir: out)
          asked = state.read['outbox'].last['text']
          assert(asked.include?('- home: The value on the home page on / (Seen in the app)') && asked.include?('- on-note: The value, wrong (on comment value-note)'), 'The QA request did not list the screenshots')
          rejects('A screenshot of a file outside the review was posted') { post.call(shown.merge('id' => 'far', 'paths' => ['nope.rb'])) }
          rejects('A screenshot with no files was posted') { post.call(shown.except('paths').merge('id' => 'loose')) }
          rejects('A screenshot on an unknown comment was posted') { post.call(shown.merge('id' => 'lost', 'comment_id' => 'nobody')) }
          rejects('A file that is not an image was posted') { post.call(shown.merge('id' => 'text', 'path' => 'notes.txt')) }
          rejects('More screenshots than UI changes shows were posted') { post.call((1..6).map { |number| shown.merge('id' => "more-#{number}") }) }
          # The copy a screenshot tool shrinks for the model reads blurry as evidence; a capture at 2x is taken.
          require 'zlib'
          sized = lambda do |name, width, height|
            chunk = ->(type, data) { [data.bytesize].pack('N') + type + data + [Zlib.crc32(type + data)].pack('N') }
            File.binwrite(File.join(out, name), "\x89PNG\r\n\x1a\n".b + chunk.call('IHDR', [width, height, 8, 0, 0, 0, 0].pack('N2C5')) +
                                                chunk.call('IDAT', Zlib::Deflate.deflate("\0" * ((width + 1) * height))) + chunk.call('IEND', ''))
          end
          sized.call('tool.png', 1456, 820)
          sized.call('sharp.png', 2880, 1800)
          rejects('The shrunken copy a screenshot tool shows was posted') { post.call(shown.merge('id' => 'blurry', 'path' => 'tool.png')) }
          post.call(shown.merge('title' => 'The home page', 'path' => 'sharp.png'))
          # A QA clip of what a screenshot shows takes its place; the revision it is saved into keeps both.
          File.binwrite(File.join(out, 'clip.png'), png)
          DCR::Evidence.attach(series_dir: series, capture_dir: out, input: {'path' => File.join(out, 'clip.png'), 'title' => 'The value changes', 'observed' => 'It shows two.', 'result' => 'failed', 'comment_id' => 'value-note'})
          second = DynamicReviews.extract(File.join(series, 'current.html'))
          assert(second['review']['screenshots'].map { |shot| shot['id'] } == %w[on-note home] && second['review']['screenshots'].all? { |shot| shot['data_uri'].start_with?('data:image/png;base64,') && !shot.key?('file') }, 'The revision did not embed the screenshots')
          assert(second['review']['qa']['flows'].first['screenshot_id'] == 'on-note', 'The clip did not take the place of its comment\'s screenshot')
          # An update keeps a screenshot while none of its files changed.
          File.write(File.join(root, 'extra.rb'), "EXTRA = 1\n")
          elsewhere = ReviewSeries.sync(repo: root, name: 'shots')
          assert(elsewhere['screenshots_dropped'].empty?, 'An update dropped screenshots of files that did not change')
          # The change may have dealt with a comment on lines it did not touch, so the open ones are listed.
          assert(ReviewSeries.sync_brief(elsewhere).match?(/STILL OPEN.*^- value-note: /m), 'The agent was not told which comments are still open')
          assert(DynamicReviews.extract(File.join(series, 'current.html'))['review']['screenshots'].map { |shot| shot['id'] } == %w[on-note home], 'An update lost screenshots of files that did not change')
          File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    3\n  end\nend\n")
          result = ReviewSeries.sync(repo: root, name: 'shots')
          assert(!ReviewSeries.sync_brief(result).include?('STILL OPEN'), 'An outdated comment was listed as still on its lines')
          assert(result['screenshots_dropped'].map { |shot| shot['id'] } == %w[on-note home] && result['summary'].include?('2 screenshots of changed files were dropped'), 'An update kept screenshots of code that changed')
          assert(!DynamicReviews.extract(File.join(series, 'current.html'))['review'].key?('screenshots') && ReviewSeries.sync_brief(result).include?('- home: The home page (/)'), 'The dropped screenshots were not handed over')
          # A second, different capture of a page it already shows gets a heads-up; the same file again does not.
          File.binwrite(File.join(out, 'other.png'), "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=".unpack1('m'))
          require 'stringio'
          said = lambda do |value|
            original = $stdout
            $stdout = StringIO.new
            post.call(shown.merge('page' => '/x').merge(value))
            $stdout.string
          ensure
            $stdout = original
          end
          said.call('id' => 'p1')
          assert(!said.call('id' => 'p2').include?('Heads up'), 'Reusing an image was warned about')
          assert(said.call('id' => 'p3', 'path' => 'other.png').include?('Heads up: p3 is a second capture of /x, which p1, p2 already show'), 'A retake of a page already shown got no heads-up')
        end
      end
    end
    checks['a note or a step takes one picture before the change and one after, kept out of Seen in the app'] = lambda do
      require_relative '../lib/dcr/live_cli'
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-step-pictures-') do |out|
          first = ReviewSeries.start(repo: root, name: 'pictures', report: initial(root))
          series = File.dirname(File.dirname(first))
          state = DCR::State.new(series)
          File.binwrite(File.join(out, 'screen.png'), "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==".unpack1('m'))
          post = lambda do |value|
            File.write(File.join(out, 'shots.json'), JSON.generate(value))
            DCR::LiveCLI.screenshot(state, {file: File.join(out, 'shots.json')}, series)
          end
          shot = {'path' => 'screen.png', 'title' => 'The value on the home page', 'page' => '/', 'paths' => ['sample.rb'], 'step' => 'Return a value'}
          # Six screenshots fill Seen in the app; a step's pictures are not among them.
          post.call((1..6).map { |number| shot.except('step').merge('id' => "seen-#{number}") } + [shot.merge('id' => 'before', 'side' => 'before'), shot.merge('id' => 'after', 'side' => 'after')])
          posted = state.read.dig('screenshots', DCR::State.review_key(DynamicReviews.extract(first)['snapshot']['fingerprint'], 'pictures', 1))
          assert(posted.select { |one| one['step'] }.map { |one| one.values_at('id', 'step', 'side') } == [['before', 'Return a value', 'before'], ['after', 'Return a value', 'after']], 'The step\'s pictures were not kept with their step and side')
          rejects('A step picture with no side was posted') { post.call(shot.merge('id' => 'sideless')) }
          rejects('A picture of a step the review does not have was posted') { post.call(shot.merge('id' => 'nowhere', 'step' => 'Nowhere', 'side' => 'after')) }
          rejects('A second after picture of one step was posted') { post.call(shot.merge('id' => 'again', 'side' => 'after')) }
          rejects('A picture on a step and a comment was posted') { post.call(shot.merge('id' => 'both', 'side' => 'after', 'comment_id' => 'value-note')) }
          hid = DynamicReviews.extract(first)['snapshot']['files'].first['hunks'].first['id']
          note = shot.except('step', 'paths').merge('id' => 'note-after', 'hunk' => hid, 'side' => 'after')
          post.call(note)
          assert(state.read.dig('screenshots', DCR::State.review_key(DynamicReviews.extract(first)['snapshot']['fingerprint'], 'pictures', 1)).find { |one| one['id'] == 'note-after' }.values_at('hunk', 'side', 'paths') == [hid, 'after', ['sample.rb']], 'A note\'s picture was not kept on its change, with that change\'s file')
          rejects('A picture of a change the review does not have was posted') { post.call(note.merge('id' => 'nochange', 'hunk' => 'nope')) }
          rejects('A picture on a note and a step was posted') { post.call(note.merge('id' => 'twoplaces', 'step' => 'Return a value')) }
        end
      end
    end

    checks['a review served with the app is not finished without its screenshots or the reason, and the log says what ran'] = lambda do
      require_relative '../lib/dcr/live_cli'
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-served-') do |out|
          File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    2\n  end\nend\n")
          snapshot = DynamicReviews.collect(repo: root)
          file = snapshot['files'].first
          outline = {'title' => 'Sample review', 'summary' => 'Return two.', 'groups' => [{'title' => 'Values', 'summary' => 'Values.', 'layers' => [{'title' => 'Return a value', 'items' => [{'file' => file['id'], 'summaries' => {file['hunks'].first['id'] => 'Return two.'}}]}]}]}
          File.write(File.join(out, 'snapshot.json'), JSON.generate(snapshot))
          File.write(File.join(out, 'outline.json'), JSON.generate(outline))
          first = ReviewSeries.start(repo: root, name: 'served', snapshot: File.join(out, 'snapshot.json'), review: File.join(out, 'outline.json'), in_progress: true)
          series = File.dirname(File.dirname(first))
          File.write(File.join(series, '.serve.json'), JSON.generate('port' => 1, 'app_port' => 2))
          finish = -> { ReviewSeries.run(['finish', '--repo', root, '--name', 'served', '--review', File.join(out, 'outline.json')]) }
          rejects('A review served with the app was finished with no screenshot and no reason') { finish.call }
          begin
            DCR::LiveCLI.run('screenshot', ['--dir', series, '--none', ' '])
          rescue SystemExit
            nil
          end
          DCR::LiveCLI.run('screenshot', ['--dir', series, '--none', 'Only a constant changed'])
          finish.call
          assert(DynamicReviews.extract(File.join(series, 'current.html'))['review']['no_screenshots'] == 'Only a constant changed', 'The reason for no screenshots was not kept')
          log = DCR::Activity.entries(series).map { |row| row.values_at('command', 'outcome') }
          assert(log == [['series finish', 'failed'], ['screenshot --none', 'failed'], ['screenshot --none', 'ok'], ['series finish', 'ok']], "The log does not say what ran: #{log.inspect}")
          assert(DCR::Activity.entries(series).first['detail'].include?('shows no screenshot of it') && DCR::Activity.text(series).lines.length == 4, 'The log does not say why a command was refused')
        end
      end
    end
    checks['attaches QA and previews to the revision of their code in one save'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mktmpdir('review-enrich-check-') do |out|
          first = ReviewSeries.start(repo: root, name: 'enrich-check', report: initial(root))
          payload = DynamicReviews.extract(first)
          png = Base64.strict_decode64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=')
          File.binwrite(File.join(out, 'state.png'), png)
          qa = {'status' => 'complete', 'fingerprint' => payload['snapshot']['fingerprint'], 'summary' => 'Static state checked.',
                'environment' => 'Synthetic fixture for helper validation.',
                'flows' => [{'title' => 'Inspect state', 'steps' => ['Inspect the state'], 'expected' => 'Readable state',
                             'observed' => 'Readable synthetic state', 'result' => 'passed',
                             'assets' => [{'path' => 'state.png', 'caption' => 'Synthetic state'}]}]}
          preview = {'id' => 'sample', 'files' => [payload['snapshot']['files'].first['path']], 'title' => 'Sample',
                     'source' => 'example', 'status' => 'rendered', 'html' => '<!doctype html><html><body><p>Sample</p></body></html>'}
          input = File.join(out, 'enrich.json')
          File.write(input, JSON.generate({'qa' => qa, 'previews' => [preview], 'validation' => ['Synthetic visual state checked.']}))
          second = ReviewSeries.enrich(repo: root, name: 'enrich-check', revision: 1, update: input)
          after = DynamicReviews.extract(second)
          assert(second == first && after['review']['history'].values_at('revision', 'save') == [1, 1], 'Combined evidence was not one save into its revision')
          assert(after['review']['qa']['flows'][0]['assets'][0]['data_uri'].start_with?('data:image/png;base64,'), 'QA media was not embedded')
          assert(after['review']['previews'] == [preview], 'Template preview was not embedded')
          assert(after['review']['validation'] == ['Synthetic visual state checked.'], 'Enrichment did not update validation')
          assert(after['review']['findings'] == payload['review']['findings'], 'Enrichment changed code conclusions')
          rejects('The same evidence saved twice') { ReviewSeries.enrich(repo: root, name: 'enrich-check', revision: 1, update: input) }
          rejects('Evidence for another revision accepted') { ReviewSeries.enrich(repo: root, name: 'enrich-check', revision: 2, update: input) }
          saved = ReviewSeries.manifest(File.dirname(File.dirname(first)))['revisions']
          assert(saved.length == 1 && saved.last['saves'].length == 1, 'Rejected enrichment was saved')
        end
      end
    end
    checks['adds one requested template preview without requiring a full pass'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        Dir.mkdir(File.join(root, 'app'))
        Dir.mkdir(File.join(root, 'app/views'))
        %w[alpha beta gamma].each { |name| File.write(File.join(root, "app/views/#{name}.html.erb"), "<p>#{name}</p>\n") }
        snapshot = DynamicReviews.collect(repo: root)
        items = snapshot['files'].map { |file| {'file' => file['id'], 'summaries' => file['hunks'].to_h { |hunk| [hunk['id'], 'Show the changed view.'] }} }
        review = {'title' => 'View review', 'summary' => 'Three example views changed.', 'effort' => {'score' => 1, 'reason' => 'Three small templates'},
                  'coverage' => 'All templates reviewed.', 'validation' => ['Synthetic fixture only.'],
                  'groups' => [{'title' => 'Views', 'summary' => 'The two view examples belong together.', 'layers' => [{'title' => 'Render examples', 'items' => items}]}],
                  'comments' => [], 'findings' => []}
        Dir.mktmpdir('review-targeted-preview-') do |out|
          File.write(File.join(out, 'snapshot.json'), JSON.generate(snapshot))
          File.write(File.join(out, 'review.json'), JSON.generate(review))
          first = ReviewSeries.start(repo: root, name: 'targeted-previews', snapshot: File.join(out, 'snapshot.json'), review: File.join(out, 'review.json'))
          entry = lambda do |id|
            {'id' => id, 'files' => ["app/views/#{id}.html.erb"], 'status' => 'rendered', 'source' => 'example', 'title' => id,
             'html' => "<!doctype html><html><body><p>#{id}</p></body></html>"}
          end
          input = File.join(out, 'previews.json')
          File.write(input, JSON.generate('previews' => [entry.call('alpha')]))
          second = ReviewSeries.previews(repo: root, name: 'targeted-previews', revision: 1, update: input, targeted: true)
          partial = DynamicReviews.extract(second)['review']
          assert(partial['preview_scope'] == 'targeted' && partial['previews'].map { |preview| preview['id'] } == ['alpha'], 'Targeted preview did not preserve partial scope')
          assert(File.read(second).include?('Select for preview') && File.read(second).include?('Preview this template') && File.read(second).include?('data-request-preview'), 'Unrendered template lost its request control')
          qa = {'status' => 'complete', 'fingerprint' => snapshot['fingerprint'], 'summary' => 'Selected flow checked.',
                'environment' => 'Synthetic test fixture.', 'flows' => [{'title' => 'Selected flow', 'steps' => ['Open fixture'], 'expected' => 'Visible', 'observed' => 'Visible', 'result' => 'passed', 'assets' => [{'caption' => 'Fixture', 'data_uri' => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII='}]}]}
          File.write(input, JSON.generate('previews' => [entry.call('beta')], 'qa' => qa))
          combined = ReviewSeries.enrich(repo: root, name: 'targeted-previews', revision: 1, update: input, targeted: true)
          enriched = DynamicReviews.extract(combined)['review']
          assert(enriched['previews'].map { |p| p['id'] } == %w[alpha beta], 'Combined targeted update lost an existing preview')
          assert(enriched['qa']['summary'] == qa['summary'], 'Combined targeted update lost QA')
          assert(enriched['history'].values_at('revision', 'save') == [1, 2], 'Combined targeted batch was not one more save into the revision')
          File.write(input, JSON.generate('previews' => [entry.call('alpha'), entry.call('beta'), entry.call('gamma')]))
          third = ReviewSeries.previews(repo: root, name: 'targeted-previews', revision: 1, update: input)
          full = DynamicReviews.extract(third)['review']
          assert(!full.key?('preview_scope') && full['previews'].length == 3, 'Full pass did not replace the targeted set')
          assert(third == first && ReviewSeries.manifest(File.dirname(File.dirname(first)))['revisions'].length == 1, 'Previews of the same code became revisions')
        end
      end
    end
    checks['a presentation refresh keeps the captured code and evidence, and saves nothing'] = lambda do
      ReviewChecks.fixture do |root, _commit|
        first = ReviewSeries.start(repo: root, name: 'presentation', report: initial(root))
        before = File.binread(first)
        original = DynamicReviews.extract(first)
        # A refresh must not silently collect newer working code.
        File.write(File.join(root, 'sample.rb'), "unreviewed local change\n")
        current = ReviewSeries.refresh(repo: root, name: 'presentation')
        after = DynamicReviews.extract(current)
        assert(after['snapshot'] == original['snapshot'], 'Presentation refresh recollected code')
        assert(after['review'].reject { |k, _| k == 'history' } == original['review'].reject { |k, _| k == 'history' }, 'Presentation refresh changed analysis or evidence')
        assert(File.binread(first) == before, 'Presentation refresh rewrote the saved revision')
        saved = ReviewSeries.manifest(File.dirname(current))['revisions']
        assert(saved.length == 1 && !saved.last.key?('saves'), 'Presentation refresh was recorded as a revision or a save')
      end
    end
    checks['the last update leaves out what main brought when the branch was rebased onto it'] = lambda do
      ReviewChecks.fixture do |root, first|
        commit = lambda do |parent, files, message|
          files.each { |name, text| File.write(File.join(root, name), text) }
          DynamicReviews.git(root, 'add', '.')
          DynamicReviews.git(root, 'commit-tree', DynamicReviews.git(root, 'write-tree').strip, '-p', parent, '-m', message).strip
        end
        lines = (1..20).map { |n| "line #{n}\n" }
        base = commit.call(first, {'long.rb' => lines.join}, 'test: a long file on main')
        mine = lines.dup.tap { |copy| copy[1] = "line 2, mine\n" }
        branch = commit.call(base, {'long.rb' => mine.join}, 'test: the branch changes line 2')
        # Main moves on: a new file, and line 18 of the file the branch changes.
        File.delete(File.join(root, 'delete.txt'))
        main = commit.call(base, {'long.rb' => lines.dup.tap { |copy| copy[17] = "line 18, main\n" }.join, 'create.rb' => "CREATED = 1\n"}, 'test: main moves on, deleting a file')
        rebased = commit.call(main, {'long.rb' => mine.dup.tap { |copy| copy[17] = "line 18, main\n" }.join}, 'test: the branch rebased onto main')
        # The previous revision compared the rebased branch with the old base, so main's file was in it.
        stale = DynamicReviews.collect(repo: root, mode: 'pr', base: base, head: rebased)
        before = DynamicReviews.collect(repo: root, mode: 'pr', base: base, head: branch)
        after = DynamicReviews.collect(repo: root, mode: 'pr', base: main, head: rebased)
        assert((%w[create.rb delete.txt] - stale['files'].map { |file| file['path'] }).empty?, 'The fixture did not put main’s files in the stale revision')
        assert(ReviewSeries.since(stale, after, 1)['files'].empty?, "A file main brought shows in the last update: #{ReviewSeries.since(stale, after, 1)['files'].map { |file| file['path'] }}")
        assert(ReviewSeries.since(before, after, 1)['files'].empty?, 'A file whose own change is the same shows in the last update because main changed it elsewhere')
        again = commit.call(rebased, {'long.rb' => mine.dup.tap { |copy| copy[1] = "line 2, mine again\n"; copy[17] = "line 18, main\n" }.join}, 'test: the branch changes line 2 again')
        changed = ReviewSeries.since(after, DynamicReviews.collect(repo: root, mode: 'pr', base: main, head: again), 2)['files']
        assert(changed.map { |file| file.values_at('path', 'state') } == [%w[long.rb changed]], 'A change of the branch’s own is left out of the last update')
      end
    end
    checks["the review's page shows the pull request's description as last read, without comments or secrets"] = lambda do
      ReviewChecks.fixture do |root, _commit|
        first = ReviewSeries.start(repo: root, name: 'described', report: initial(root))
        series = File.dirname(File.dirname(first))
        url = 'https://github.com/acme/app/pull/7'
        body = "## What?\nKeeps the value.\n<!-- workspace-pr:visual:start -->\nToken ghp_#{'a1' * 18}\nhttps://claude.ai/code/session_01AbC"
        DCR::PRContext.store(series, 'url' => url, 'body' => body)
        shown = DynamicReviews.extract(ReviewSeries.refresh(repo: root, name: 'described'))['review']['pull_request']
        assert(shown['url'] == url && shown['body'].start_with?("## What?\nKeeps the value.") && shown['body'].include?('https://claude.ai/code/session_01AbC'), "The description is not on the page as written: #{shown}")
        assert(!shown['body'].include?('workspace-pr') && !shown['body'].include?('ghp_'), "HTML comments and secrets reached the page: #{shown['body']}")
        assert(!DynamicReviews.extract(first)['review'].key?('pull_request'), 'The saved revision was rewritten')
      end
    end
    checks.each { |description, check| check.call; puts "PASS #{description}" }
    puts "#{checks.length} series checks passed"
  end
end

SeriesChecks.run if $PROGRAM_NAME == __FILE__
