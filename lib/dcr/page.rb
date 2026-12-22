# frozen_string_literal: true

require 'digest'
require 'erb'
require 'json'
require_relative 'stylesheet'
require_relative 'symbols'

module DCR
  # Every HTML page a review is read in comes from here, rendered from a template in assets/.
  # A review page opens in one of three places, and that alone decides what it carries beyond the
  # review itself:
  #   offline (the saved file): the review, its styles and scripts, and the strict offline policy.
  #   served (dcr serve): seeded with the reviewer's saved progress, plus the live panel and the app view.
  #   export: one read-only file with the conversation and progress baked in.
  module Page
    module_function

    ASSETS = File.expand_path('../../assets', __dir__)
    LIVE = File.expand_path('../../live', __dir__)
    # The page's components, one file each (see assets/components/ui.js). ui.js and variants.js run
    # first, right after the styles, so a theme's variants are on <html> before anything is drawn.
    COMPONENTS = File.join(ASSETS, 'components')
    FIRST = %w[ui.js variants.js].freeze
    LANGUAGES = %w[
      core markup clike javascript css scss ruby sql json yaml bash typescript jsx tsx c cpp csharp java kotlin go
      rust python toml swift markup-templating php markdown docker elixir graphql lua makefile ini
    ].freeze
    # Images come only from the page itself, and from GitHub for those in a pull request's description
    # (they show when the reader's browser may load them; otherwise the page links to them).
    GITHUB_IMAGES = 'https://github.com https://*.githubusercontent.com'
    OFFLINE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: #{GITHUB_IMAGES}; font-src data:; media-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"
    # The served review keeps its own inline scripts and embedded media, and may also load
    # the QA panel and talk to the server. The saved HTML file keeps its stricter offline policy.
    SERVED_CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob: #{GITHUB_IMAGES}; font-src data:; media-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

    # What a served page needs from the server: its token, the browser progress to seed (the server's
    # copy wins over a stale browser one, but not over a save the browser could not send), the running app it may frame, if any, and otherwise why the
    # review needs none (dcr serve --without-app), the workspace name its checkout has, if any, and
    # whether browse can record QA (Browse.check), with an app.
    Served = Struct.new(:token, :progress, :app, :no_app, :workspace, :browse, keyword_init: true) do
      def csp = Page.served_csp(app && app[:origin])
    end

    # The running app is the only page a served review may frame.
    def served_csp(frame_origin = nil) = frame_origin ? SERVED_CSP.sub("connect-src 'self';", "connect-src 'self'; frame-src #{frame_origin};") : SERVED_CSP

    # payload: {'snapshot' => ..., 'review' => ...} with its render data already derived.
    # export: {'key', 'progress', 'threads', 'previews'} for a read-only copy.
    def review(payload, served: nil, export: nil)
      raise ArgumentError, 'A page is either served or exported' if served && export
      ReviewView.new(Symbols.add(payload), served: served, export: export).render
    end

    def history(history) = HistoryView.new(history).render

    # Identifies the report UI a page was rendered with, so an older saved page can be refreshed
    # before it is served. Covers the files that make up the page, not the vendored libraries.
    def ui_version
      files = %w[report.html.erb report.css embed.css report.js review-tools.js icon.svg].map { |name| File.join(ASSETS, name) } + theme_files + component_files
      Digest::SHA256.hexdigest(files.map { |path| File.read(path) }.join("\0"))[0, 16]
    end

    # A theme is a pair of daisyUI themes, NAME-light and NAME-dark, in assets/themes/NAME.css.
    # base.css comes first: the tokens every theme may set, each derived from daisyUI's variables.
    # The theme whose opening comment says `@default` comes first: it is what a reviewer who has
    # never chosen one sees.
    def themes
      names = Dir[File.join(ASSETS, 'themes', '*.css')].map { |path| File.basename(path, '.css') }.sort - ['base']
      names.sort_by { |name| File.read(File.join(ASSETS, 'themes', "#{name}.css"))[%r{\A/\*.*?\*/}m].to_s.include?('@default') ? 0 : 1 }
    end
    # What a theme asks for when it is picked, written in its opening comment: `@syntax NAME`, the
    # syntax theme that suits it (`@syntax-light NAME` or `@syntax-dark NAME` where one mode has its
    # own), and `@mode light` or `@mode dark`, the mode it looks best in.
    def theme_hint(name, key) = File.read(File.join(ASSETS, 'themes', "#{name}.css"))[%r{\A/\*.*?@#{key} ([a-z]+).*?\*/}m, 1]
    def theme_syntax(name, mode = nil) = (mode && theme_hint(name, "syntax-#{mode}")) || theme_hint(name, 'syntax')
    def theme_mode(name) = theme_hint(name, 'mode')&.then { |mode| mode if %w[light dark].include?(mode) }
    def component_files = Dir[File.join(COMPONENTS, '*.{js,css}')].sort
    # The components' markup, in an order that has each one defined before another uses it.
    def component_scripts = (FIRST + %w[agent-mark.js avatar.js] + Dir[File.join(COMPONENTS, '*.js')].map { |path| File.basename(path) }.sort).uniq.map { |name| File.read(File.join(COMPONENTS, name)) }
    def component_head = FIRST.map { |name| File.read(File.join(COMPONENTS, name)) }.join("\n")
    def component_styles = Dir[File.join(COMPONENTS, '*.css')].sort.map { |path| File.read(path) }.join("\n")
    # The page's own styles in cascade layers: the app's rules (report.css, and live.css on a served
    # page, in the same layer), then the components', which own their parts; a context reaches a
    # component only through its tokens. A theme is in no layer, so its tokens and rules win over
    # both without !important.
    LAYERS = '@layer vendor, app, components;'
    def app_styles = "@layer app{\n#{File.read(File.join(ASSETS, 'report.css'))}\n}\n@layer components{\n#{component_styles}\n}"
    # A mode over every theme (?embed, an agent app's side panel), after the themes and in no layer.
    def mode_styles = File.read(File.join(ASSETS, 'embed.css'))
    def theme_files = (['base'] + themes).map { |name| File.join(ASSETS, 'themes', "#{name}.css") }
    # A theme's own fonts are embedded, so the saved page still needs nothing from the network.
    def theme_styles
      theme_files.map { |path| File.read(path) }.join("\n").gsub(%r{url\(vendor/fonts/([\w/.-]+\.woff2)\)}) do
        "url(data:font/woff2;base64,#{[File.binread(File.join(ASSETS, 'vendor/fonts', Regexp.last_match(1)))].pack('m0')})"
      end
    end

    # daisyUI as a page carries it: only the rules for classes the app's own files name. See Stylesheet.
    def daisyui
      @daisyui ||= begin
        root = File.expand_path('..', ASSETS)
        own = Dir[File.join(root, '{assets,assets/themes,assets/components,live,recorder}', '*.{js,css,erb,html}'), File.join(root, 'lib/dcr/*.rb')]
        Stylesheet.prune(File.read(File.join(ASSETS, 'vendor/daisyui.css')), Stylesheet.words(own))
      end
    end

    # The review data embedded in a rendered page, as `render` received it.
    def payload(html)
      json = html[/<script\b(?=[^>]*\bid=["']data["'])[^>]*>(.*?)<\/script>/m, 1]
      raise ArgumentError, 'Report has no embedded review data' unless json
      data = JSON.parse(json)
      comparison = data.dig('review', 'comparison')
      data['review']['comparison'] = pr_names(comparison) if comparison.is_a?(Hash)
      data
    end

    # GitHub names a pull request's fields number, url and title, as `dcr pr` prints them; a review
    # names them pr_number, pr_url and pr_title. Either is read, so every reader finds the pull request.
    PR_FIELDS = {'number' => 'pr_number', 'url' => 'pr_url', 'title' => 'pr_title'}.freeze
    def pr_names(comparison)
      comparison.to_h { |key, value| [PR_FIELDS.key?(key) && !comparison.key?(PR_FIELDS[key]) ? PR_FIELDS[key] : key, value] }
    end

    # Helpers the templates share. A template renders against its view's binding.
    class View
      def render = ERB.new(File.read(File.join(ASSETS, self.class::TEMPLATE)), trim_mode: '-').result(binding)

      private

      def asset(name) = File.read(File.join(ASSETS, name))
      def h(value) = ERB::Util.html_escape(value.to_s)
      def themes = Page.themes
      def theme_syntax(name, mode = nil) = Page.theme_syntax(name, mode)
      def theme_mode(name) = Page.theme_mode(name)
      def theme_modes = themes.to_h { |name| [name, theme_mode(name)] }.compact
      def theme_syntaxes = themes.product(%w[light dark]).to_h { |name, mode| ["#{name}-#{mode}", theme_syntax(name, mode)] }.compact
      def icon = @icon ||= asset('icon.svg')
      def favicon = "data:image/svg+xml;base64,#{[icon].pack('m0')}"
      # Text placed inside an inline <script> must not close it early.
      def component_head = inline_script(Page.component_head)
      def inline_script(text) = text.gsub(%r{</script}i, '<\\/script')
      def script_json(value) = JSON.generate(value, script_safe: true)
    end

    class ReviewView < View
      TEMPLATE = 'report.html.erb'

      def initialize(payload, served:, export:)
        @payload = payload
        @served = served
        @export = export
      end

      private

      attr_reader :served, :export

      def csp = served ? served.csp : OFFLINE_CSP
      def ui_version = Page.ui_version
      def data = JSON.generate(@payload).gsub('<', '\\u003c').gsub('>', '\\u003e').gsub('&', '\\u0026')
      def live(name) = File.read(File.join(LIVE, name))

      def styles
        licenses = %w[DAISYUI-LICENSE PRISM-LICENSE lucide/LICENSE glightbox/LICENSE].map { |name| asset(File.join('vendor', name)) }.join("\n")
        "/* Third-party licenses\n#{licenses}\n*/\n#{Page.daisyui}\n#{LAYERS}\n@layer vendor{\n#{asset('vendor/glightbox/glightbox.min.css')}\n}\n#{Page.theme_styles}\n#{Page.app_styles}\n#{Page.mode_styles}"
      end

      def scripts
        prism = LANGUAGES.map { |lang| asset("vendor/prism-#{lang}.min.js") }.join("\n")
        icons = Dir[File.join(ASSETS, 'vendor/lucide/*.svg')].sort.to_h { |path| [File.basename(path, '.svg'), File.read(path)] }
        # Agent marks, without their tooltip title or their own size and style: the avatar sizes them.
        brands = Dir[File.join(ASSETS, 'vendor/brands/*.svg')].sort.to_h do |path|
          mark = File.read(path).sub(/<title>.*?<\/title>/m, '').sub(/<svg[^>]*>/) { |tag| tag.gsub(/ (?:width|height|style|role)="[^"]*"/, '').sub('<svg', '<svg aria-hidden="true" focusable="false"') }
          [File.basename(path, '.svg'), mark]
        end
        inline_script("window.Prism = {manual: true};\nwindow.ReviewIcons = #{JSON.generate(icons)};\nwindow.ReviewBrands = #{JSON.generate(brands)};\n#{prism}\n#{asset('vendor/glightbox/glightbox.min.js')}\n#{Page.component_scripts.join("\n")}\n#{asset('review-tools.js')}\n#{asset('report.js')}")
      end
    end

    class HistoryView < View
      TEMPLATE = 'history.html.erb'

      def initialize(history)
        @history = history
      end

      private

      def styles = "#{Page.daisyui}\n#{LAYERS}\n#{Page.theme_styles}\n#{Page.app_styles}\n#{Page.mode_styles}"
      def name = @history['name']
      def revisions = @history['revisions']
      def latest?(entry) = entry == revisions.last
      def target(entry) = latest?(entry) ? 'current.html' : format('revision-%03d.html', entry['number'])
      def snapshot(entry) = format('revisions/%03d.html', entry['number'])
    end
  end
end
