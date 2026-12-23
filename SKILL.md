---
name: dynamic-code-reviews
description: Review local changes, a whole pull request, a specific commit, or only the critical parts of a whole repository (sign-in, regulated data, secrets, payments; for vibe-coded apps) with grouped offline HTML walkthroughs and evidence-backed findings. Continue saved review series incrementally, reusing unchanged explanations and retaining revision history. Use for Dynamic Code Reviews or an incremental code review report.
---

# Dynamic Code Reviews

Turn a change into a self-contained HTML review in the target repo's git-ignored `.reviews/`. What matters most is a plain explanation of **why related changes belong together**, then the diff in a useful reading order. Repeated reviews are revisions of one series.

## Setup

- Every command is `<skill>/bin/dcr <command>`: `<skill>` is this skill's directory, `<root>` the target repo. It needs Ruby 3.1+ and Git; under mise, `mise exec ruby -- <skill>/bin/dcr …`. Install and limits: [README.md](README.md).
- **Author review JSON and let `dcr` render it.** Never write or restyle the HTML, or read the renderer. Read [ui-guidelines.md](references/ui-guidelines.md) only when changing the UI itself.

## Which browser to use

A change with a UI needs a running app and a browser that records it. Settle both before you collect, as [browsers.md](references/browsers.md) says: your host's browser (T3 Code's `preview_*`), else **browse**. Never ego lite. A change with no UI needs neither.

## Select scope

Run `dcr series list --repo <root>` first. An explicit scope wins; an increment continues its series. Otherwise review the checkout if it has uncommitted changes, else the branch's one open PR, else ask. Say the scope before collecting.

| Scope | `dcr collect --repo <root> --brief --out <tmp>/snapshot.json` plus |
|---|---|
| Checkout: the whole branch from its base through the working tree | `--mode uncommitted` |
| Whole PR, from live provider metadata | `--mode pr --base <ref> --head <ref>` |
| One commit | `--mode commit --commit <sha>` |
| Critical parts of a repo | see [critical-review.md](references/critical-review.md) |

Stacked bases, context and where the work stands: [scope.md](references/scope.md). Increments: [incremental-reviews.md](references/incremental-reviews.md).

## Open the review first, then review while they read

The reviewer gets the page within a minute or two, before you've read the code, and your comments arrive while they read.

1. **Collect and learn the context**: read `dcr context` and `dcr lens` before judging anything ([scope.md](references/scope.md)).
2. **Find the app.** No UI (only models, jobs, queries, migrations, APIs, tests or tooling): `--without-app '<why>'`, and skip step 7. Otherwise `--app <url>`, from what "Which browser to use" settled; with several plausible apps, ask once.
3. **Outline**: `title`, a one-sentence plain `summary` (never "PR #123 …"), PR `comparison` (its labels and always `pr_url`, or it can't be updated or published), and `groups` covering every file in reading order, with no notes or comments. `dcr series start --repo <root> --name <slug> --snapshot <snapshot.json> --review <outline.json> --in-progress`. Keep this group order.
4. **Serve and open it** (below) and paste the two lines `dcr link --repo <root> --name <slug>` prints: the reviewer may be on another device.
5. **Comment as soon as you're sure**, one at a time, in reading order, with `dcr comment` ([walkthrough.md](references/walkthrough.md#comments)). A finding, or any comment that says the code fails, first shows it failing where it shows: in a real browser with annotated screenshots when a person would see it, a real request for an API ([evidence](references/walkthrough.md#evidence-first)); what you can't reproduce isn't posted.
6. **Rank the risk** of every changed file with `dcr risk-ranking` ([walkthrough.md](references/walkthrough.md#rank-the-risk)).
7. **Show the UI changes** with `dcr screenshot` ([screenshots.md](references/screenshots.md)). Show a step on its screen, annotated, under that step (`"step"`, `"side": "after"`), when the reader would otherwise have to picture it: a value, a label, what's picked, where something sits. A screen already captured can be reused, annotated for this step's point; take a new one only when the point needs a state no image shows. Skip it when the step's point isn't visible (a schema change, a refactor) or its words already make the screen obvious. Other changes worth seeing go in the Overview; up to six images in all. A screen you can't reach without a setting you weren't allowed to change is skipped, saying why in Review details (`--none` when none is reachable).
8. **Run focused tests last**: the repo's documented commands, for the touched code only. Never broad suites or paused environments.
9. **Finish**: the full review JSON (same groups, notes, findings, effort, coverage, validation, `context_paths`) with `dcr series finish --repo <root> --name <slug> --review <full.json>`, then the `dcr link` lines again.

## Review lens

The lens `dcr lens` prints decides **what to look for**. A lens that hands the judging to your harness's own review skill (the default in Claude Code) says so, and its `LENS.md` decides how that skill runs and how its findings become the review's. Otherwise this skill decides the rest: review alone in the order above, ignoring a lens's own steps for collecting, sub-agents, posting or editing; output as Conventional Comments, review JSON findings and "Rank the risk"; check each finding against its callers and tests; and keep the lens's philosophy out of the review's prose.

## Write the walkthrough

Write as one developer walking another through what they did and why, as in pair programming:

- Every change has a user: a customer on a screen, an operator building their own site on the API, an operator sending a campaign that a job delivers. Tell their story once, in a group's summary: who, what they're trying to do, what they got before and what they get now, with real values ("the listing says £71.47; checkout showed £58.50 until the protection step"). Take it from the issue, PR or context; when they don't say who or why, ask in a `question` comment rather than invent one.
- After that, each part says only what it adds to the story: a step, which part of it this code delivers (the first step shows the story under its own line, so it rarely needs one); a note, what I did here and why; an abstraction or schema change, where it's used and for what. Put a detail wherever it helps the reader follow, and leave a part empty when it has nothing to add.
- Titles and openings use the screen's or the user's words. Introduce a code name before leaning on it ("the invoice checkout builds to quote a price, `QuotationInvoice`"), and keep code names for the notes where possible.
- Short sentences, one idea each. Never mention a picture the review doesn't show.

Groups, comments and findings: [walkthrough.md](references/walkthrough.md). JSON: [report-schema.md](references/report-schema.md).

## Live review with the reviewer

Serve and listen unless the user wants the offline file only. Details: [live-review.md](references/live-review.md).

1. **Serve** in the background: `dcr serve --repo <root> --name <series> --share` with `--app` or `--without-app`.
2. **Open** it in a tab your browser tool controls, never with `open`. In T3 Code only a checkout with uncommitted changes opens beside the thread; the rest opens in the desktop browser.
3. **Listen** with `dcr wait --repo <root> --name <series> --agent <you> --model <model> --effort <effort>` in the background, again after each message. Tell the user they can comment in the page.
4. **Reply, don't act.** Answer each thread with the `dcr reply` it prints. Change no files for a comment, and never resolve a thread.
5. **Requests print their own rules**: QA, browse setup, a fix (the only one that changes code), previews, a code update, GitHub comments, Finish. **Show me the UI** arrives as a question; answer it with pictures ([previews.md](references/previews.md#pictures-in-the-guide)).
6. **Stop** with `dcr stop --repo <root> --name <series>` when the reviewer finishes.

QA and previews run only when the reviewer asks; a review without them is complete.

## Render and verify

A series lives in `.reviews/<slug>/`; **a revision is one diff**, and everything about the same code saves into it. `dcr series refresh` shows a saved review in the current UI. One short browser check of the Overview, a diff and a comment is enough. More: [rendering.md](references/rendering.md).

Return links to the revision and the series, and the validation limits that matter. A review never implies permission to fix code or post anything outside.
