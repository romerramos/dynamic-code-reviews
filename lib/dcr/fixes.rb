# frozen_string_literal: true

require_relative '../../scripts/series'

module DCR
  # Before the agent is handed a fix, the review is brought to the code as it is, so the fix shows
  # as a revision of its own: a pull request's review goes on to follow the checkout, and what the
  # checkout already changed is saved first. The page does this for a fix that starts at once, and
  # `dcr wait` for the next one in the queue. Never while a fix is running: the agent's half-made
  # change would be saved as a revision.
  module Fixes
    module_function

    # {'followed', and when it saved a revision: 'revision', 'key', 'outdated' (comment ids)}
    def prepare(state, history)
      repo, name = history.values_at('repo', 'name')
      raise ArgumentError, "This review is of #{history['branch']}, and another branch is checked out. Check it out again to change its code from here." if history['branch'] && repo && history['branch'] != ReviewSeries.branch(repo)
      moved = ReviewSeries.stale(repo: repo, name: name)
      behind = moved['changed'].to_i.positive?
      raise ArgumentError, moved['warning'] if moved['warning'] && behind
      done = {'followed' => moved['pinned'] == true}
      return done unless moved['pinned'] || behind
      result = ReviewSeries.sync(repo: repo, name: name, follow: moved['pinned'] == true)
      return done unless result['status'] == 'updated'
      state.code_updated(result['key'], ReviewSeries.sync_brief(result)) if result['unreviewed'].any?
      done.merge('revision' => result['revision'], 'key' => result['key'], 'outdated' => result['outdated_comments'].map { |comment| comment['id'] })
    end

    # Hands the agent the next queued fix, once the one before has ended. A comment the update
    # just outdated keeps its place: the agent first says what became of it, which ends the request
    # when the new code already deals with it.
    def hand_over(state)
      key, id = state.next_fix
      return unless id
      directory = File.dirname(state.path)
      if File.file?(File.join(directory, 'manifest.json'))
        prepared = prepare(state, ReviewSeries.manifest(directory))
        return if Array(prepared['outdated']).include?(id) && state.pending.any?
        key = prepared['key'] || key
      end
      state.start_fix(key, id)
    rescue ArgumentError, KeyError => error
      state.hold_fix(key, id, error.message)
    end
  end
end
