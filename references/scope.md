# Scope, collection and context

Everything before you judge the code: steps 1 and 2 of "Open the review first".

## Scope

- An increment uses its matching series and states its cumulative scope; ask only when the series is ambiguous.
- An explicit commit or PR keeps its scope; never swap it for a series silently. When you offer choices, add the matching series as one.

**Checkout** (`--mode uncommitted`): the whole branch from where it leaves its base, through staged, unstaged and untracked files.
- The collector finds the base (merge base with `origin/HEAD`, else `origin/main` or `origin/master`). For a stacked branch, or a PR into another branch, pass `--base <that branch>` and set `comparison.base_label`.
- The page's **Not committed** tab already shows the uncommitted part. Pass `--base HEAD` only when the user asks for nothing else.
- An edit staged and then undone is absent from the net diff; check `git diff --cached` when the user wants what will be committed.

**Whole PR** (`--mode pr --base <ref> --head <ref>`):
- Read live metadata with the provider CLI or connector and use the real base; never assume main.
- When a stacked PR's parent was rebased, pass `--base <the parent commit the head sits on>` and check the file list matches the PR's.
- Fetch the exact objects without checking out. Pass the URL and title as `comparison.pr_url` and `comparison.pr_title`.
- Without provider access, ask, or offer a clearly labelled local comparison, never called a full PR review.

**One commit** (`--mode commit --commit <sha>`): compared to its parent; a root commit to the empty tree. For a merge, ask which parent.

## Collect

`--brief` prints counts and omitted paths; the snapshot stays outside the project. Query its manifest; don't paste it into context.

The collector omits likely secrets, binaries and huge patches, and shows a rename as a deletion plus an addition: explain a move as one. Don't drop files that look generated. Report coverage accurately. It is not a secret scanner: never copy a secret into a report.

Read each hunk once, then its function and the callers and tests you need. Use focused `rg`, never repo dumps. A small change needs one pass; concurrency, tenancy, external I/O and migrations need their failure paths traced. Never install dependencies or run broad suites to decorate a report.

List the files you relied on as repo-relative `context_paths`. A changed one stops an increment from reusing an explanation.

## What was already said

`dcr context --repo <root> --name <slug>` (add `--pr <url>` for a PR you aren't on) prints the description, conversation, threads, stack, linked and mentioned issues and PRs. It stays private, and the adversaries read it too.

- Read a stacked or mentioned PR that may own a point with `dcr context --pr <its url>`.
- With an issue-tracker connector, read the PR's issue with its comments and relations: titles first, then the ones that touch the change. Without one, skip it silently.
- When the branch names an issue (`feat/ENG-1185/...`) and a Linear connector finds it, put its page in `issue`, so the key above the title links to it: `{"issue": {"key": "ENG-1185", "url": "<the issue's url as Linear gives it>"}}`. Never build the address yourself; without a Linear connector, leave it out.
- Read the local agent instructions: `AGENTS.local.md`, `CLAUDE.local.md`, `AGENTS.md` and what they point to.
- Keep the lookup to the change's issue, its relations and a few history lookups; never scan the backlog.

Before each comment, check it against what was said:
- Already answered, deferred or owned elsewhere: leave it out, or say where it's handled in the code's explanation ("deferred to #12168"). Ask a `question` only when that answer doesn't hold here.
- Already raised in an open thread: don't raise it again.

Never post the context. Name what you read in Review details, and judge each linked issue met, partial, unmet or unknown for the part this change takes on.

## Where the work is

- **Work in progress** (no PR yet): is it sound, heading where the issue goes, not making a later part harder? Unbuilt parts are no comment, only "Not in this change yet: …" in Review details.
- **Pull request**: its title, description and stack say what it takes on; a claim the code doesn't meet is an `issue`. Parts of the issue it doesn't claim aren't missing.
- **Fixing after review**: the earlier threads are the checklist. Did each fix land, and break nothing near it? Don't reopen settled design.

`Plan: <path>` from `dcr context` names the workspace's plan. Name this change's part in `stage.part`, in the plan's words ("Slice 2 of 3: the fee window"), and set `stage.after_review` for fixes after review. A change that drifts from its plan is fine; ask only when it needs the reviewer's decision. Never ask for a plan.

When the change does much more or less than it says and nothing explains it, ask a non-blocking `question`: what you expected, what you see.
