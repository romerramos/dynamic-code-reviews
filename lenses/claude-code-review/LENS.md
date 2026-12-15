# Claude Code Review lens

The default in Claude Code. It hands the judging to Claude Code's own `/code-review` skill, the one Anthropic tunes on the bugs behind real incidents: finder agents look for problems, verifier agents keep only those they agree are real, and each is marked a new bug, a nit, or one already there before this change. This skill keeps everything else: the walkthrough, its notes, Rank the risk, screenshots and the page.

This lens overrides SKILL.md's "review alone": the skill's own finders and verifiers are the point. It needs the `code-review` skill; outside Claude Code, or when it is not listed, use `dcr lens use dynamic` and say so in Review details.

## Run it once, early

Right after the page is open (step 4), before you comment, invoke the `code-review` skill with the level `dcr lens` printed and the exact range this review covers:

- `args`: `<level> <target>`, then the range in words on the next line, so nothing is guessed: `Review base <base sha> to head <head sha>` and `, plus the uncommitted changes` for a checkout.
- `<target>`: the PR number for a review of the PR as pushed; leave it out for a checkout (its current diff) or one commit.
- Never `--comment` or `--fix`: this skill posts the comments, and the reader's Apply this makes the changes.

Follow it to its end, ReportFindings included. Its findings stay in your context; drop any outside the collected files.

## Its findings become the review's

Add none of your own. Your walkthrough may still ask a `question` where the code's intent is unclear, but no `issue` or `suggestion` that the skill did not report.

| `/code-review` | Here |
|---|---|
| important | a finding (P1; P0 when its failure scenario loses data, money or access in production) and an `issue (blocking)` comment, linked by `comment_id` |
| pre_existing | an `issue (non-blocking)` comment whose subject starts "Already there:"; not a finding of this change |
| nit | a `suggestion (non-blocking)` comment |
| CONFIRMED / PLAUSIBLE | the finding's confidence: high / medium |
| failure_scenario | the comment's body: what the user does and sees, then the cause |

Rewrite each in this skill's voice (SKILL.md, walkthrough.md), but keep its claim, its line and its failure scenario: never soften or extend them. Before posting any one that says the code fails, show its failure scenario happening the way it would really happen, from the trigger it names and where it shows: a screen in a real browser, an API by a real request ("Evidence first" in walkthrough.md); the skill's verifiers reasoned about it, the evidence proves it. One you can't reproduce, can reach only from a state the app never gets into, or the evidence disproves is dropped, not softened into a suggestion; say which and what you tried in Review details. When it reports the same defect in several places, write one comment on the first that names every other line, so one fix covers all of them. Place each comment when your reading order reaches its line.

## Each later revision: only what changed

An increment runs the skill again on that increment alone, base the previous revision's head and head the new one, so a fix is checked and the code that has not moved is not reviewed round after round. Its findings are the increment's new findings. A previous finding on code that did not change stays open as it was; one whose code changed is resolved unless the skill reports it again.

In Review details, say the lens and the level it ran at.
