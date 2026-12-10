#!/usr/bin/env ruby
# frozen_string_literal: true

if (RUBY_VERSION.split('.').map(&:to_i) <=> [3, 1, 0]).negative?
  abort "Dynamic Code Reviews requires Ruby 3.1+ (found #{RUBY_VERSION}). Select a supported Ruby on PATH and retry."
end

# Ruby standard library only. Git collects the patch; this file owns scope,
# line alignment, validation and embedding. Browser presentation lives in assets/.
require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require 'optparse'
require 'pathname'
require 'time'
require_relative 'qa_assets'
require_relative 'previews'
require_relative 'screenshots'
require_relative '../lib/dcr/page'

module DynamicReviews
  LABELS = %w[issue suggestion question note praise nitpick todo thought chore typo polish quibble].freeze

  def self.git(root, *args, allowed: [0])
    literal = %w[diff ls-files ls-tree].include?(args.first) ? ['--literal-pathspecs'] : []
    output, error, status = Open3.capture3('git', *literal, '-C', root.to_s, *args)
    raise ArgumentError, error.strip unless allowed.include?(status.exitstatus)
    output
  end

  def self.text(bytes)
    bytes.dup.force_encoding(Encoding::UTF_8).scrub
  end

  def self.sha(root, ref)
    git(root, 'rev-parse', '--verify', '--end-of-options', "#{ref}^{commit}").strip
  end

  # The branch a checkout's work leaves from: the remote's default branch (origin/HEAD, else
  # origin/main or origin/master). Nil on that branch itself, or when there is none.
  def self.base_branch(root)
    ref = git(root, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD', allowed: [0, 1, 128]).strip
    ref = %w[origin/main origin/master].find { |name| !git(root, 'rev-parse', '--verify', '--quiet', "#{name}^{commit}", allowed: [0, 1, 128]).strip.empty? } if ref.empty?
    current = git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD', allowed: [0, 1, 128]).strip
    ref unless ref.nil? || ref.empty? || ref.delete_prefix('origin/') == current
  end

  # One row per context line or paired replacement. Unmatched added/deleted
  # lines have a genuinely empty cell on the other side, never a fake number.
  def self.diff_rows(hunk)
    old_line, new_line = hunk.values_at('old_start', 'new_start')
    unified = []
    hunk.fetch('patch').lines.drop(1).each do |raw|
      line = raw.delete_suffix("\n")
      kind = {' ' => 'context', '+' => 'add', '-' => 'del'}[line[0]]
      unless kind
        unified.last['no_newline'] = true if line.start_with?('\\') && unified.last
        next
      end
      entry = {'kind' => kind, 'text' => line[1..-1]}
      entry['old'] = old_line if kind != 'add'
      entry['new'] = new_line if kind != 'del'
      old_line += 1 if kind != 'add'
      new_line += 1 if kind != 'del'
      unified << entry
    end
    unless old_line == hunk['old_start'] + hunk['old_count'] && new_line == hunk['new_start'] + hunk['new_count']
      raise ArgumentError, "Hunk line counts do not match its header: #{hunk['id']}"
    end
    split = []
    pending = []
    flush = lambda do
      removed = pending.select { |line| line['kind'] == 'del' }
      added = pending.select { |line| line['kind'] == 'add' }
      [removed.length, added.length].max.times do |i|
        split << {'old' => removed[i], 'new' => added[i]}
      end
      pending.clear
    end
    unified.each do |line|
      if line['kind'] == 'context'
        flush.call
        split << {'old' => line, 'new' => line}
      else
        pending << line
      end
    end
    flush.call
    {'unified' => unified, 'split' => split}
  end

  def self.hunks(patch, file_id)
    matches = patch.to_enum(:scan, /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/).map { Regexp.last_match }
    matches.each_with_index.map do |match, index|
      hunk = {'id' => "#{file_id}h#{index + 1}", 'old_start' => match[1].to_i, 'old_count' => (match[2] || '1').to_i,
              'new_start' => match[3].to_i, 'new_count' => (match[4] || '1').to_i,
              'patch' => patch[match.begin(0)...(matches[index + 1]&.begin(0) || patch.length)]}
      diff_rows(hunk) # Reject inconsistent patches at collection time.
      hunk
    end
  end

  def self.sensitive?(path)
    path.split('/').any? { |part| %w[.secrets .env credentials].include?(part) || part.start_with?('.env.') } ||
      %w[.pem .key .p12 .pfx .enc].include?(File.extname(path))
  end

  def self.sensitive_identity(root, path, working_tree:, head:)
    if working_tree
      target = File.join(root, path)
      if File.symlink?(target)
        Digest::SHA256.hexdigest(JSON.generate(['120000', File.readlink(target)]))
      elsif File.file?(target)
        mode = (File.stat(target).mode & 0o111).zero? ? '100644' : '100755'
        Digest::SHA256.hexdigest(JSON.generate([mode, Digest::SHA256.file(target).hexdigest]))
      else
        'deleted'
      end
    else
      Digest::SHA256.hexdigest(git(root, 'ls-tree', '-z', head, '--', path))
    end
  end

  # A repository's critical files, chosen by the agent and approved by the reviewer, read whole:
  # each must be a file in the checkout, and there are few enough to review with care.
  SCOPE_LIMIT = 40
  TITLE_LIMIT = 36 # a note's title, one line of the walkthrough's list

  def self.scope(root, paths)
    paths = Array(paths).map { |entry| entry.is_a?(Hash) ? entry['path'] : entry }
    raise ArgumentError, 'The scope lists no files' if paths.empty?
    raise ArgumentError, "The scope lists #{paths.length} files; keep it to the #{SCOPE_LIMIT} most critical" if paths.length > SCOPE_LIMIT
    paths.each do |path|
      raise ArgumentError, "Scope paths are repository-relative files: #{path.inspect}" unless path.is_a?(String) && !path.empty? && !Pathname.new(path).absolute? && !path.split('/').include?('..')
      raise ArgumentError, "Not a file in the checkout: #{path}" unless File.file?(File.join(root, path)) && !File.symlink?(File.join(root, path))
    end
    paths.uniq.sort
  end

  # paths: only these files (a critical-code review keeps to its chosen ones).
  def self.collect(repo: '.', mode: 'uncommitted', commit: nil, base: nil, head: nil, max_bytes: 300_000, paths: nil, **_unused)
    root = git(repo, 'rev-parse', '--show-toplevel').strip
    if mode == 'repo'
      # The chosen files as they are now, each read whole: compared with nothing, all of it is new.
      paths = scope(root, paths)
      mode = 'series'
      base = git(root, 'hash-object', '-t', 'tree', '--stdin').strip
      head = nil
    end
    working_tree = mode == 'uncommitted' || (mode == 'series' && head.nil?)
    if mode == 'commit'
      raise ArgumentError, '--commit is required' unless commit
      head = sha(root, commit)
      parents = git(root, 'rev-list', '--parents', '-n', '1', head).split.drop(1)
      raise ArgumentError, 'Merge commit: select a parent with --base' if parents.length > 1 && !base
      base = base ? sha(root, base) : parents.first || git(root, 'hash-object', '-t', 'tree', '--stdin').strip
      raise ArgumentError, '--base must be a parent of the selected commit' if parents.any? && !parents.include?(base)
    elsif mode == 'pr'
      raise ArgumentError, 'PR mode requires verified --base and --head refs' unless base && head
      head = sha(root, head)
      base = git(root, 'merge-base', sha(root, base), head).strip
    elsif mode == 'uncommitted'
      # A checkout: its branch from where it leaves its base branch, through the working tree.
      # The page's Not committed tab shows the working tree against HEAD.
      head = sha(root, 'HEAD')
      from = base || base_branch(root)
      base = from ? git(root, 'merge-base', sha(root, from), head, allowed: [0, 1]).strip : head
      base = head if base.empty?
    elsif mode == 'series'
      raise ArgumentError, 'Series requires its original --base' unless base
      empty_tree = git(root, 'hash-object', '-t', 'tree', '--stdin').strip
      base = sha(root, base) unless base == empty_tree
      head = sha(root, head || 'HEAD')
    else
      raise ArgumentError, 'Mode must be uncommitted, commit, pr, series or repo'
    end
    raise ArgumentError, 'Unresolved conflicts: resolve them or choose a committed scope' if working_tree && !git(root, 'ls-files', '-u').empty?
    compare = working_tree ? [base] : [base, head]
    only = paths ? ['--', *paths] : []
    listed = git(root, 'diff', '--name-only', '-z', '--no-renames', *compare, *only).split("\0")
    # Untracked: what git lists as others. A file deleted since the base is not in the index either,
    # and is a deletion to show, not an untracked file.
    untracked = working_tree ? git(root, 'ls-files', '--others', '--exclude-standard', '-z', *only).split("\0").to_set : Set.new
    listed += untracked.to_a
    files = listed.uniq.sort.reject { |path| path == '.reviews' || path.start_with?('.reviews/') }.map.with_index do |path, index|
      file = {'id' => "f#{index + 1}", 'path' => text(path), 'note' => '', 'patch' => '', 'hunks' => []}
      target = File.join(root, path)
      if sensitive?(path)
        file['note'] = 'Excluded: potentially sensitive file'
        file['content_digest'] = sensitive_identity(root, path, working_tree: working_tree, head: head) if File.extname(path) == '.enc'
      elsif untracked.include?(path)
        if File.symlink?(target) || !File.file?(target)
          file['note'] = 'Untracked symlink or non-regular file; content omitted'
        else
          file['content_digest'] = Digest::SHA256.file(target).hexdigest
          file['git_mode'] = (File.stat(target).mode & 0o111).zero? ? '100644' : '100755'
          if File.size(target) > max_bytes
            file['note'] = 'Large untracked file omitted; inspect separately'
          else
            data = File.binread(target)
            if data.include?("\0")
              file['note'] = 'Binary untracked file; content omitted'
            else
              lines = text(data).lines.map { |line| "+#{line}" }
              unless lines.empty?
                file['patch'] = "--- /dev/null\n+++ b/#{text(path)}\n@@ -0,0 +1,#{lines.length} @@\n#{lines.join}"
                file['patch'] += "\n\\ No newline at end of file\n" unless data.end_with?("\n")
              end
              file['note'] = 'Untracked addition'
            end
          end
        end
      else
        patch = git(root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--unified=3', *compare, '--', path)
        file['content_digest'] = Digest::SHA256.hexdigest(patch)
        file['patch'] = text(patch) if patch.bytesize <= max_bytes
        file['note'] = 'Patch omitted: exceeds size limit' if patch.bytesize > max_bytes
      end
      file['hunks'] = hunks(file['patch'], file['id'])
      file['note'] = 'Metadata-only or binary change; inspect patch header' if file['hunks'].empty? && !file['patch'].empty?
      file['digest'] = Digest::SHA256.hexdigest(JSON.generate(file))
      file
    end
    fingerprint = Digest::SHA256.hexdigest(JSON.generate([root, mode, base, head, files, *([paths] if paths)]))
    result = {'version' => 2, 'repo' => root, 'mode' => mode, 'base' => base, 'head' => head,
              'created' => Time.now.utc.iso8601, 'fingerprint' => fingerprint, 'files' => files}
    result['working_tree'] = working_tree if mode == 'series' || mode == 'uncommitted'
    result['paths'] = paths if paths
    add_sources(result, working_tree: working_tree, max_bytes: max_bytes)
  end

  # Full context is captured separately from patch identity. Legacy committed
  # reports can recover it from immutable Git objects, never today's worktree.
  def self.add_sources(snapshot, working_tree: false, max_bytes: 300_000)
    snapshot['files'].each do |file|
      next if file.key?('source') || sensitive?(file['path']) || file['patch'].empty? || file['note'].include?('omitted')
      root, path = snapshot['repo'], file['path']
      source = %w[old new].to_h do |side|
        ref = snapshot[side == 'old' ? 'base' : 'head']
        entry = git(root, 'ls-tree', ref, '--', path).split
        data = if side == 'new' && working_tree
                 target = File.join(root, path)
                 next [side, nil] if File.symlink?(target) || (File.file?(target) && File.size(target) > max_bytes)
                 File.file?(target) ? File.binread(target) : ''
               elsif entry.empty?
                 ''
               elsif entry[1] == 'blob' && %w[100644 100755].include?(entry[0]) && git(root, 'cat-file', '-s', entry[2]).to_i <= max_bytes
                 git(root, 'cat-file', 'blob', entry[2])
               end
        [side, data && !data.include?("\0") ? text(data) : nil]
      end
      file['source'] = source if source.values.all?
    rescue ArgumentError, Errno::ENOENT
      # Exported reports remain usable if the original repository is absent.
      next
    end
    snapshot
  end

  def self.test_path?(path)
    path.match?(%r{(^|/)(test|tests|spec|specs|fixtures|__tests__)(/|$)|\.(test|spec)\.[^.]+$}i)
  end

  def self.validate(snapshot, review)
    ReviewQA.validate(review['qa'], snapshot, review)
    ReviewPreviews.validate(review['previews'], snapshot, full: review['preview_scope'] != 'targeted')
    ReviewScreenshots.validate(review['screenshots'], snapshot, review)
    raise ArgumentError, 'no_screenshots is a short reason' if review.key?('no_screenshots') && !(review['no_screenshots'].is_a?(String) && review['no_screenshots'].length.between?(1, 200))
    raise ArgumentError, 'Review status can only be in_progress' if review.key?('status') && review['status'] != 'in_progress'
    files = snapshot.fetch('files').to_h { |file| [file.fetch('id'), file] }
    hunks = hunk_index(snapshot)
    covered, seen = [], []
    review.fetch('groups').each do |group|
      group.fetch('layers').each do |layer|
        layer_files = layer.fetch('items').map { |item| item.fetch('file') }
        grouped_tests = []
        Array(layer['related_tests']).each do |panel|
          unless %w[title summary].all? { |key| panel[key].is_a?(String) && !panel[key].strip.empty? } &&
                 %w[entities files].all? { |key| panel[key].is_a?(Array) && !panel[key].empty? && panel[key].uniq == panel[key] && (panel[key] - layer_files).empty? }
            raise ArgumentError, 'Related tests need a title, behavior summary and distinct file/entity references in their layer'
          end
          unless panel['files'].all? { |fid| files[fid] && test_path?(files[fid]['path']) } &&
                 panel['entities'].all? { |fid| files[fid] && !test_path?(files[fid]['path']) } && (panel['files'] & grouped_tests).empty?
            raise ArgumentError, 'Related test panels must contain test files once, separate from their entities'
          end
          grouped_tests.concat(panel['files'])
        end
        if layer.key?('related_tests') && (layer_files.select { |fid| files[fid] && test_path?(files[fid]['path']) } - grouped_tests).any?
          raise ArgumentError, 'Assign every test item to a related test panel'
        end
        layer.fetch('items').each do |item|
          fid = item.fetch('file')
          raise ArgumentError, "Unknown file: #{fid}" unless files.key?(fid)
          covered << fid
          item.fetch('summaries', {}).each do |hid, summary|
            # Every change is placed; one that explains itself (a rename, a fixture, a one-line copy fix) may have no note.
            raise ArgumentError, "Invalid summary: #{hid}" unless hunks.dig(hid, 0) == fid && summary.is_a?(String)
            seen << hid
          end
          # A note's title is what the walkthrough's list shows for it: a few words that fit the list's line.
          item.fetch('titles', {}).each do |hid, title|
            raise ArgumentError, "Invalid title: #{hid}" unless item.fetch('summaries', {}).key?(hid) && title.is_a?(String) && !title.strip.empty?
            raise ArgumentError, "Title too long for the list (#{title.length} > #{TITLE_LIMIT} characters): #{title}" if title.length > TITLE_LIMIT
          end
        end
      end
    end
    unless seen.sort == hunks.keys.sort && covered.uniq.sort == files.keys.sort
      raise ArgumentError, 'Assign every file and each hunk exactly once (files may span layers)'
    end
    Array(review['findings']).each do |finding|
      raise ArgumentError, 'Finding must anchor to a collected hunk' unless hunks.key?(finding['hunk'])
    end
    validate_risk_ranking(review['risk_ranking'], files) if review.key?('risk_ranking')
    validate_stage(review['stage']) if review.key?('stage')
    validate_issue(review['issue']) if review.key?('issue')
    ids = []
    Array(review['comments']).each do |comment|
      ids << comment.fetch('id')
      raise ArgumentError, 'Comment ID must be unique and URL-safe' unless ids.uniq == ids
      validate_comment(comment, hunks)
    end
  end

  # Where the work is, beyond what the page knows (whether there is a pull request): fixes after review,
  # and the part of the workspace's plan the change is, in a few words. The page puts both in a tooltip.
  def self.validate_stage(stage)
    unless stage.is_a?(Hash) && (stage.keys - %w[after_review part]).empty? &&
           (!stage.key?('after_review') || [true, false].include?(stage['after_review'])) &&
           (!stage.key?('part') || (stage['part'].is_a?(String) && !stage['part'].strip.empty? && stage['part'].length <= 80))
      raise ArgumentError, 'stage takes after_review (true or false) and part (a few words, at most 80 characters)'
    end
  end

  # The issue the change is for, as the agent's issue tracker gave it: its key and its page in Linear.
  # The line above the title links the key there.
  def self.validate_issue(issue)
    key = issue.is_a?(Hash) && issue['key']
    unless key.is_a?(String) && key.match?(/\A[A-Za-z]{2,10}-\d{1,6}\z/) && (issue.keys - %w[key url]).empty? &&
           issue['url'].to_s.match?(%r{\Ahttps://linear\.app/[\w-]+/issue/#{Regexp.escape(key)}(?:/[\w%-]+)?\z}i)
      raise ArgumentError, 'issue takes key (ENG-123) and url, its page in Linear (https://linear.app/<workspace>/issue/ENG-123/...)'
    end
  end

  # The Overview's Risk ranking: the changed files the agent judged risky, scored against a fixed
  # rubric (the tags below), each with one sentence of evidence. Files left out are the calm ones.
  RISK_TAGS = %w[security data-volume schema money background contract shared-code user-facing].freeze

  def self.validate_risk_ranking(ranking, files)
    raise ArgumentError, 'risk_ranking must be an object with files' unless ranking.is_a?(Hash) && ranking['files'].is_a?(Array)
    unknown = ranking.keys - %w[summary files]
    raise ArgumentError, "Unknown risk_ranking field(s): #{unknown.join(', ')}" unless unknown.empty?
    text = ->(value, limit) { value.is_a?(String) && !value.strip.empty? && value.length <= limit && !value.include?("\n") }
    raise ArgumentError, 'A risk ranking summary is one short sentence' if ranking.key?('summary') && !text.call(ranking['summary'], 200)
    ranked = ranking['files']
    raise ArgumentError, 'A risk ranking lists 1 to 12 files; send --none when no file stands out' unless ranked.length.between?(1, 12)
    ranked.each do |entry|
      raise ArgumentError, 'Each ranked file is an object' unless entry.is_a?(Hash)
      unknown = entry.keys - %w[file score tags reason line title]
      raise ArgumentError, "Unknown ranked file field(s): #{unknown.join(', ')}" unless unknown.empty?
      raise ArgumentError, "Unknown file in the risk ranking: #{entry['file'].inspect}" unless files.key?(entry['file'])
      raise ArgumentError, "#{entry['file']} needs a score from 0 to 100" unless entry['score'].is_a?(Integer) && entry['score'].between?(0, 100)
      tags = entry['tags']
      unless tags.is_a?(Array) && tags.length.between?(1, 3) && tags.uniq == tags && (tags - RISK_TAGS).empty?
        raise ArgumentError, "#{entry['file']} needs 1 to 3 tags from: #{RISK_TAGS.join(', ')}"
      end
      raise ArgumentError, "#{entry['file']} needs a one-sentence reason (at most 160 characters)" unless text.call(entry['reason'], 160)
      raise ArgumentError, "#{entry['file']} title is a few words, at most 60 characters" if entry.key?('title') && !text.call(entry['title'], 60)
      raise ArgumentError, "#{entry['file']} line must be a positive line number" if entry.key?('line') && !(entry['line'].is_a?(Integer) && entry['line'].positive?)
    end
    raise ArgumentError, 'Rank each file once' unless ranked.map { |entry| entry['file'] }.uniq.length == ranked.length
  end

  def self.hunk_index(snapshot)
    snapshot.fetch('files').flat_map { |file| file.fetch('hunks').map { |hunk| [hunk['id'], [file['id'], hunk]] } }.to_h
  end

  # One review comment against the captured hunks: also used for comments posted to an open review.
  def self.validate_comment(comment, hunks)
    raise ArgumentError, 'A comment must be a JSON object' unless comment.is_a?(Hash)
    raise ArgumentError, 'Comment ID must be unique and URL-safe' unless comment['id'].is_a?(String) && comment['id'].match?(/\A[a-zA-Z0-9-]+\z/)
    raise ArgumentError, 'Invalid Conventional Comments label' unless LABELS.include?(comment['label'])
    raise ArgumentError, 'Comment must explicitly be blocking or non-blocking' unless %w[blocking non-blocking].include?(comment['decoration'])
    raise ArgumentError, 'Comment subject is required' unless comment['subject'].is_a?(String) && !comment['subject'].strip.empty?
    return if comment['outdated'].is_a?(Hash) && !comment.key?('hunk') # its lines changed in an update; it says where it was
    return if comment['general'] == true && comment['author'] # someone's comment on the pull request itself, from GitHub
    side = comment.fetch('side')
    raise ArgumentError, 'Comment side must be old or new' unless %w[old new].include?(side)
    hunk = hunks.dig(comment['hunk'], 1)
    raise ArgumentError, 'Comment must anchor to a collected hunk' unless hunk
    first, last = comment.values_at('start', 'end')
    numbers = diff_rows(hunk)['unified'].filter_map { |line| line[side] }
    unless first.is_a?(Integer) && last.is_a?(Integer) && first <= last && (first..last).all? { |line| numbers.include?(line) }
      raise ArgumentError, "Comment range is outside its #{side} hunk: #{comment['id']}"
    end
  end

  # A new comment on only closing or blank lines cannot be about them: it was placed by counting,
  # often from an earlier version of the file, and marks nonsense in the diff. Checked when a
  # comment is posted, never on comments carried into a later revision.
  def self.validate_placement(comment, hunks)
    side, first, last = comment.values_at('side', 'start', 'end')
    hunk = hunks.dig(comment['hunk'], 1)
    return unless hunk
    marked = diff_rows(hunk)['unified'].select { |line| line[side]&.between?(first, last) }.map { |line| line['text'] }
    return unless marked.all? { |text| text.strip.match?(CLOSING) }
    raise ArgumentError, "Comment #{comment['id']} marks only closing or blank lines (#{side} L#{first}#{"–#{last}" if last != first}: #{marked.map(&:strip).reject(&:empty?).first(3).join(' ')}). Read the file as it is now and put it on the lines that hold the code it is about."
  end
  CLOSING = /\A(?:<%-?\s*end\s*-?%>|<\/[\w.:-]+>|end|[)\]};,]|\s)*\z/

  def self.extract(report) = DCR::Page.payload(File.read(report))

  def self.render(snapshot:, review:, name:, replace: false, **_unused)
    snapshot = JSON.parse(File.read(snapshot)) if snapshot.is_a?(String)
    review = JSON.parse(File.read(review)) if review.is_a?(String)
    validate(snapshot, review)
    raise ArgumentError, 'Use a short lowercase kebab-case name' unless name.match?(/\A[a-z0-9]+(?:-[a-z0-9]+)*\z/)
    root = snapshot.fetch('repo')
    directory = File.join(root, '.reviews')
    raise ArgumentError, '.reviews must not be a symlink' if File.symlink?(directory)
    raise ArgumentError, '.reviews contains tracked files' unless git(root, 'ls-files', '--', '.reviews').empty?
    if git(root, 'check-ignore', '--', '.reviews/probe.html', allowed: [0, 1]).empty?
      exclude = File.expand_path(git(root, 'rev-parse', '--git-path', 'info/exclude').strip, root)
      FileUtils.mkdir_p(File.dirname(exclude))
      File.open(exclude, 'a') { |file| file.write("\n/.reviews/\n") }
    end
    raise ArgumentError, 'Unable to ignore .reviews' if git(root, 'check-ignore', '--', '.reviews/probe.html', allowed: [0, 1]).empty?
    output = File.join(directory, "#{name}.html")
    raise ArgumentError, 'Report must not be a symlink' if File.symlink?(output)
    output = File.join(directory, "#{name}-#{Time.now.utc.strftime('%Y%m%d-%H%M%S-%6N')}.html") if File.exist?(output) && !replace
    FileUtils.mkdir_p(directory)
    File.write(output, review_html(snapshot, review))
    output
  end

  def self.review_html(snapshot, review) = DCR::Page.review(payload(snapshot, review))

  # The data a review page embeds: the validated review and its snapshot with the render rows derived.
  def self.payload(snapshot, review)
    validate(snapshot, review)
    # Reviewer calibration is an instruction, not report content. Remove legacy
    # calibration sections from both the visible HTML and its embedded payload.
    review = Marshal.load(Marshal.dump(review))
    review['sections'] = Array(review['sections']).reject { |section| section['title'].to_s.match?(/\Areview standard/i) } if review.key?('sections')
    # Derived rows are render data. They do not alter the captured fingerprint.
    snapshot = Marshal.load(Marshal.dump(snapshot))
    add_sources(snapshot) unless snapshot['mode'] == 'uncommitted' || snapshot['working_tree']
    snapshot['files'].each { |file| file['hunks'].each { |hunk| hunk['rows'] = diff_rows(hunk) } }
    # The same for what the revision changed since the one before it (ReviewSeries.since).
    %w[since uncommitted].each { |key| Array(review.dig('history', key, 'files')).each { |file| file['hunks'].each { |hunk| hunk['rows'] = diff_rows(hunk) } } }
    {'snapshot' => snapshot, 'review' => review}
  end

  def self.run(argv)
    command = argv.shift
    options = {}
    parser = OptionParser.new do |p|
      p.banner = 'ruby review.rb collect|render|extract [options]'
      %w[repo mode commit base head out snapshot review name report].each { |key| p.on("--#{key} VALUE") { |v| options[key.to_sym] = v } }
      p.on('--scope FILE', 'repo mode: JSON list of the critical files to review (paths, or {path, …} objects)') { |v| options[:paths] = JSON.parse(File.read(v)).then { |data| data.is_a?(Hash) ? data.fetch('files') : data } }
      p.on('--max-bytes N', Integer) { |v| options[:max_bytes] = v }
      p.on('--brief', 'Print counts and omissions; full snapshot stays in --out') { options[:brief] = true }
      p.on('--replace', 'Replace the named report when refreshing its layout') { options[:replace] = true }
    end
    parser.parse!(argv)
    case command
    when 'collect'
      brief = options.delete(:brief)
      data = collect(**options)
      File.write(options.fetch(:out), JSON.pretty_generate(data))
      if brief
        omissions = data['files'].select { |f| f['note'].match?(/Excluded|omitted|Binary|non-regular|symlink/i) }
        puts JSON.generate({'fingerprint' => data['fingerprint'], 'file_count' => data['files'].length,
                            'hunk_count' => data['files'].sum { |f| f['hunks'].length },
                            'omitted' => omissions.map { |f| f.slice('path', 'note') }})
      else
        puts JSON.pretty_generate({'fingerprint' => data['fingerprint'], 'files' => data['files'].map { |f| f.slice('id', 'path', 'note').merge('hunks' => f['hunks'].map { |h| h['id'] }) }})
      end
    when 'render'
      puts render(**options)
    when 'extract'
      File.write(options.fetch(:out), JSON.pretty_generate(extract(options.fetch(:report))))
    else
      raise ArgumentError, parser.to_s
    end
  end
end

if $PROGRAM_NAME == __FILE__
  begin
    DynamicReviews.run(ARGV)
  rescue ArgumentError, KeyError, SystemCallError, JSON::ParserError => error
    abort error.message
  end
end
