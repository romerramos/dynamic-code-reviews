# frozen_string_literal: true

require 'digest'
require 'fileutils'
require 'json'
require 'open3'
require_relative 'lenses'

module DCR
  # The reviewer's display preferences, shared by every review they serve. Stored once per
  # user, unlike review progress, which belongs to one review.
  class Settings
    KEY = 'dynamic-review:settings' # where the report page keeps them in the browser
    ALLOWED = {
      'colorMode' => %w[system light dark],
      'defaults' => %w[terminal-dark], # the defaults this look was saved under; one saved under older ones starts from the new
      'theme' => Dir[File.expand_path('../../assets/themes/*.css', __dir__)].map { |path| File.basename(path, '.css') } - ['base'],
      'syntaxTheme' => %w[classic catppuccin rosepine github one solarized dracula],
      'ignoreWhitespace' => [true, false]
    }.freeze

    def self.default_directory = ENV['DCR_CONFIG_DIR'] || File.join(Dir.home, '.config', 'dcr')

    # One name per repository, the same in all its worktrees, for what is kept outside them
    # (QA notes, the reviewer's progress): the main checkout's folder name and a short hash of its path.
    def self.repo_key(repo)
      common, status = Open3.capture2('git', '-C', repo.to_s, 'rev-parse', '--path-format=absolute', '--git-common-dir', err: File::NULL)
      root = status.success? && !common.strip.empty? ? File.dirname(common.strip) : File.expand_path(repo.to_s)
      "#{File.basename(root)}-#{Digest::SHA256.hexdigest(root)[0, 8]}"
    end

    def initialize(directory = self.class.default_directory)
      @path = File.join(File.expand_path(directory), 'settings.json')
    end

    attr_reader :path

    # Only known keys with known values; anything else in the file or request is dropped.
    def read = clean(saved)

    def write(input)
      raise ArgumentError, 'Settings must be an object' unless input.is_a?(Hash)
      store(read.merge(clean(input)))
    end

    # The agents that check this reviewer's reviews, in order: [{agent, model, effort}], where a nil
    # model or effort is the CLI's own setting. Empty means none. Set from the review page, kept
    # here so every review on this computer uses them; the page's display settings never carry them.
    def adversary_preferences
      data = saved
      list = adversary_list(data['adversaries'])
      {'adversaries' => list, 'enabled' => data.fetch('adversariesEnabled', list.any?),
       'mains' => data.fetch('adversaryMains', {}), 'removed' => adversary_list(data['removedAdversaries'])}
    end

    def adversaries
      preferences = adversary_preferences
      preferences['enabled'] ? preferences['adversaries'] : []
    end

    # Saving them, even as none, is the reviewer's decision: the page stops introducing them.
    def save_adversaries(list, enabled: true, mains: {})
      list = adversary_list(list, strict: true)
      raise ArgumentError, 'Expected true or false' unless [true, false].include?(enabled)
      raise ArgumentError, 'Invalid main adversary' unless mains.is_a?(Hash) && mains.all? { |author, main| [author, main].all? { |slug| slug.is_a?(String) && slug.match?(AGENT) } }
      before = adversary_preferences
      active = list.map { |entry| entry['agent'] }
      removed = (before['adversaries'] + before['removed']).reject { |entry| active.include?(entry['agent']) }
      store(read, reviewers: {'adversaries' => list, 'adversariesDecided' => true, 'adversariesEnabled' => enabled,
                             'adversaryMains' => mains, 'removedAdversaries' => removed})
      adversaries
    end

    # Whether the reviewer has chosen their adversaries, or chosen to have none.
    def adversaries_decided? = saved['adversariesDecided'] == true || !adversaries.empty?

    # Whether this repository's diffs may be sent to JevMyPR for a verdict: true, false, or nil
    # until the reviewer has chosen (the server treats that as on). Per repository (all its
    # worktrees), because it sends code to an outside service: turning it off for one project leaves the others as they are.
    def jevmypr(repo) = [true, false].include?(choice = jevmypr_choices[self.class.repo_key(repo)]) ? choice : nil

    def save_jevmypr(repo, on)
      raise ArgumentError, 'Expected true or false' unless [true, false].include?(on)
      store(read, jevmypr: jevmypr_choices.merge(self.class.repo_key(repo) => on))
      on
    end

    # How the reviewer writes on GitHub, in their own words, for the agent that drafts their
    # comments (GitHubDraft); nil until they changed the default.
    VOICE_LIMIT = 4000

    def github_voice = saved['githubVoice'].is_a?(String) && !saved['githubVoice'].strip.empty? ? saved['githubVoice'] : nil

    # The emojis the reviewer uses there, as they typed them; '' means none, nil that they never said.
    def github_emojis = saved['githubEmojis'].is_a?(String) ? saved['githubEmojis'] : nil

    # A blank voice goes back to the default. emojis: nil leaves them as they are.
    def save_github_voice(text, emojis = nil)
      text = text.to_s.strip
      raise ArgumentError, "Keep it under #{VOICE_LIMIT} characters" if text.length > VOICE_LIMIT
      raise ArgumentError, 'List a few emojis, or none' if emojis && !(emojis.is_a?(String) && emojis.length <= 120)
      store(read, voice: text.empty? ? nil : text, emojis: emojis ? emojis.strip : github_emojis)
      github_voice
    end

    # The review lens the agent reads before it reviews (Lenses); nil until the reviewer chose
    # one, and a lens that no longer exists counts as none.
    def review_lens = Lenses.ids.include?(saved['reviewLens']) ? saved['reviewLens'] : nil

    def save_review_lens(id)
      raise ArgumentError, "Unknown review lens #{id.inspect[0, 40]}. Known: #{Lenses.ids.join(', ')}" unless Lenses.ids.include?(id)
      store(read, lens: id)
      id
    end

    # How hard a lens that hands the judging to the harness's review skill runs it (Lenses::LEVELS).
    def review_effort = Lenses::LEVELS.include?(saved['reviewEffort']) ? saved['reviewEffort'] : Lenses::LEVEL

    def save_review_effort(level)
      raise ArgumentError, "Unknown review level #{level.inspect[0, 40]}. Known: #{Lenses::LEVELS.join(', ')}" unless Lenses::LEVELS.include?(level)
      store(read, effort: level)
      level
    end

    AGENT = /\A[a-z0-9][a-z0-9-]{0,29}\z/
    MODEL = %r{\A[\w.:/@#+-]{1,120}\z}
    EFFORT = /\A[a-z]{2,12}\z/

    def adversary_list(list, strict: false)
      raise ArgumentError, 'Adversaries must be a list' if strict && !list.is_a?(Array)
      return [] unless list.is_a?(Array)
      list.each_with_object([]) do |entry, out|
        agent = entry['agent'].to_s if entry.is_a?(Hash)
        model, effort = entry.values_at('model', 'effort').map { |value| value.to_s.strip.empty? ? nil : value.to_s.strip } if agent
        valid = agent&.match?(AGENT) && (model.nil? || model.match?(MODEL)) && (effort.nil? || effort.match?(EFFORT)) && out.none? { |seen| seen['agent'] == agent }
        raise ArgumentError, 'Invalid adversary' if strict && !valid
        out << {'agent' => agent, 'model' => model, 'effort' => effort} if valid
      end.first(20)
    end

    private

    def saved
      return {} unless File.file?(@path)
      value = JSON.parse(File.read(@path))
      value.is_a?(Hash) ? value : {}
    rescue JSON::ParserError
      {}
    end

    # The page writes display settings and adversaries separately; each write keeps the other.
    REVIEWER_KEYS = %w[adversaries adversariesDecided adversariesEnabled adversaryMains removedAdversaries].freeze

    def store(display, reviewers: saved.slice(*REVIEWER_KEYS), jevmypr: jevmypr_choices, voice: github_voice, emojis: github_emojis, lens: review_lens, effort: saved['reviewEffort'])
      merged = display.merge(reviewers)
      merged = merged.merge('jevmypr' => jevmypr) unless jevmypr.empty?
      merged = merged.merge('githubVoice' => voice) if voice
      merged = merged.merge('githubEmojis' => emojis) if emojis
      merged = merged.merge('reviewLens' => lens) if lens
      merged = merged.merge('reviewEffort' => effort) if Lenses::LEVELS.include?(effort)
      FileUtils.mkdir_p(File.dirname(@path), mode: 0o700)
      temporary = "#{@path}.#{Process.pid}.tmp"
      File.write(temporary, JSON.generate(merged), perm: 0o600)
      File.rename(temporary, @path)
      display
    ensure
      File.unlink(temporary) if temporary && File.file?(temporary)
    end

    def jevmypr_choices = saved['jevmypr'].is_a?(Hash) ? saved['jevmypr'] : {}

    def clean(input)
      return {} unless input.is_a?(Hash)
      input.select { |key, value| ALLOWED[key]&.include?(value) }
    end
  end
end
