# Writing the review

Groups, comments, risk and findings. The JSON format is in [report-schema.md](report-schema.md).

## Groups and order

Group by user outcome, never by directory or file type; one group can hold model, service, UI and tests. Start where the change gets its meaning (a public operation, an event producer, the central entity) and say why in the first step. For new events, start with the producers; when a consumer or request owns the behaviour, start there.

- Each hunk is assigned once; a file can sit in several layers.
- Tests go in `related_tests`. Their notes say which behaviours they pin down, not "they passed".
- Each group's summary tells the user's story once (SKILL.md, "Write the walkthrough"); why these files belong together follows from it. Mention what stays elsewhere only when the reader would look for it here.
- Add a `flow` only for a meaningful interaction. Never leave diagram text, or CDN Mermaid, as the only visual.

When a follow-up changes the order or these rules, rewrite the saved walkthrough (`group_order` for the new order); a refresh keeps the old one.

## The Overview

What changed covers the whole scope (PR head and base, uncommitted edits, a commit and its parent) in a short behavioural paragraph, with live branch names. A revision gets one quiet sentence. Do the assessment, but surface only what changes a decision; the rest goes in Review details.

## Comments

Write one comment from the review JSON's `comments` format, plus a `context` field (one or two sentences on what the change is trying to do), then:

```
<skill>/bin/dcr comment --repo <root> --name <slug> --agent <you> --model <your model> --effort <your effort> --file <comment.json>
```

`--agent` is your short name (`claude`, `codex`…). Leave `--effort` out when you don't know it; never guess. The reviewer's adversaries check each comment on their own; `--no-second-opinion` skips a trivial one.

Every comment asks something, in [Conventional Comments](https://conventionalcomments.org/) form, `label (blocking/non-blocking): subject`:

- `suggestion`: a change, to the code or the PR description.
- `question`: missing context.
- `issue`: a substantiated defect.

Never a `note`: behaviour worth knowing goes in the hunk's explanation, and expected or deferred work in Review details. Anchor to the exact hunk, side and line range. Point first, short sentences, no quotas.

A defect leads with what the user sees: the problem, steps with real screen labels and the data needed, then expected and actual. Add a cause only when the steps don't make it obvious. Separate what you saw from what you infer.

### Evidence first

A finding (any severity, P0 to P3) and every comment that says the code fails, blocking or not, show it failing before you post them. Only a question, which asks for what you can't know, or a suggestion that claims no failure (a clearer name, a simpler shape) goes without evidence.

**Reach it the way it would really happen.** Start from a state the app can get into on its own: what a customer, an operator or a job does, on data the app's own rules allow. Then take the steps your comment gives, through the same way in: when they say "double-click Continue", double-click Continue and show what happened. Code that calls what sits underneath, or forces the timing with threads, barriers or sleeps, shows only what would follow if the trigger happened, not that it does: show the trigger itself first (two requests really leave the browser, the job really runs twice), or it is not reproduced. A failure you only reach by forcing a record past its validations, faking a service into an impossible answer, or imagining a volume the project doesn't have is not a defect of this change: don't post it. Assume a company of real but moderate size: customers and data that grow, not hyperscale. A repository's `REVIEW.md` or `CLAUDE.md` that says otherwise wins. Scale never excuses broken access control, exposed credentials, wrong money or lost data: those stay blocking whenever they can happen.

Then show it where the failure shows, never a step further from it:

1. **What a person sees** (a page, a form, an email, a PDF or export the app shows): reproduce it in a real browser on the running app, as they would (the browser in [screenshots.md](screenshots.md), never the review's tab). Open an email where the app shows mail in development (its mailer previews or letter opener), not built from the console. The steps your comment gives are the ones you took there, in order, with the URLs and data you used. Attach annotated screenshots to the comment (`"comment_id"`): outline what goes wrong and label it, as a guide screenshot is outlined; a difference between two screens gets one of each. Console output, a renderer called from code, or `curl` and `grep` of the HTML don't show what a screen shows.
2. **What a client calls** (an API, a webhook, an endpoint another app uses): send the real request to the running app as that client does, with its authentication, and show the request and the response trimmed to what fails.
3. **What no screen or request shows** (a job, a callback, a calculation): the smallest failing test, run with the repo's own command for that one file, then deleted, so the checkout is as it was. Else a reproduction in the app's console or a script (a Rails runner, a node one-off) that enters where the steps do (the job, the command), on records you made for it; remove them after. Never change data you didn't make, never a shared or production environment.

End the body with `**Evidence**`, the proof itself so the reader can check it or run it again: the annotated screenshots; the request and its response; or the test or script in a short fenced block, the command, and the output trimmed to the lines that fail. Never just "it failed".

Rare is not unreachable: an operator changing a setting while a customer is mid-checkout is two tabs, so take them. A failure on a screen you couldn't reach in the browser (no browser, or a state you couldn't get it into) isn't reproduced. What you still couldn't reproduce isn't posted, not even as a non-blocking `suggestion` or a `question`: you don't know it fails, and a comment built on a guess costs the reader more than it saves. Say in Review details what you tried. When the evidence shows the code is right, drop the comment.

## Rank the risk

Score every changed file 0–100 (likelihood × impact) against these tags, from the code and the codebase around it, never from your comment count:

- **security**: auth bypassed or widened, params into queries or `permit`, raw SQL, `html_safe`, redirects from input, uploads, secrets, tokens, CORS.
- **data-volume**: tables that grow with usage (messages, events, audits, anything per customer or day; check the schema), with unbounded queries, N+1s, a missing `limit` or index, or work moved into a request.
- **schema**: migrations that lock or rewrite large tables, change types or nullability, backfill, or drop what's still read.
- **money**: prices, charges, invoices, refunds, payouts, discounts, taxes, rounding.
- **background**: jobs, retries, side-effect callbacks, ordering, concurrency, idempotency.
- **contract**: what outside code depends on: API payloads, webhooks, customer emails, exports, URLs, events.
- **shared-code**: code other areas call; name its most important caller.
- **user-facing**: a change that could confuse, block or mislead customers or staff.

List the files at 35 or more (MEDIUM), at most twelve, riskiest first. Give each a `title` (what's at risk, at most 60 characters: "Consent check can email opted-out contacts") and a one-sentence `reason` a reviewer can check, plus `line` when one line carries it. Post with `dcr risk-ranking --repo <root> --name <slug> --file <ranking.json>`, or `--none '<why>'` when nothing reaches MEDIUM.

## Findings and Review details

- Findings are P0–P3, each with trigger, consequence, hunk, confidence, and a direction only when useful. Separate new defects from existing design.
- Effort is 1–5 with a reason, never a time.
- Review details hold real validation outcomes, the limits that affect confidence, coverage, and the issues and PRs you read. Related PRs, labels or reviewers only when they change a decision; suggest, never assign or post.
