#!/usr/bin/env ruby
# frozen_string_literal: true

# Run with ruby scripts/test_review.rb. No gems or application database needed.
require 'tmpdir'
ENV['DCR_CONFIG_DIR'] ||= Dir.mktmpdir('dcr-config') # never read or write the reviewer's own settings, adversaries or notes
require_relative 'review'

module ReviewChecks
  def self.assert(condition, message)
    raise message unless condition
  end

  def self.rejects(message)
    begin
      yield
    rescue ArgumentError
      return
    end
    raise message
  end

  def self.fixture
    identity = %w[user.name user.email].to_h do |key|
      value, status = Open3.capture2('git', 'config', '--get', key)
      raise "Configure your own Git #{key} before running the fixture checks" unless status.success? && !value.strip.empty?
      [key, value.strip]
    end
    Dir.mktmpdir('dynamic-review-check-') do |root|
      DynamicReviews.git(root, 'init', '-q')
      # Preserve the user's existing Git identity in disposable local fixtures.
      identity.each { |key, value| DynamicReviews.git(root, 'config', '--local', key, value) }
      File.write(File.join(root, 'sample.rb'), "class Sample\n  def value\n    1\n  end\nend\n")
      File.write(File.join(root, 'delete.txt'), "old\n")
      DynamicReviews.git(root, 'add', '.')
      tree = DynamicReviews.git(root, 'write-tree').strip
      commit = DynamicReviews.git(root, 'commit-tree', tree, '-m', 'test: create local review fixture').strip
      DynamicReviews.git(root, 'update-ref', 'HEAD', commit)
      yield root, commit
    end
  end

  def self.run
    checks = {}
    checks['pairs replacement blocks and preserves line numbers'] = lambda do
      patch = "@@ -10,4 +10,5 @@\n same\n-old one\n-old two\n+new one\n+new two\n+new three\n tail\n"
      hunk = DynamicReviews.hunks(patch, 'f1').first
      rows = DynamicReviews.diff_rows(hunk)
      assert(rows['split'][1]['old']['text'] == 'old one' && rows['split'][1]['new']['text'] == 'new one', 'Replacement pair is not aligned')
      assert(rows['split'][3]['old'].nil? && rows['split'][3]['new']['new'] == 13, 'Extra addition needs an empty old cell')
      assert(rows['split'].last['old']['old'] == 13 && rows['split'].last['new']['new'] == 14, 'Context line numbers drifted')
    end
    checks['validates related tests without losing or duplicating coverage'] = lambda do
      snapshot = {'files' => [{'id' => 'f1', 'path' => 'app/value.rb', 'hunks' => []}, {'id' => 'f2', 'path' => 'test/value_test.rb', 'hunks' => []}]}
      panel = {'title' => 'Related tests · Values', 'summary' => 'Invalid inputs retain the existing value.', 'entities' => ['f1'], 'files' => ['f2']}
      layer = {'items' => [{'file' => 'f1'}, {'file' => 'f2'}], 'related_tests' => [panel]}
      review = {'groups' => [{'layers' => [layer]}]}
      DynamicReviews.validate(snapshot, review)
      [panel.merge('entities' => ['missing']), panel.merge('files' => ['f1']), panel.merge('summary' => '')].each do |bad|
        rejects('Accepted invalid related tests') { DynamicReviews.validate(snapshot, {'groups' => [{'layers' => [layer.merge('related_tests' => [bad])]}]}) }
      end
      rejects('Duplicated tests in two panels') { DynamicReviews.validate(snapshot, {'groups' => [{'layers' => [layer.merge('related_tests' => [panel, panel])]}]}) }
      rejects('Silently left test files unassigned') { DynamicReviews.validate(snapshot, {'groups' => [{'layers' => [layer.merge('related_tests' => [])]}]}) }
      DynamicReviews.validate(snapshot, {'groups' => [{'layers' => [layer.reject { |key, _| key == 'related_tests' }]}]})
    end
    checks['takes where the work is as after_review and a short part only'] = lambda do
      snapshot = {'files' => [{'id' => 'f1', 'path' => 'app/value.rb', 'hunks' => []}]}
      review = {'groups' => [{'layers' => [{'items' => [{'file' => 'f1'}]}]}]}
      DynamicReviews.validate(snapshot, review.merge('stage' => {'after_review' => true, 'part' => 'Part 2 of 3: the fee window'}))
      [{'after_review' => 'yes'}, {'part' => ''}, {'part' => 'x' * 81}, {'name' => 'progress'}, 'progress'].each do |bad|
        rejects("Accepted stage #{bad.inspect}") { DynamicReviews.validate(snapshot, review.merge('stage' => bad)) }
      end
    end
    checks["takes a note's title that fits the list's line, and only on a note"] = lambda do
      snapshot = {'files' => [{'id' => 'f1', 'path' => 'app/value.rb', 'hunks' => [{'id' => 'f1h1'}]}]}
      item = {'file' => 'f1', 'summaries' => {'f1h1' => 'Returns two.'}}
      review = ->(titles) { {'groups' => [{'layers' => [{'items' => [item.merge('titles' => titles)]}]}]} }
      DynamicReviews.validate(snapshot, review.({'f1h1' => 'Returns two'}))
      [{'f1h1' => 'x' * 37}, {'f1h1' => ' '}, {'f1h2' => 'No such note'}, {'f1h1' => 2}].each do |bad|
        rejects("Accepted titles #{bad.inspect}") { DynamicReviews.validate(snapshot, review.(bad)) }
      end
    end
    checks["takes the change's issue as its key and its own page in Linear"] = lambda do
      snapshot = {'files' => [{'id' => 'f1', 'path' => 'app/value.rb', 'hunks' => []}]}
      review = {'groups' => [{'layers' => [{'items' => [{'file' => 'f1'}]}]}]}
      DynamicReviews.validate(snapshot, review.merge('issue' => {'key' => 'ACME-42', 'url' => 'https://linear.app/acme/issue/ACME-42/keep-the-value'}))
      [{'key' => 'ACME-42', 'url' => 'https://example.com/ACME-42'}, {'key' => 'ACME-42', 'url' => 'https://linear.app/acme/issue/ACME-43'}, {'key' => 'acme', 'url' => 'https://linear.app/acme/issue/acme'}, {'key' => 'ACME-42'}, 'ACME-42'].each do |bad|
        rejects("Accepted issue #{bad.inspect}") { DynamicReviews.validate(snapshot, review.merge('issue' => bad)) }
      end
    end
    checks['handles pure additions, deletions and missing final newline'] = lambda do
      addition = DynamicReviews.hunks("@@ -0,0 +1,2 @@\n+one\n+two\n\\ No newline at end of file\n", 'f1').first
      rows = DynamicReviews.diff_rows(addition)
      assert(rows['split'].all? { |row| row['old'].nil? }, 'Addition has phantom old numbers')
      assert(rows['unified'].last['no_newline'], 'Missing final newline was lost')
      deletion = DynamicReviews.hunks("@@ -4,1 +3,0 @@\n-gone\n", 'f2').first
      assert(DynamicReviews.diff_rows(deletion)['split'].first['new'].nil?, 'Deletion has phantom new number')
    end
    checks['shows a staged or committed deletion as a deletion, not an untracked file'] = lambda do
      fixture do |root, commit|
        DynamicReviews.git(root, 'rm', '-q', 'delete.txt')
        staged = DynamicReviews.collect(repo: root)['files'].find { |file| file['path'] == 'delete.txt' }
        assert(staged['patch'].include?('-old') && staged['note'].empty?, "A staged deletion was not shown: #{staged['note']}")
        DynamicReviews.git(root, 'commit', '-q', '-m', 'Delete it')
        committed = DynamicReviews.collect(repo: root, mode: 'series', base: commit)['files'].find { |file| file['path'] == 'delete.txt' }
        assert(committed['patch'].include?('-old') && committed['note'].empty?, "A committed deletion was not shown: #{committed['note']}")
      end
    end
    checks['collects net staged, unstaged, untracked and omitted content'] = lambda do
      fixture do |root, _commit|
        File.write(File.join(root, 'sample.rb'), "staged\n")
        DynamicReviews.git(root, 'add', 'sample.rb')
        File.write(File.join(root, 'sample.rb'), "final\n")
        File.delete(File.join(root, 'delete.txt'))
        File.write(File.join(root, '[literal].txt'), "literal\n")
        File.write(File.join(root, 'empty.txt'), '')
        File.write(File.join(root, '.env.local'), 'secret-fixture')
        FileUtils.mkdir_p(File.join(root, 'config'))
        File.write(File.join(root, 'config', 'credentials.yml.enc'), 'encrypted-fixture-one')
        File.binwrite(File.join(root, 'binary.bin'), "\0first")
        snapshot = DynamicReviews.collect(repo: root)
        files = snapshot['files'].to_h { |file| [file['path'], file] }
        assert(files['sample.rb']['patch'].include?('+final') && !files['sample.rb']['patch'].include?('+staged'), 'Net worktree scope is wrong')
        assert(files['delete.txt']['patch'].include?('-old'), 'Deletion missing')
        assert(files['[literal].txt']['patch'].include?('+literal'), 'Literal path not collected')
        assert(files.key?('empty.txt') && files['binary.bin']['patch'].empty?, 'Empty/binary accounting is wrong')
        assert(!JSON.generate(snapshot).include?('secret-fixture'), 'Sensitive file leaked')
        assert(!JSON.generate(snapshot).include?('encrypted-fixture-one') && files['config/credentials.yml.enc']['patch'].empty?, 'Encrypted credentials leaked')
        Dir.mktmpdir('brief-review-output-') do |out|
          stdout, stderr, status = Open3.capture3(RbConfig.ruby, File.join(__dir__, 'review.rb'), 'collect', '--repo', root, '--brief', '--out', File.join(out, 'snapshot.json'))
          raise stderr unless status.success?
          brief = JSON.parse(stdout)
          assert(brief['file_count'] == snapshot['files'].length && brief['hunk_count'] == snapshot['files'].sum { |f| f['hunks'].length }, 'Brief manifest counts are wrong')
          assert(brief['omitted'].any? { |f| f['path'] == 'config/credentials.yml.enc' }, 'Brief manifest hid an omitted credential file')
        end
        File.write(File.join(root, 'config', 'credentials.yml.enc'), 'encrypted-fixture-two')
        after_encrypted_edit = DynamicReviews.collect(repo: root)
        assert(snapshot['fingerprint'] != after_encrypted_edit['fingerprint'], 'Encrypted credential edit did not invalidate snapshot')
        File.binwrite(File.join(root, 'binary.bin'), "\0changed")
        assert(after_encrypted_edit['fingerprint'] != DynamicReviews.collect(repo: root)['fingerprint'], 'Omitted binary edit did not invalidate snapshot')
      end
    end
    checks['commit and PR scopes exclude dirty working files'] = lambda do
      fixture do |root, first|
        assert(DynamicReviews.collect(repo: root, mode: 'commit', commit: first)['files'].length == 2, 'Root commit scope failed')
        File.write(File.join(root, 'sample.rb'), "committed\n")
        DynamicReviews.git(root, 'add', '.')
        tree = DynamicReviews.git(root, 'write-tree').strip
        second = DynamicReviews.git(root, 'commit-tree', tree, '-p', first, '-m', 'test: update local review fixture').strip
        File.write(File.join(root, 'sample.rb'), "dirty\n")
        [DynamicReviews.collect(repo: root, mode: 'commit', commit: second), DynamicReviews.collect(repo: root, mode: 'pr', base: first, head: second)].each do |snapshot|
          assert(snapshot['files'].length == 1 && snapshot['files'][0]['patch'].include?('+committed'), 'Committed scope mismatch')
          assert(!snapshot['files'][0]['patch'].include?('+dirty'), 'Dirty content leaked into committed review')
        end
      end
    end
    checks['a checkout covers its whole branch from the default branch, not only what is not committed'] = lambda do
      fixture do |root, first|
        DynamicReviews.git(root, 'update-ref', 'refs/remotes/origin/main', first)
        DynamicReviews.git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
        DynamicReviews.git(root, 'checkout', '-q', '-b', 'feature')
        File.write(File.join(root, 'sample.rb'), "committed\n")
        DynamicReviews.git(root, 'commit', '-qam', 'test: commit on the branch')
        File.write(File.join(root, 'delete.txt'), "dirty\n")
        snapshot = DynamicReviews.collect(repo: root)
        assert(snapshot['base'] == first && snapshot['working_tree'], "A checkout starts where its branch leaves origin/main: #{snapshot['base']}")
        assert(snapshot['files'].map { |file| file['path'] } == %w[delete.txt sample.rb], 'A checkout shows the committed and the uncommitted files')
        assert(DynamicReviews.collect(repo: root, base: 'HEAD')['files'].map { |file| file['path'] } == %w[delete.txt], '--base HEAD keeps only what is not committed')
      end
    end
    checks['validates comment ranges, hunk coverage and safe offline rendering'] = lambda do
      fixture do |root, _commit|
        File.write(File.join(root, 'sample.rb'), "</script><script>unexpected()</script>\nsecond\n")
        snapshot = DynamicReviews.collect(repo: root)
        status = DynamicReviews.git(root, 'status', '--porcelain')
        file = snapshot['files'].first
        hunk = file['hunks'].first
        review = {'title' => 'Fixture', 'groups' => [{'title' => 'Group', 'layers' => [{'items' => [{'file' => file['id'], 'summaries' => {hunk['id'] => 'Explain this change'}}]}]}],
                  'comments' => [{'id' => 'note-1', 'label' => 'note', 'decoration' => 'non-blocking', 'subject' => 'A range note', 'hunk' => hunk['id'], 'side' => 'new', 'start' => 1, 'end' => 2}]}
        output = DynamicReviews.render(snapshot: snapshot, review: review, name: 'fixture')
        html = File.read(output)
        assert(!html.include?('</script><script>unexpected()'), 'Raw source can close the data script')
        assert(!html.match?(/<script\b[^>]*\bsrc=|<link\b[^>]*\bhref=(?!["']data:)/), 'Report depends on external scripts or styles')
        assert(DynamicReviews.extract(output)['review']['comments'].first['end'] == 2, 'Round trip lost comment range')
        assert(DynamicReviews.git(root, 'status', '--porcelain') == status, 'Rendering changed source status')
        assert(!DynamicReviews.git(root, 'check-ignore', '.reviews/fixture.html').empty?, 'Report not ignored')
        assert(DynamicReviews.collect(repo: root)['fingerprint'] == snapshot['fingerprint'], 'Report altered collection scope')
        review['comments'][0]['end'] = 999
        rejects('Invalid comment accepted') { DynamicReviews.validate(snapshot, review) }
        review['comments'][0]['end'] = 2
        review['groups'][0]['layers'][0]['items'][0]['summaries'] = {}
        rejects('Missing hunk accepted') { DynamicReviews.validate(snapshot, review) }
      end
    end
    checks['validates QA media, status and comment references'] = lambda do
      snapshot = {'fingerprint' => 'fixture'}
      qa = {'status' => 'pending', 'fingerprint' => 'fixture', 'summary' => 'Capture planned', 'flows' => []}
      ReviewQA.validate(qa, snapshot)
      qa['status'] = 'awaiting-environment'
      ReviewQA.validate(qa, snapshot)
      qa['status'] = 'complete'
      rejects('Empty completed QA accepted') { ReviewQA.validate(qa, snapshot) }
      qa['environment'] = 'Synthetic fixture'
      qa['flows'] = [{'title' => 'State', 'steps' => ['Open'], 'expected' => 'Visible', 'observed' => 'Visible', 'result' => 'passed',
                      'assets' => [{'caption' => 'State', 'data_uri' => 'https://example.com/private.png'}]}]
      rejects('External media accepted') { ReviewQA.validate(qa, snapshot) }
      asset = qa['flows'][0]['assets'][0]
      asset['data_uri'] = 'data:image/png;base64,' + Base64.strict_encode64('<svg>not a PNG</svg>')
      rejects('Spoofed image accepted') { ReviewQA.validate(qa, snapshot) }
      asset['data_uri'] = 'data:image/png;base64,' + Base64.strict_encode64("\x89PNG\r\n\x1a\n".b)
      asset['comment_id'] = 'missing'
      rejects('Unknown comment accepted') { ReviewQA.validate(qa, snapshot, {'comments' => []}) }
      asset.delete('comment_id')
      qa['flows'][0]['comment_id'] = 'missing'
      rejects('Unknown flow owner accepted') { ReviewQA.validate(qa, snapshot, {'comments' => []}) }
      qa['flows'][0].delete('comment_id')
      qa['flows'][0]['journey'] = ['Open', 'Select']
      ReviewQA.validate(qa, snapshot)
      [[], [''], [1], 'Open'].each do |invalid|
        qa['flows'][0]['journey'] = invalid
        rejects('Invalid journey accepted') { ReviewQA.validate(qa, snapshot) }
      end
      qa['flows'][0].delete('journey')
      ReviewQA.validate(qa, snapshot)
      qa['flows'][0]['presentation'] = 'sequence'
      rejects('Single-frame sequence accepted') { ReviewQA.validate(qa, snapshot) }
      qa['flows'][0]['assets'] = [asset, asset.dup]
      ReviewQA.validate(qa, snapshot)
      qa['flows'][0]['presentation'] = 'unknown'
      rejects('Unknown QA presentation accepted') { ReviewQA.validate(qa, snapshot) }
      qa['flows'][0].delete('presentation')
      qa['flows'][0]['assets'] = [asset]
      gif = Base64.strict_decode64('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')
      asset['data_uri'] = 'data:image/gif;base64,' + Base64.strict_encode64(gif)
      ReviewQA.validate(qa, snapshot)
      asset['data_uri'] = 'data:image/png;base64,' + Base64.strict_encode64(gif)
      rejects('GIF with a spoofed media type accepted') { ReviewQA.validate(qa, snapshot) }
      asset['data_uri'] = 'data:image/gif;base64,' + Base64.strict_encode64('<svg>not a GIF</svg>')
      rejects('Spoofed GIF accepted') { ReviewQA.validate(qa, snapshot) }
      asset['data_uri'] = 'data:image/gif;base64,' + Base64.strict_encode64(gif)
      qa['flows'][0]['motion_preview'] = {'caption' => 'Short step GIF', 'data_uri' => asset['data_uri']}
      ReviewQA.validate(qa, snapshot)
      qa['flows'][0]['motion_preview']['data_uri'] = 'data:image/png;base64,' + Base64.strict_encode64(gif)
      rejects('Non-GIF motion preview accepted') { ReviewQA.validate(qa, snapshot) }
      webm = "\x1a\x45\xdf\xa3".b + 'video fixture'
      qa['flows'][0]['motion_preview'] = {'caption' => 'Recorded interaction', 'data_uri' => 'data:video/webm;base64,' + Base64.strict_encode64(webm)}
      qa['flows'][0]['assets'] = []
      ReviewQA.validate(qa, snapshot)
      qa['flows'][0]['motion_preview']['data_uri'] = 'data:video/webm;base64,' + Base64.strict_encode64(gif)
      rejects('Spoofed video preview accepted') { ReviewQA.validate(qa, snapshot) }
      qa['flows'][0].delete('motion_preview')
      qa['flows'][0]['assets'] = []
      rejects('Completed visual QA without media accepted') { ReviewQA.validate(qa, snapshot) }
      qa['status'] = 'partial'
      ReviewQA.validate(qa, snapshot)
      qa['status'] = 'complete'
      qa['flows'][0]['assets'] = [asset]
      qa['flows'][0]['result'] = 'not-run'
      rejects('Unrun flow accepted as complete') { ReviewQA.validate(qa, snapshot) }
    end
    checks['captures complete source and restores only immutable historical context'] = lambda do
      Dir.mktmpdir do |repo|
        git = ->(*args) { DynamicReviews.git(repo, *args) }
        git.call('init', '-q')
        git.call('config', 'user.name', 'Fixture')
        git.call('config', 'user.email', 'fixture@example.test')
        before = (1..50).map { |n| "line #{n}\n" }.join
        File.write(File.join(repo, 'sample.txt'), before)
        git.call('add', '.'); git.call('commit', '-qm', 'base')
        after = before.sub('line 25', 'changed 25')
        File.write(File.join(repo, 'sample.txt'), after)
        working = DynamicReviews.collect(repo: repo)
        assert(working['files'][0]['source'] == {'old' => before, 'new' => after}, 'Full source missing')
        git.call('add', '.'); git.call('commit', '-qm', 'change')
        captured = DynamicReviews.collect(repo: repo, mode: 'commit', commit: 'HEAD')
        captured['files'][0].delete('source')
        File.write(File.join(repo, 'sample.txt'), 'later working edit')
        DynamicReviews.add_sources(captured)
        assert(captured['files'][0]['source']['new'] == after, 'Historical source substituted current worktree')
        omitted = DynamicReviews.collect(repo: repo, max_bytes: 10)
        assert(!omitted['files'][0].key?('source'), 'Oversize source embedded')
      end
    end
    checks.each do |description, check|
      check.call
      puts "PASS #{description}"
    end
    puts "#{checks.length} checks passed"
  end
end

ReviewChecks.run if $PROGRAM_NAME == __FILE__
