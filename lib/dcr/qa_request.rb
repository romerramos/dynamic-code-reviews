# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'securerandom'
require 'shellwords'
require_relative 'settings'

module DCR
  # Start QA review: the reviewer asks the agent to record evidence for the review. The agent opens
  # the app in a browser tab of its own and records it there with its browser tool, so the reviewer
  # shares nothing and approves nothing. The server writes the request, because only it knows the
  # recorder folder (where the clips are attached from), the app and the comments, and it fixes the
  # rules the agent follows.
  module QARequest
    module_function

    DCR_BIN = File.expand_path('../../bin/dcr', __dir__)
    # Drawn into the app's page while browse records: browse's recording shows no pointer.
    POINTER = File.expand_path('../../live/qa-pointer.js', __dir__)

    # Queues the request in the series state and returns {'id' => <its thread id>}.
    # origin: the review's own address; app: the AppProxy, or nil; route: the app page it shows.
    def call(series_dir:, state:, key:, route:, origin:, app:, capture_dir:)
      require_relative '../../scripts/series'
      manifest = JSON.parse(File.read(File.join(series_dir, 'manifest.json')))
      payload = ReviewSeries.latest(series_dir, ReviewSeries.manifest(series_dir))
      review = payload['review']
      posted = ReviewSeries.with_posted(series_dir, ReviewSeries.manifest(series_dir), review)
      shots = ReviewSeries.with_screenshots(series_dir, ReviewSeries.manifest(series_dir), review).map do |shot|
        "- #{shot['id']}: #{shot['title']}#{" on #{shot['page']}" if shot['page']} (#{shot['comment_id'] ? "on comment #{shot['comment_id']}" : 'Seen in the app'})"
      end
      flags = "--repo #{Shellwords.escape(manifest.fetch('repo'))} --name #{Shellwords.escape(manifest.fetch('name'))}"
      dcr = Shellwords.escape(DCR_BIN)
      out = Shellwords.escape(capture_dir)
      paths = Array(payload.dig('snapshot', 'files')).flat_map { |file| Array(file['hunks']).map { |hunk| [hunk['id'], file['path']] } }.to_h
      comments = posted.map do |comment|
        where = paths[comment['hunk']] ? " (#{paths[comment['hunk']]}, lines #{comment['start']}-#{comment['end']})" : ''
        "- #{comment['id']}: #{comment['label']}, #{comment['decoration']}: #{comment['subject']}#{where}"
      end
      # Comments on elements; older ones carry no kind, recordings and QA requests are left out.
      threads = (state.read.dig('threads', key) || {}).select { |id, thread| id.start_with?('app-') && !thread.dig('anchor', 'selector').to_s.empty? && !%w[clip still request].include?(thread.dig('anchor', 'kind')) }
      app_comments = threads.map { |id, thread| "- #{id}: on #{thread.dig('anchor', 'path')}, #{thread.dig('anchor', 'selector')} (\"#{thread.dig('anchor', 'text')}\"): #{thread['messages'].first&.dig('body').to_s.lines.first.to_s.strip}" }
      id = "app-qa-#{SecureRandom.hex(4)}"
      notes = notes_path(manifest.fetch('repo'))
      known = File.file?(notes) ? "Read it first: earlier QA reviews of this repository wrote down what worked." : 'There is none yet; you start it.'
      upstream = app ? app.describe[:upstream].to_s.chomp('/') : nil
      start = "#{upstream}#{route.to_s.empty? ? '/' : route}"
      pointer = Shellwords.escape(POINTER)
      text = <<~TEXT
        The reviewer pressed Start QA review. Record visual evidence for this review now, in one pass, while they wait.

        Where: open the app itself, #{upstream ? "#{start} (the app is #{upstream})" : 'the running app'}, in a browser tab of your own, and record it there. Not the review's App view and not the review's proxy: the app's own address. The reviewer shares nothing and approves nothing; the review shows them what you report with `dcr progress` until you reply.

        How: use the first of these your session has, and the same one for every clip.
        - T3 Code's browser (your session has the `preview_*` tools): open the app with `preview_open` (a new tab), act with `preview_act`, and record with `preview_recording_start` and `preview_recording_stop`, which returns the clip's path. T3 draws your pointer and each click into the clip.
        - browse (its MCP tools, or the `browse` CLI from your shell): open the app with `browse navigate`, act in that tab, and record with `browse recording <tab> start --path <item id>.mp4` and `browse recording <tab> stop`, which returns the clip's path. browse's recording shows no pointer, so draw one: after the app has loaded, and again after every page load, run #{pointer} in the tab before the next step (`browse eval <tab> "$(cat #{pointer})"`, or pass the file's text to its eval tool). It draws a pointer where your input lands and a ring on each click. Never add a cursor to a recording afterwards.
        - Neither: take full-size PNG stills of each result instead (see "Screenshots" in the skill) and say in your reply that video needs browse.
        - Hover an element before you click it, at a human pace, so the pointer travels the way a person's would.
        - Before each step, and when a step takes a while, tell the reviewer in a few plain words what you are doing: #{dcr} progress #{flags} #{id} '<Looking up the seeded accounts>'. One line each, at most 160 characters, such as "Signing in as the seeded admin", "Creating 3 orders: 2 paid, 1 refunded" or "That login was rejected; checking the seeds again". It is all they see of your work. Never put a password, token or other secret in it.
        - Close the tab you opened when you are done.

        Prepare first (not recorded); this is what makes the clips worth watching:
        - QA notes: #{notes} — #{known}
        - Sign in as the right person, without guessing. Find the development accounts the project seeds (its seeds, fixtures or factories, and any notes for agents or developers), then match one to the pages these items touch: their routes and authentication say which kind of user (and which login page) they need. When a login is rejected, look again in those files rather than trying other addresses.
        - Make the data each flow needs to show the change. Look at the pages the items touch: a list to filter needs rows the filter keeps and rows it drops; a state change needs a record in the state before it. When they are missing, create them in the development database only, with the project's own tools (its seeds, factories or console, such as a short runner script) or through the app itself, and keep it to what the flows need.
        - Before you reply, update the QA notes file in a few short lines: which account signs in where, and how you made the data, so the next QA review does not have to find out again. Development seed accounts only; never real credentials or secrets.

        What: record one short clip for each item below whose behaviour a viewer can see. An issue the review only inferred is worth recording most: the clip shows whether it really happens, so record its steps and set the result to failed when it does and passed when it does not. Skip only items about code alone, and say why.
        1. Bring the app to the starting state first; that part is not recorded.
        2. Start recording.
        3. Do the steps at a human pace, about a second per action, and hold one second on the result.
        4. Stop recording, then take a full-size screenshot of the result (`preview_snapshot` with save, or `browse screenshot <tab> --output <file>`).
        5. Copy both into the recorder folder, named after the item: cp <clip> #{out}/<item id>.mp4, and cp <screenshot> #{out}/<item id>.poster.png (the clip's thumbnail in the review). A still alone goes in as #{out}/<item id>.png.

        Review comments:
        #{comments.empty? ? '- (none)' : comments.join("\n")}

        Comments on the app:
        #{app_comments.empty? ? '- (none)' : app_comments.join("\n")}

        Screenshots already in the review (stills taken while reviewing):
        #{shots.empty? ? '- (none)' : shots.join("\n")}
        A clip of what a screenshot shows takes the still's place and keeps it as its thumbnail: give that item the screenshot's id as screenshot_id. Record one for each screenshot whose change moves or is used, starting with those in Seen in the app.

        Also record any changed user flow that has no comment, if seeing it helps.

        Attach everything in one go, which saves one revision the open review offers to the reviewer. This QA review replaces the clips of any previous QA review (the reviewer's own recordings stay), so record every item worth showing now, not only what is new:
        #{dcr} evidence attach #{flags} --file <items.json>
        items.json: [{"path": "#{out}/<item id>.mp4 (or .png)","comment_id": "<review comment id, or omit>", "screenshot_id": "<screenshot id, or omit>", "title": "<a few words, at most 60 characters, such as Yearly once offer: start follows move-in>", "result": "passed or failed", "observed": "<one short sentence on what you saw>", "expected": "<only when it failed: one short sentence on what should happen instead>", "page": "<app path>"}]
        A title is a line of the Overview's Evidence list: keep it short and put the detail in observed (and expected). Use a review comment's id as comment_id so the clip appears on that comment. For a comment on the app, put its id in the title and reply in that thread with what you saw.

        Then reply to this thread: #{dcr} reply #{flags} #{id} '<what you recorded, what you skipped and why, and the data you created>'
      TEXT
      state.request_qa(key, id, text)
      {'id' => id}
    end

    # What QA reviews learned for the next one (who signs in where, how to make data). One file per
    # repository, shared by all its worktrees and kept outside them, so it is never committed.
    def notes_path(repo)
      directory = File.join(File.expand_path(Settings.default_directory), 'qa-notes')
      FileUtils.mkdir_p(directory, mode: 0o700)
      File.join(directory, "#{Settings.repo_key(repo)}.md")
    end
  end
end
