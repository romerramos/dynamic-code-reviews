# Review JSON

All prose is plain text, escaped by the renderer. Do not include HTML or duplicate patch text. IDs come from collector output. Every collected file must occur in `items`; each hunk ID must occur **exactly once** in `summaries` across all items. Files with no hunks still need an item, with an omission/metadata explanation. Empty snapshots use an empty groups list. Each group title should be unique.

```json
{
  "title": "Downloadable task lists",
  "headline": "Export the current task list as a CSV file",
  "summary": "Explain the before/after behavior in a few sentences.",
  "effort": {"score": 3, "reason": "Input validation and download behavior require cross-file reading."},
  "coverage": "All 5 files and 8 hunks inspected; export behavior checked against its specification.",
  "validation": ["git diff --check: passed", "Behavioral tests: not run; runtime unavailable"],
  "flow": ["Select tasks", "Validate selection", "Build CSV", "Download file"],
  "groups": [{
    "title": "Export the selected tasks",
    "summary": "Explain the shared outcome and why these files belong together.",
    "layers": [{
      "title": "Build the CSV content",
      "summary": "Explain this step in the group's reading order.",
      "checks": ["Only selected tasks appear in the export"],
      "flow": [],
      "items": [{"file": "f1", "summary": "Optional file-level context.", "summaries": {"f1h1": "What this block does and why the change needs it, as in Block notes below."}, "titles": {"f1h1": "Cover fields start empty"}}]
    }]
  }],
  "risk_ranking": {"summary": "Optional: one sentence on where the risk is.", "files": [{"file": "f2", "score": 72, "tags": ["data-volume", "shared-code"], "reason": "Reloads every conversation in the inbox on each filter change, through the action Store front checkout also uses.", "line": 11}]},
  "findings": [{"severity": "P2", "confidence": "high", "title": "Short actionable title", "body": "Concrete trigger, consequence, evidence and suggested direction.", "hunk": "f1h1"}],
  "sections": [{"title": "Quality assessment", "body": "Evidence-based judgment.", "items": ["Optional parallel detail"], "links": [{"label": "Linked issue", "url": "https://example.com/issues/1"}]}]
}
```

A review opened before it is finished (`dcr series start --in-progress`) is an outline: every file still appears in `items`, but hunk `summaries` may be left out; the helper gives each file's ranges to its first item with empty explanations and sets `"status": "in_progress"`. Do not author `status` yourself. While it is in progress, post each comment with `dcr comment --file <comment.json>` (one object from the `comments` format below, or an array); `dcr series finish` saves the full review and keeps those comments.

`unreviewed` (range ids an update brought in, see `dcr sync`), a comment's `outdated` (where it was written, once its lines changed) and `history.since` (what the revision changed since the previous one, file by file, as its own diff) are helper-owned too: never author them. A comment posted with `dcr comment` may carry `follows`, the id of the outdated comment it takes up again on the new lines.

`screenshots` is helper-owned as well: post them with `dcr screenshot`, never in the review JSON. Each is `{id, title, paths, data_uri}` with optional `caption`, `page` (the app path) and `comment_id`. `paths` are the changed files it shows; an update (`dcr sync`) keeps a screenshot only while none of them changed and its comment is not outdated. One without `comment_id` appears in the Overview's Seen in the app (at most six); one with it appears on that comment (at most three). A QA flow's `screenshot_id` says the clip shows the same thing: the flow takes the screenshot's place and uses it as its poster. PNG, JPEG or WebP, 4 MiB each. A screenshot with `side` (`before` or `after`) is a picture the guide uses instead, under a note (`hunk`, the id of the change the note explains; `paths` then defaults to that change's file) or under a step's opening words (`step`, its title as the walkthrough writes it): never in Seen in the app, never with `comment_id`, one of each side per note or step. A template preview entry takes the same `hunk` or `step` and `side`, and stands in for a side that has no screenshot; a `before` preview is the base code's and never shows as its file's preview. `no_screenshots` (helper-owned, from `dcr screenshot --none`) is the short reason a review served with the app shows none.

`risk_ranking` is optional: the changed files that stand out against the rubric in "Rank the risk" in [walkthrough.md](walkthrough.md#rank-the-risk), at most twelve, each a collected file id once with an integer `score` from 0 to 100 (the page writes the level: 80+ CRITICAL, 60+ HIGH, 35+ MEDIUM, else LOW), one to three `tags` from security, data-volume, schema, money, background, contract, shared-code and user-facing, a `reason` of one sentence (at most 160 characters) and an optional `line`. Leave it out when no file stands out; while a review is in progress, post it with `dcr risk-ranking` instead, and an increment's update gives its own (the previous ranking is not reused). `stage` is optional: where the work is, beyond what the page already knows (whether there is a pull request). `after_review: true` for fixes after review, and `part`, a few words (at most 80 characters) naming the part of the workspace's plan this change is, such as "Slice 2 of 3: the fee window". The line above the title shows the part up to its colon ("Slice 2 of 3") and says the rest of the stage in its tooltip. A review of the checkout shows no `base_label` or `head_label` on that line, only in the tooltip, so keep them short. An increment drops it; set it again when it still holds. Use an empty findings array when none are substantiated. Default to an empty sections array. Add optional context only when it changes a review decision; sections appear in Review details. Do not generate routine issue, quality, PR or deployment assessment paragraphs. Findings can specify comment_id to link their matching issue comment on the same hunk; the overview displays the issue once with its severity. Links only accept HTTP(S). The report supports offline navigation, ranges with old/new line numbers, unified/split diffs, J/K/Z keys, inline Conventional Comments, file search, browser-local notes and viewed layers. It does not implement whitespace-insensitive diff, semantic diff or live provider integration.

The HTML embeds `{snapshot, review}` as inert JSON in `<script id="data" type="application/json">`. This is also the portable snapshot for later comparison. A series has a small manifest and history index alongside one HTML file per revision (one per diff; later saves on the same code go into it); prepared analysis files stay outside the repository. Browser notes are keyed by snapshot and series revision; they are not automatically carried to changed revisions. Export notes is a user-triggered download.

For a new series, optionally supply top-level `context_paths` listing repository-relative callers, tests or instructions actually inspected. The series helper records their fingerprints. Group/layer IDs and finding IDs are assigned on first save when missing; future updates use those stable IDs. `review.history` and `review.context` are helper-owned metadata. Use [incremental-reviews.md](incremental-reviews.md) for follow-up update JSON; do not author these metadata fields by hand.

Group and layer titles are the review's table of contents, read in a narrow list: keep each to about 34 characters, a few plain words that fit one line ("The send re-runs the check"), and let the summary carry the detail. The top-level `summary` says what the change does and never opens with the pull request or its branches, which the page shows above the title. Its first sentence is shown on its own, large: make it the one a reader needs. Wrap code in backticks (`not_opted_in`); the page shows it as code. Leave a blank line between ideas; a summary written as one block is cut into short paragraphs of about two sentences.

## Block notes

Each hunk's entry in `summaries` is the note a reader opens from the icon beside that block of code. Write it for a junior developer who knows the codebase's language but not the business rules or this feature, as you would tell them at their desk:

- Say what this block does and why the change needs it, in one to three short sentences.
- Explain a domain term the first time you use it, in a few words.
- Never cite line numbers, ranges or "before/after", and never restate what the code plainly says (column names, types, defaults).
- If something here is risky or subtle, end by pointing at what is worth checking.

The note is shown as Markdown: wrap code in backticks, and keep **bold** for the one thing to notice.

Give every note a title in `titles`, under the same hunk ID: what the walkthrough's list shows for that stop, so a reader can scan a step's stops one, two, three down the list and know what each is before reading it. At most 36 characters (longer is refused), plain text, no backticks, no full stop. Name what the block does in the reader's terms, not the file or the code's names: "Cover error leaves the top box", "No cover line until picked", "Terms follow the choice". Each title in a step says something different; the note carries the detail.

Good, on a migration that creates `price_inclusion_configurations`:

> Each site (one storage facility an operator runs) gets one row here saying what its storage price already includes: whether insurance is in the price, whether customers may bring their own, and whether mandatory products are part of it. `ask_items_value` is stored but **nothing reads it yet**; it is parked for a later step that asks customers what their goods are worth. Worth checking: a site with no row should price as it did before.

Bad, on the same block:

> Creates `price_inclusion_configurations`: one row per site (unique `site_id`), `insurance_setup` defaulting to `not_in_price`, and three booleans defaulting to false, including the parked `ask_items_value`.

It repeats what the migration already says and never says what an operator controls with the table, or why a column nothing reads is there.

## All changes categories

All changes displays full diffs in responsibility groups, independently from the
walkthrough's logical groups. Default routing is deterministic. Optional
`file_categories` maps **paths** to `Design / UI`, `Frontend`, `Backend`,
`Documentation`, `Tests`, `Platform`, `Security`, `AI`, or `Other`:

```json
{"file_categories": {"app/controllers/previews_controller.rb": "Frontend"}}
```

Use this only when inspection establishes a different responsibility. Controllers
default to Backend; a controller that only serves views can be Frontend. Mixed
business and presentation controllers stay Backend. Helpers and presenters are
Frontend. Database migrations, schemas and seeds belong to Backend. Platform is
deployment, CI, development/runtime configuration and build tooling; a YAML or
shell extension alone does not make a file Platform. Design/UI accepts only HTML/HTML ERB and CSS/SCSS/Sass; JavaScript cannot
be assigned there even by override. Security and AI roles can be explicitly
assigned where filenames do not reveal them. Categories are navigation aids,
not risk scores or permission to skip review. Each file appears once in this view.

Reviewer calibration (including business size) does not belong in report prose.
Legacy "Review standard" sections are excluded from new rendered payloads.

## Personal comments and copying

The browser UI owns personal comments; do not put them in model-authored review
JSON. Select a line number, optionally select a second line in the same hunk and
side, then choose Comment. Before and After are distinct sources. Ranges cannot
bridge omitted context or different files; use separate comments for those cases.
Users can edit/delete their comments, see them under User comments, and copy their
whole review including general step notes. Every generated/personal comment has
Copy for LLMs with path, source side, source revision/capture, numbered snippet
and Conventional Comment. Finding copies identify their snippet as the related
hunk rather than claiming a more precise range than was provided. In a served or
exported review, a comment with a conversation also copies every message (who and
when, then the text), its thread id and the `dcr comments --thread` command that
prints the latest messages. What is sent to the agent leaves the conversation out.

Personal comments and notes persist in browser storage when available, scoped to
this snapshot/revision. They do not sync or publish externally. Copy for LLMs and
Export local notes provide portable copies; moving the file/browser may not carry
browser storage. Clipboard failures show selectable text rather than pretending
the copy succeeded.

## Explain the behavior before the code

Write findings and comment discussions for someone who has not traced the code.
Name the visible problem first. For an interaction defect, include the starting
state, numbered actions using on-screen labels, and separate Expected and Actual
sentences. Add a cause or fix direction only if it contributes information beyond the proof; otherwise stop after Actual. Plain text with newlines
is supported; the renderer preserves line breaks, including in copied comments.
For example:

```text
Reopened conversations remain in the Closed list.

To reproduce (start with a closed conversation):
1. Open Inbox and choose Closed.
2. Select a conversation.
3. Click its Closed button to reopen it.

Expected: the conversation disappears from the Closed list.
Actual: it stays listed, but its button now says Close.

```

A method name can help locate the cause; it is not a reproduction step. Keep
separate reproduction sequences visibly separate. Add ordered screenshots when
readers need intermediate states to understand the failure, not automatically
for every click. A result image needs a caption that names both the action and
what is wrong in the result.

## Inline Conventional Comments

Add an optional top-level `comments` array. Every comment is attached to one
collected hunk and an inclusive range of **real source line numbers**, not diff
row indexes. Use `side: "old"` for removed code and `side: "new"` for added or
remaining code. The renderer rejects ranges outside the captured side.

```json
{
  "comments": [{
    "id": "csv-headers",
    "label": "suggestion",
    "decoration": "non-blocking",
    "subject": "Keep the column headers in an empty export",
    "discussion": "An empty selection now downloads an empty file. A header-only CSV still describes the exported fields.",
    "hunk": "f3h1",
    "side": "new",
    "start": 12,
    "end": 16
  }]
}
```

IDs must be unique letters/digits/hyphens. Supported labels follow
[Conventional Comments](https://conventionalcomments.org/): issue, suggestion,
question, note, praise, nitpick, todo, thought, chore, typo, polish, quibble.
The agent never posts `note` (see SKILL.md); it stays for the reviewer's own comments. Always choose `blocking` or `non-blocking` explicitly. Notes, praise, thoughts
and preference-level nitpicks should be non-blocking. Findings remain a separate
list for confirmed defects; do not inflate that list with explanatory notes.
A finding may have a corresponding comment when precise inline discussion helps.

The comment has a gutter marker beside its first source line on the specified
side. Clicking or keyboard-activating the marker opens a compact popover near
the code and highlights every covered line. Comments sharing the same anchor
use one marker and appear together. Escape, the close button or an outside click
dismisses the popover; it never inserts rows into the comparison. “Copy comment”
copies the conventional format without posting anywhere. Keep subjects short
and discussions to one concise paragraph when possible. No HTML or positioning
data belongs in the review JSON; the renderer owns this interaction.

## Presentation and snapshot data

The Ruby renderer derives `rows.unified` and `rows.split` for each hunk. Do not
write or edit these arrays yourself. Split rows pair removal/addition blocks;
pure additions and deletions have an empty opposite cell. Each side retains its
own line numbers, including when replacements have unequal lengths. Native table
columns stay side by side, with horizontal scrolling on narrow screens.

Prism highlights each hunk side as a block and distributes its tokens over source
lines. This preserves multiline strings/comments within the captured context;
a hunk starting midway through a token may lack context to highlight perfectly.
The bundled languages are Ruby, JavaScript, TypeScript, HTML/XML, CSS, SQL, JSON,
YAML and shell. No runtime language download occurs.

The report uses daisyUI precompiled CDN assets embedded inline, a 320–340px desktop
navigator, collapsible file cards, a details dialog, and local notes. `dcr extract --report <file.html> --out <payload.json>` recovers a
previous report's captured snapshot and analysis for reuse. Use `--replace` when
refreshing an existing report's UI; otherwise filenames receive a timestamp.

## Template previews

Top-level `previews` is written by `dcr previews render` and attached with
`dcr series previews`; do not hand-author its HTML. Each entry has an `id`, the
captured `files` it illustrates (a component's template and class together),
`status` (`rendered`, `unavailable` or `not_visual`), `source` (`lookbook` or
`example`), optional `title`, `note` and `width`, and a complete `html` document
only when rendered. HTML must not contain scripts; the report shows it in a
sandboxed frame. See [previews.md](previews.md).
`preview_scope: "targeted"` permits a requested subset; the ordinary full pass
still accounts for every changed visual template.

## Optional visual QA

Top-level `qa` is absent for nonvisual changes. It accepts `status` (pending,
awaiting-environment, complete, partial, blocked, skipped), the exact snapshot `fingerprint`, `summary`,
`environment`, and `flows`. Each flow has `title`, text `steps`, `observed`,
`result` (passed, failed, blocked, not-run) and `assets`, and, on a failed flow, `expected`:
one short sentence on what should happen. A passed flow shows only what was seen (the comment says
what the change should do); a failed one shows Should and Instead. The attachment
helper turns local asset `path` into a validated embedded `data_uri`; each asset
needs a `caption` and may reference an existing generated `comment_id`.
For an interaction, set flow `motion_preview` to a local WebM/MP4 asset with a
caption and put PNG stills in `assets`. The final still supplies the thumbnail
and video poster. A video-only flow is valid, but a useful poster is preferred.
`motion_preview` also accepts legacy GIFs. Videos play after the evidence click,
with controls/fullscreen; stills open at their saved pixel dimensions.
See [visual-qa.md](visual-qa.md) for report-first capture and the attachment command.
`complete` requires at least one embedded media asset and no unfinished flows.
Use `partial` or `blocked` when capture fails; DOM-only checks do not constitute
a completed screenshot walkthrough.
Media is not automatically carried to new code snapshots. Never hand-author
base64, claim a pending worker exists, or mark a runtime check passed from code
inspection alone.

## What changed and review comparison

`summary` is a short paragraph about the behavior delivered by the selected code
scope. It is not the report revision summary (`since_previous`). The overview
labels uncommitted changes versus HEAD, a specific commit versus its parent, PR
branch changes since their merge base, and cumulative series scope separately.
For PRs, supply verified names with their captured endpoints:

```json
{"comparison": {"base": "<snapshot.base>", "head": "<snapshot.head>", "base_label": "main", "head_label": "feat/inbox-state", "pr_number": 123, "pr_title": "STO-123 Keep inbox state", "pr_url": "https://github.com/acme/app/pull/123"}}
```

Leave them out for uncommitted changes: the page names the checkout's branch itself, and a part of a plan goes in `stage.part`. These are display labels, not instructions to collect a different diff. Use the
snapshot merge-base SHA for `base`, not a newer base branch tip. Labels are only
used when both SHAs match; otherwise the UI shows captured SHAs. `pr_title` is the
PR's live title, shown in the header instead of the head SHA. `pr_url` is its GitHub
address; Comment on GitHub links each comment's lines in Files changed from it. Refresh names
from live PR metadata for each review. `history.origin_mode` is helper-owned.
Do not call a cumulative working-tree series merely “uncommitted changes”.

## Evidence inside review comments

Each QA flow optionally accepts `journey`, an array of short action labels such
as `["Open inbox", "Select conversation", "Close", "Reopen"]`. `steps` holds the
full numbered instructions. Keep `observed` to one plain-language outcome sentence;
record capture provenance and material qualifications in `qa.environment` or
validation. Result labels remain explicit even without color. Older flows without
`journey` fall back to their steps. Use flow `comment_id` to assign evidence to an existing generated comment, including text-only flows. Legacy asset `comment_id` remains supported; the first association owns the flow. A comment can own multiple flows. Screenshots appear once inside the owning comment. Leave its discussion empty when the flow already explains the defect; only add distinct context. The renderer combines the flow steps and expected/actual results into both copy formats. Unmatched failed flows stay visible; useful successful flows appear in the compact preview list, with extra flows disclosed.


User comments supports both anchored code comments and general comments added
from the overview. These are browser-local records, not authored report JSON.
Copy for comment is plain paste-ready feedback for GitHub/Linear (Comment on GitHub
copies it without the location, since it is pasted on the lines); Copy for LLMs
adds captured source context. Both include the complete structured QA reproduction.
General comments have no fabricated source range. Copy all includes general,
anchored and resolved user comments plus step notes, and excludes generated comments.

## Related tests

Test files remain ordinary `items` with hunk summaries, retaining complete
coverage. Each layer can supply `related_tests` to place them right after their
owning implementation, as ordinary files of the step:

```json
{"related_tests": [{"title": "Related tests · Reply acceptance",
  "summary": "Accepted replies create one event; held mail and retries create none.",
  "entities": ["f1", "f2"], "files": ["f3", "f4"]}]}
```

References are file IDs from that layer's items. Entities identify one or more
related implementation files; files contains distinct test files, each assigned
to exactly one group in the layer. When present, include every test item in a
group. The renderer places each group's files after its last entity, without
duplicating them elsewhere in the step. Hunk coverage rules still apply. Title
and summary describe the concept and concrete behaviors protected, not test
paths or execution results; the step shows the tests' own notes. All changes is
unaffected. Legacy layers without this metadata retain their original layout.
