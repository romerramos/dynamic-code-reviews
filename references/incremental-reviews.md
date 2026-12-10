# Incremental review workflow

A series belongs to one checkout, branch and fixed comparison base. A revision is
one diff: a new one is saved only when the code changes. What is learned about the
same code later (the full review of an outline, QA, previews, a reassessment) is
saved into its revision and listed on it in the index. Each revision
stores the complete cumulative diff and analysis in one standalone HTML file.
The index and manifest track history; `current.html` is a refreshable view of the
latest saved review. Each HTML embeds its captured data. Rebuilding HTML is cheap. Reusing supported
explanations is what saves model tokens.

## Continue a series

```sh
<skill>/bin/dcr series list --repo <root>
<skill>/bin/dcr series prepare --repo <root> --name <feature> --out <scratch>
```

Use a temporary directory outside the repository. This writes:

- `plan.json`: file classifications, reusable old→new range mappings, patches
  requiring inspection, unmatched previous ranges, changed recorded context,
  previous findings and comments whose anchors need rechecking.
- `snapshot.json`: the full current cumulative snapshot for the renderer.
- `draft.json`: previous group/layer explanations and uniquely matched summaries
  with current IDs. Comments come along on their lines or as outdated; matching ranges are remapped.
  Previous test results, findings, quality and issue conclusions are cleared.

Read the compact printed manifest and relevant plan fields first. Do not dump
all three files into model context. Use Ruby/`rg` to read selected sections of
the draft when needed. Inspect changed ranges, changed file metadata (including
executable bits in `metadata_before`/`metadata_after`), and relevant dependencies;
reuse unchanged prose only after considering those relationships. Unmatched
previous ranges may have been edited, merged, split or removed, not just fixed.

The original base remains pinned. Working series include committed changes
since that base plus current staged/unstaged state and nonignored untracked
files. This deliberately differs from a fresh uncommitted-only review. State
that scope when continuing. A commit with identical reviewed content needs no
new revision. A changed branch or rewritten history requires selecting the
correct series or creating a new baseline; do not reset/rebase Git to make a
review fit. A PR series is the exception: an amended or force-pushed PR head on
the same verified base continues the series, because the comparison is by
content; a head moved back to an ancestor of the previous revision is refused.

For a PR-origin series, resolve live provider metadata again and pass both
`--base <verified-base-ref> --head <verified-head-ref>`. Working edits are then
excluded unless the user explicitly requests PR plus current local edits: add `--working-tree` with the verified base/head. The checkout HEAD must match that PR head; capture the current working files, label the mixed scope, and do not carry previous QA forward as current evidence. If the effective merge base changed, start a new baseline series;
never present an old-base cumulative review as a current full PR review.

A PR-origin series that follows the checkout (the reviewer chose Update from my checkout, or a Fix this made the change there) goes on from the checkout: `prepare` without `--base` and `--head`. Passing them is refused while the checkout has changes the pushed head doesn't, since that would take the fix out of the review; to go back to the pull request, `dcr sync --pull-request` first.

## Update without a review

`<skill>/bin/dcr sync --repo <root> --name <feature>` saves the next revision from the code as
it is, with no analysis, in seconds. Use it while the reviewer keeps changing the code with the
review open; the page's **Update** button does the same. Unchanged ranges keep their
explanations; the others are listed in the review's `unreviewed` and stay unexplained, and new
files go to a last group, "Added since the review", until the agent places them (below). Comments follow their lines (Git compares
the file before and after) or become outdated, keeping the code they were written on. A finding
on a changed range is marked needs-rechecking. A screenshot is kept while none of the files it
shows changed and dropped otherwise; the command lists the dropped ones. Coverage, validation, QA, previews and the risk
ranking are cleared, as in a draft. Recorded context is left as it was, so the next `prepare`
still sees a dependency that changed. That `prepare` lists every unreviewed range under
`ranges_to_inspect`. After every update the agent runs it, reads `dcr lens` again (a lens that hands the
judging to your harness's review skill runs it on the increment alone), and publishes an increment that
explains those ranges and rethinks the walkthrough for the new code: each new file goes into the
step it belongs to, a new step or a new group, a file whose role changed moves, and `group_order`
reorders groups when the reading order changed. Plan the groups for the change as it is now, not
the first review's: new work that is its own outcome gets its own group, and groups are split, merged,
renamed or reordered when the change has outgrown them. Progress follows files, so regrouping keeps it. `publish` refuses an update that leaves files in
"Added since the review", and saves into the same revision. Changed files have already lost their
viewed mark, so their steps read as not done again. A pull request's series is updated from GitHub (`dcr sync --pull-request`, or Update in the
page): the head as pushed now is fetched and becomes the next revision. It is updated from the
checkout only once its reviewer chose that (Update from my checkout in the page, or
`--follow-checkout`): the manifest keeps `follows: checkout` and the last verified head, each
such revision carries `history.local`, and an update from the pull request, or publishing the
verified head again, clears both.

## Write only the increment

`draft.json` uses stable group and layer IDs. New snapshots still use local file
and hunk IDs; always take current IDs from the prepared plan. A small update:

```json
{
  "since_previous": "CSV export now handles an empty selection. The download group is unchanged.",
  "review": {
    "coverage": "Inspected the two changed ranges and the export caller; reused unchanged download explanations.",
    "validation": ["Focused regression test passed on this revision."],
    "sections": []
  },
  "items": [{
    "group": "group-2",
    "layer": "group-2-step-1",
    "file": "f3",
    "summaries": {"f3h1": "Return a header-only CSV when no tasks are selected."},
    "titles": {"f3h1": "No tasks picked, header-only CSV"}
  }],
  "comments": [{
    "id": "empty-selection",
    "hunk": "f3h1", "side": "new", "start": 42, "end": 45,
    "label": "question", "decoration": "non-blocking",
    "subject": "Should an empty selection download a file at all?",
    "discussion": "It downloads a header-only CSV now. The issue asks for nothing to happen without a selection."
  }],
  "finding_updates": [{
    "id": "F1", "status": "resolved",
    "reason": "The new empty-selection branch returns valid CSV; the focused regression covers that outcome."
  }],
  "context_paths": ["src/export_tasks.js"]
}
```

Only use assertions supported by the actual code and verification. The example
IDs and outcomes are illustrative.

Update operations:

- `review`: replace supplied top-level title, headline, summary, effort, coverage,
  validation, sections, flow, `comparison` labels or `file_categories` path overrides. Refresh any overall description made stale by
  the increment. **Current coverage and validation are mandatory**; explicitly
  say when tests were not run. Refresh linked-issue and quality assessments as
  appropriate; the draft does not carry them forward as current conclusions.
- `items`: merge new hunk summaries (and their `titles`) into an existing group/layer/file item, or
  create that file item. Unchanged mapped summaries and titles stay intact. Empty-hunk
  files need an item and an accurate omission/metadata explanation too.
- `groups`: add or replace complete groups by stable `id`, with the normal group
  schema plus unique IDs on every layer. Use this when new work changes the
  explanation or reading order. `remove_groups` removes IDs explicitly.
  To move already-mapped ranges between groups, replace the affected groups so
  each hunk still appears exactly once. Empty layers/groups are pruned.
- `group_order`: list every current group ID exactly once in the desired reading
  order. Replacing groups does not otherwise move their existing positions.
  Reauthor layer `related_tests` associations/summaries when their behavior changes;
  preparation remaps unchanged file references alongside ordinary items.
- `comments`: add or replace by stable comment ID; `remove_comments` removes
  IDs. The draft already holds every comment: on its lines where they are still
  in the code, else outdated with the code it was written on, as an update keeps
  them. Placed comments were only mechanically moved: reassess their meaning if
  connected behavior changed. `comments_to_recheck` lists the ones this code
  outdated; say what became of each (`dcr reply --outcome`) and post one that
  still applies again on its new lines. Never leave a comment out to drop it.
- `finding_updates`: every previously open anchored finding requires a decision.
  `open` requires the full current finding object (`hunk`, severity, title,
  body, confidence where available); `resolved` requires concrete evidence in
  `reason`; `needs-rechecking` retains an unanchored concern without claiming
  resolution. Each decision has a stable `id` and `reason`. New findings use
  unused IDs with `status: "open"` and a current finding object. Reopen an old
  finding with its existing ID. Historical resolved/unanchored states persist.
- `context_paths`: additional repository-relative files actually consulted as
  evidence. Prior tracked paths remain tracked automatically. Hashes are saved
  without source content. A changed recorded path conservatively invalidates
  all range reuse for the next increment; a future optimization may narrow this
  to dependencies with explicit evidence. Unrecorded dependencies, external
  issue changes and runtime conditions still require reviewer judgment.

Unique path plus exact hunk content is required for automatic reuse. Matching
ignores hunk header offsets and sequential IDs; comment lines move by the verified
old/new offsets. Ambiguous duplicate content, changed context, split/merged
hunks and renames receive fresh inspection rather than guessed anchors.

## Save and verify

```sh
<skill>/bin/dcr series publish --prepared <scratch> --update <update.json>
```

The command merges the update, validates complete coverage and comment ranges,
checks current source/context against preparation, and refuses a stale parent
revision. `publish` is a local filesystem operation. For changed code it saves the next
`revisions/NNN.html`; for the same code (ranges an update left unexplained, or `--record`)
it saves into the latest one, keeping its QA, previews and screenshots. A revision of new code
starts with no screenshots: once it's published, run step 7 of SKILL.md for it, posting again the
step images whose screens the new code left as they were and capturing only where it changed what's
shown (`--none` with the reason when nothing is). Either way it
refreshes `current.html`, updates `index.html` and atomically advances `manifest.json`.
If interrupted after creating a revision but before the manifest advances,
preserve the orphaned report and inspect the files; never overwrite it blindly.

No changes: return the existing latest report. If the user requested an explicit
reassessment (new test evidence or refreshed external context, for example),
provide fresh conclusions and use `--record`: they are saved into the existing
revision, not as a new one. Never manufacture a code increment
just to demonstrate history. Browser notes and viewed marks are revision-local;
they are not silently copied as approval of changed code.

The revision selector opens refreshable `revision-NNN.html` browsing pages.
Every publish or refresh rebuilds these pages with all known revisions, so an
older review can navigate forward again. Its captured code, analysis, and local
notes identity remain tied to that revision. `revisions/NNN.html` holds the
revision as last saved, available through Saved snapshot. Older
saved snapshots may have the old UI; use the index or current view to browse.
The whole series folder preserves navigation when copied; an individual HTML
still renders independently, but sibling history links then need those files.

For UI-only changes, `dcr series refresh --repo <root> --name <feature>` rebuilds
`current.html` and every revision browsing page from their saved snapshots and
analysis, with the complete revision selector. This does not create
a revision, change a saved revision, or claim to review current working files.
The index's Latest review link uses the refreshed current view; Saved snapshot
opens the rendering as it was saved.

## Start or import

For a fresh review, use the normal collector and authoring schema, then:

```sh
<skill>/bin/dcr series start --repo <root> --name <feature> --snapshot <snapshot.json> --review <review.json>
```

Include `context_paths` in the initial review JSON for consulted dependencies.
An existing report can be imported with `--report <existing.html>` instead of
snapshot/review. It remains untouched. The first revision is explicitly labeled
an imported starting point, with its original capture and validation history.
Legacy reports have no dependency hashes; treat that as a coverage limitation,
not proof that surrounding context has stayed unchanged.
