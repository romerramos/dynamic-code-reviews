# Live review with the reviewer

SKILL.md has the steps. This holds what no command prints. Each request `dcr wait` hands you (QA, browse setup, fix, code update, preview) prints its own rules and exact commands: follow them.

## Serve

`dcr serve --repo <root> --name <series> --share`, as soon as the outline is saved (or after `publish` for an increment).

- `--share` also serves it on the reviewer's tailnet, for their own login only (`--share-with <login>` for a colleague the user names). When Tailscale isn't ready, serve says why in one line: pass it on once. Never use Tailscale Funnel.
- Always pass `--app <url>`, or `--without-app '<why>'`. Without the app there is no Start QA review.

## Keep it running

Run `dcr serve` and `dcr wait` as background commands with the longest timeout the harness allows: 24 hours where it can (`86400000`); Claude Code allows 2 hours (`7200000`). When the harness stops either at its limit, start the same command again at once. The server comes back on the same port and the page reconnects; `dcr wait` loses nothing.

## Open it

Open the printed `#overview` URL (not `/?app`) in a tab your browser tool controls. A tab opened with `open` is one you can't reach.

- **T3 Code**, a checkout with uncommitted changes: `preview_open` with `http://127.0.0.1:<port>/?embed&mode=system#uncommitted`, not just the port. `?embed` fits the side panel and `?mode=system` takes T3's light or dark. Skip `dcr focus`.
- **Everything else** opens in the desktop browser: `browse navigate '<url>'` (keep the tab id), else a Claude in Chrome tab in its group, else `open`.

Then run `dcr focus` once; when it can't raise the tab, tell the reviewer which tab it is. Decide where it opens once; later revisions stay there. Reuse a page this session already serves.

## Updating the review

When the reviewer asks in words for an update, run the command; it then hands you the same CODE UPDATE that the page's **Update** button does:

- a checkout series: `dcr sync`;
- a PR series: `dcr sync --pull-request`;
- a checkout review whose branch now has a PR, when asked: `dcr sync --switch-to-pull-request`;
- a PR series that should show the checkout, only when asked: `dcr sync --follow-checkout`.

When you regroup with `series publish`, plan the groups for the change as it is now. New work that is its own outcome gets its own group; split, merge or rename groups the change has outgrown. The reviewer's progress follows the files. Reassess the whole change only when the reviewer asks for a full review again.

## Fixes asked for from the page

The reviewer can press Fix on several comments at once. `dcr wait` hands them over one at a time: make the change, `dcr sync`, reply, then `dcr wait` again for the next. The click is the reviewer's go-ahead for that change, whoever started this review. An agent that starts a review for someone else should not forbid the code changes the reviewer asks for from the page.

## Other commands

- `dcr stop --repo <root> --name <series>` when the reviewer finishes. Exit code 143 from its tasks is expected. `--all` only when the user asks to close every review.
- `dcr log`: what each command did to the series, or why it was refused. Read it when something is missing from a review.
- `dcr comments [--thread <id>]` lists threads, or one in full. When the reviewer pastes Copy for LLMs, run the command it ends with.
- `dcr export` writes one file with the conversation. The saved `current.html` outlasts the server.
- `dcr report` says what's left before the review can go to its PR. `--publish` posts it, only when the reviewer asks.
