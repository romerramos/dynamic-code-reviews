#!/usr/bin/env ruby
# frozen_string_literal: true

# `dcr serve`: serve a review with the QA recorder panel and live conversation threads, on loopback
# (and the tailnet with --share). Ruby stdlib only; the server lives in lib/dcr/server.rb.
require 'optparse'
require 'tmpdir'
require_relative '../lib/dcr/server'

$stdout.sync = true
options = {port: 0}
OptionParser.new do |parser|
  parser.banner = 'Usage: dcr serve (--repo <root> --name <series> | --report <review.html>) [--out <capture-directory>] [--port 0] [--app URL [--app-ca PATH] | --without-app REASON]'
  parser.on('--out PATH', 'Where recordings are saved; a temporary directory when omitted') { |value| options[:directory] = value }
  parser.on('--report PATH') { |value| options[:report] = value }
  parser.on('--repo PATH', 'With --name: serve that series\' current review') { |value| options[:repo] = value }
  parser.on('--name SLUG') { |value| options[:name] = value }
  parser.on('--port NUMBER', Integer) { |value| options[:port] = value }
  parser.on('--app URL', 'The running app to show inside the review, like http://localhost:3000 or https://app.myproject.test; with --name, the app its workspace marker names when omitted') { |value| options[:app] = value }
  parser.on('--app-ca PATH', 'A local CA certificate the app\'s HTTPS uses (mkcert\'s root is found automatically)') { |value| options[:app_ca] = value }
  parser.on('--without-app REASON', 'Why this change needs no running app (no UI in it), in a few words; the Overview says so') { |value| options[:no_app] = value.strip }
  parser.on('--share', 'Also serve it on your tailnet with Tailscale Serve, for your own login; stays local when Tailscale cannot') { options[:share] = true }
  parser.on('--share-with LOGIN', 'Another tailnet login allowed to open the shared review (repeatable)') { |value| (options[:share_with] ||= []) << value }
end.parse!
abort 'Use either --app or --without-app' if options[:app] && options[:no_app]
abort '--without-app is a short reason, like \'no UI in this change\'' if options.key?(:no_app) && !options[:no_app].length.between?(1, 200)
if (name = options.delete(:name))
  abort 'Use a short lowercase series slug' unless name.match?(/\A[a-z0-9]+(?:-[a-z0-9]+)*\z/)
  repo = options.fetch(:repo, Dir.pwd)
  options[:report] ||= File.join(File.expand_path(repo), '.reviews', name, 'current.html')
  # The served page is always rendered with today's UI; the saved file is what opens offline, so
  # a page saved by an older version has its display files rebuilt first.
  require_relative 'series'
  abort 'No saved review for that series' unless File.file?(options[:report])
  unless File.read(options[:report])[/<meta name="dcr-ui" content="([0-9a-f]+)">/, 1] == DCR::Page.ui_version
    ReviewSeries.refresh(repo: repo, name: name)
    warn 'Refreshed the saved report with the current review UI. Saved revisions are unchanged.'
  end
  require_relative '../lib/dcr/workspace'
  marker = DCR::Workspace.find(File.expand_path(repo))
  puts "Workspace: #{marker['name']}" if marker&.key?('name')
  unless options[:app] || options[:no_app]
    options[:app] = marker&.dig('app')
    puts "No --app given: using #{options[:app]}, from #{marker['path']}." if options[:app]
  end
end
options.delete(:repo)
options[:directory] ||= Dir.mktmpdir('dcr-capture-')
server = DCR::Server.new(**options)
if options[:report] && File.basename(options[:report]) == 'current.html'
  require_relative '../lib/dcr/activity'
  DCR::Activity.record(File.dirname(options[:report]), 'serve', 'ok', options[:app] ? 'with the app' : options[:no_app] ? "no app needed: #{options[:no_app]}" : 'without an app')
end
puts options[:report] ? "Review with QA panel: #{server.url}/#overview" : "QA recorder: #{server.url}"
puts "App inside the review: #{server.url}/?app#overview (proxying #{options[:app]} through #{server.app_url})" if server.app_url
puts 'Open the review in a tab your browser tool controls (T3 Code: `preview_open`; browse: `browse navigate <url>`; Claude in Chrome: its tab group). Start QA review records the app in a tab of your own.' if server.app_url
puts 'No --app: the review shows the older recorder card and has no Start QA review. Find the running app and serve again with --app <url>, or, when the change has no UI, with --without-app \'<why>\' so the review says so.' if options[:report] && !server.app_url && !options[:no_app]
puts "No app needed, as the Overview says: #{options[:no_app]}" if options[:no_app]
puts "On your tailnet: #{server.shared_origin}/#overview (only for your Tailscale login#{options[:share_with] ? ' and the ones you shared it with' : ''})" if server.shared_origin
puts server.share_note if server.share_note
puts "Local capture files: #{File.expand_path(options[:directory])}"
puts "Control: dcr record --out #{File.expand_path(options[:directory])} <wait-request|wait-ready|start|still|stop|end|status|reload> [--name NAME]"
begin
  server.run
rescue Interrupt
  nil
ensure
  server.close
end
