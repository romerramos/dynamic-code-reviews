# frozen_string_literal: true

require 'base64'
require 'digest'
require 'fileutils'
require 'securerandom'
require_relative 'qa_assets'

# Screenshots the review's agent takes of the running app while it reviews: what the change looks
# like (the Overview's Seen in the app) or what a comment is about. Each names the changed files it
# shows, so an update can tell which ones still hold. Posted ones keep their image in the series
# folder until a saved revision embeds it.
module ReviewScreenshots
  FOLDER = 'screenshots'
  LIMIT = 4 * 1024 * 1024 # each
  TOTAL = 24 * 1024 * 1024
  SHOWN = 6        # on no comment, in Seen in the app
  PER_COMMENT = 3
  TYPES = {'image/png' => 'png', 'image/jpeg' => 'jpg', 'image/webp' => 'webp'}.freeze
  FIELDS = %w[id path title caption page paths comment_id step hunk side].freeze
  # A picture the guide shows while it explains: before the change or after it, under a note (`hunk`,
  # the change the note explains) or under a step's opening words (`step`, its title).
  SIDES = %w[before after].freeze
  ID = /\A[a-zA-Z0-9-]{1,60}\z/
  # A laptop viewport at 2x is 2880 wide and a tablet's 2048. A wide image narrower than this is the
  # copy a screenshot tool shrinks for the model to see (Claude's is at most 1456 wide), not a capture.
  SHARP = 2000
  module_function

  # The agent's items as records, their images saved in the series folder. comments: the review's,
  # with the posted ones. existing: the screenshots it has so far; one posted again under its id
  # replaces the earlier one. base: what a relative image path resolves against.
  def store(items, snapshot:, comments:, existing:, directory:, base:, steps: nil)
    raise ArgumentError, 'Give one screenshot object or an array of them' if items.empty? || !items.all?(Hash)
    changed = snapshot.fetch('files').to_h { |file| [file['id'], file['path']] }
    ranges = snapshot.fetch('files').flat_map { |file| file.fetch('hunks').map { |hunk| [hunk['id'], file['path']] } }.to_h
    records = items.map do |item|
      unknown = item.keys - FIELDS
      raise ArgumentError, "Unknown screenshot field(s): #{unknown.join(', ')}" unless unknown.empty?
      record = {'id' => item['id'] || "shot-#{SecureRandom.hex(3)}", 'title' => ReviewQA.short_title(text(item['title'], 'A screenshot title', 500), 'caption')}
      raise ArgumentError, 'A screenshot id is short and URL-safe' unless record['id'].is_a?(String) && record['id'].match?(ID)
      record['caption'] = text(item['caption'], 'A caption', 300) if item.key?('caption')
      record['page'] = text(item['page'], 'The app page', 500) if item.key?('page')
      if picture?(item)
        raise ArgumentError, "Screenshot #{record['id']} is a picture of a note or a step, or evidence on a comment, not both" if item.key?('comment_id')
        record.merge!(picture_place(item, "Screenshot #{record['id']}", steps: steps, hunks: ranges.keys))
      end
      paths = item['paths']
      if item.key?('comment_id')
        comment = comments.find { |entry| entry['id'] == item['comment_id'] }
        raise ArgumentError, "No comment #{item['comment_id']} in this review; post the comment first" unless comment
        record['comment_id'] = comment['id']
        paths ||= [ranges[comment['hunk']]].compact
      end
      paths ||= [ranges[record['hunk']]].compact if record['hunk'] # a note's picture shows its change's file
      unless paths.is_a?(Array) && paths.any? && (paths - changed.values).empty?
        raise ArgumentError, "Screenshot #{record['id']} needs paths: the changed files it shows, as the review lists them"
      end
      record['paths'] = paths.uniq
      bytes = image(File.expand_path(item['path'].to_s, base))
      name = "#{record['id']}-#{Digest::SHA256.hexdigest(bytes)[0, 12]}.#{TYPES.fetch(ReviewQA.media_type(bytes))}"
      [record.merge('file' => name), bytes]
    end
    ids = records.map { |record, _| record['id'] }
    raise ArgumentError, 'A screenshot id is used twice' unless ids.uniq.length == ids.length
    all = existing.reject { |shot| ids.include?(shot['id']) } + records.map(&:first)
    raise ArgumentError, "Seen in the app takes at most #{SHOWN} screenshots that are on no comment: choose the screens that say most, or post one again under its id to replace it" if all.count { |shot| !shot['comment_id'] && !picture?(shot) } > SHOWN
    twice = all.select { |shot| picture?(shot) }.group_by { |shot| [shot['hunk'] || shot['step'], shot['side']] }.find { |_, own| own.length > 1 }
    raise ArgumentError, "#{twice[0][0]} has two #{twice[0][1]} pictures: post one again under the other's id to replace it" if twice
    raise ArgumentError, "A comment takes at most #{PER_COMMENT} screenshots" if all.select { |shot| shot['comment_id'] }.group_by { |shot| shot['comment_id'] }.values.any? { |own| own.length > PER_COMMENT }
    folder = File.join(directory, FOLDER)
    FileUtils.mkdir_p(folder, mode: 0o700)
    records.each { |record, bytes| File.write(File.join(folder, record['file']), bytes, mode: 'wb', perm: 0o600) }
    # The image a screenshot posted again replaces is of no use to anyone.
    records.each { |record, _| (Dir[File.join(folder, "#{record['id']}-#{'[0-9a-f]' * 12}.*")] - [File.join(folder, record['file'])]).each { |old| File.unlink(old) } }
    records.map(&:first)
  end

  def image(path)
    raise ArgumentError, "No screenshot at #{path}" unless File.file?(path) && !File.symlink?(path)
    raise ArgumentError, 'A screenshot is limited to 4 MiB; capture the part that matters, or save it as JPEG' if File.size(path) > LIMIT
    bytes = File.binread(path)
    raise ArgumentError, 'A screenshot is a PNG, JPEG or WebP image' unless TYPES.key?(ReviewQA.media_type(bytes))
    width, height = size(bytes)
    if width && width > height && width < SHARP
      raise ArgumentError, "#{File.basename(path)} is #{width}x#{height}: the shrunken copy a screenshot tool shows you, which reads blurry as evidence. " \
                           'Claude in Chrome and computer use only give this copy. Capture with Chrome DevTools MCP (emulate 1440x900x2, then take_screenshot with a file path) or Playwright, and post that file.'
    end
    bytes
  end

  # [width, height] in pixels from a PNG, JPEG or WebP header; nil when it cannot tell.
  def size(bytes)
    if bytes.start_with?("\x89PNG".b)
      bytes.byteslice(16, 8)&.unpack('N2')
    elsif bytes.start_with?("\xFF\xD8".b)
      at = 2
      while at + 9 <= bytes.bytesize && bytes.getbyte(at) == 0xFF
        marker = bytes.getbyte(at + 1)
        # Start of frame: any of C0-CF except C4 (Huffman tables), C8 (reserved) and CC (arithmetic coding).
        return bytes.byteslice(at + 5, 4).unpack('n2').reverse if (0xC0..0xCF).cover?(marker) && ![0xC4, 0xC8, 0xCC].include?(marker)
        at += 2 + bytes.byteslice(at + 2, 2).unpack1('n')
      end
    elsif bytes.byteslice(0, 4) == 'RIFF' && bytes.byteslice(8, 4) == 'WEBP' && bytes.bytesize >= 30
      case bytes.byteslice(12, 4)
      when 'VP8 ' then bytes.byteslice(26, 4).unpack('v2').map { |value| value & 0x3FFF }
      when 'VP8L' then bits = bytes.byteslice(21, 4).unpack1('V'); [(bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1]
      when 'VP8X' then [bytes.byteslice(24, 3), bytes.byteslice(27, 3)].map { |three| (three + "\0").unpack1('V') + 1 }
      end
    end
  end

  def picture?(item) = item.key?('step') || item.key?('hunk') || item.key?('side')

  # A picture names one place (a note's change, by its hunk id, or a step, by its title) and its
  # side. steps and hunks: what the review has, when known.
  def picture_place(item, label, steps: nil, hunks: nil)
    raise ArgumentError, "#{label} names its side: before or after" unless SIDES.include?(item['side'])
    raise ArgumentError, "#{label} is under one note (hunk) or one step, not both" if item.key?('step') && item.key?('hunk')
    if item.key?('hunk')
      raise ArgumentError, "#{label}: no change #{item['hunk'].inspect} in this review" unless item['hunk'].is_a?(String) && (hunks.nil? || hunks.include?(item['hunk']))
      {'hunk' => item['hunk'], 'side' => item['side']}
    else
      raise ArgumentError, "#{label} names the note's change (hunk) or the step it belongs to" unless item['step'].is_a?(String) && !item['step'].strip.empty?
      raise ArgumentError, "#{label}: no step is titled \"#{item['step']}\" in this review" if steps && !steps.include?(item['step'])
      {'step' => item['step'], 'side' => item['side']}
    end
  end

  def text(value, label, limit)
    raise ArgumentError, "#{label} is text of at most #{limit} characters" unless value.is_a?(String) && !value.strip.empty? && value.length <= limit
    value.strip
  end

  # A posted screenshot's image as a data URI, or nil when its file is gone.
  def data_uri(directory, record)
    path = File.join(directory, FOLDER, File.basename(record['file'].to_s))
    return unless File.file?(path) && !File.symlink?(path)
    bytes = File.binread(path)
    "data:#{ReviewQA.media_type(bytes)};base64,#{Base64.strict_encode64(bytes)}"
  end

  # Posted records as a saved review holds them: the image inside, no file.
  def embedded(directory, records)
    records.filter_map { |record| data_uri(directory, record)&.then { |uri| record.except('file', 'posted_at').merge('data_uri' => uri) } }
  end

  def step_titles(review) = Array(review['groups']).flat_map { |group| Array(group['layers']).map { |layer| layer['title'] } }

  def validate(shots, snapshot, review)
    return if shots.nil?
    raise ArgumentError, 'Screenshots must be an array' unless shots.is_a?(Array) && shots.all?(Hash)
    paths = snapshot.fetch('files').map { |file| file['path'] }
    total = 0
    shots.each do |shot|
      raise ArgumentError, 'A screenshot needs a short URL-safe id' unless shot['id'].is_a?(String) && shot['id'].match?(ID)
      raise ArgumentError, 'A screenshot needs a title' if shot['title'].to_s.strip.empty?
      raise ArgumentError, 'A screenshot names the changed files it shows' unless shot['paths'].is_a?(Array) && shot['paths'].any? && (shot['paths'] - paths).empty?
      picture_place(shot, "Screenshot #{shot['id']}", steps: step_titles(review), hunks: snapshot.fetch('files').flat_map { |file| file.fetch('hunks').map { |hunk| hunk['id'] } }) if picture?(shot)
      if shot['comment_id'] && !Array(review['comments']).any? { |comment| comment['id'] == shot['comment_id'] }
        raise ArgumentError, 'A screenshot refers to an unknown review comment'
      end
      match = shot['data_uri'].to_s.match(%r{\Adata:(image/png|image/jpeg|image/webp);base64,([A-Za-z0-9+/=]+)\z})
      raise ArgumentError, 'Post screenshots with `dcr screenshot`; paths and URLs are not embedded' unless match
      bytes = Base64.strict_decode64(match[2])
      raise ArgumentError, 'A screenshot type does not match its bytes' unless ReviewQA.media_type(bytes) == match[1]
      total += bytes.bytesize
      raise ArgumentError, 'Screenshots exceed 24 MiB' if total > TOTAL
    end
    raise ArgumentError, 'A screenshot id is used twice' unless shots.map { |shot| shot['id'] }.uniq.length == shots.length
  end
end
