# Which browser to use, and settling the app first

Read before you collect or serve a review whose change has a UI.

## The browser

"Your browser tool" in this skill means, in order:

1. **Your host's own browser**, when it can open, act and record: today T3 Code's `preview_*` tools. A host browser that can't record video (the Claude desktop app's) doesn't count.
2. **browse**, which drives the reviewer's own Chrome, signed in as them. Prefer it over Claude in Chrome or computer use, which are much less reliable here. Use its MCP tools (`mcp__browse__*`) or its CLI from the shell, which needs no restart: `browse navigate <url>` prints a tab id, `browse <tool> [value] --tab <id>`, `browse execute --tab <id> --file <script.js>`, `browse tabs`. `browse status --json` is ready when `connected` is true and `nextStep` is null. browse only drives tabs it opened.
3. Claude in Chrome or computer use. They record no video, so a QA review attaches stills and says video needs browse.

Never use ego lite anywhere in a review: it is too slow, takes over the reviewer's screen, and its recordings fail.

## Settle the app, then the browser

QA needs a running app and a browser that records it. Decide in this order, before you collect:

1. **Does the change have a UI?** Look at the changed file names only. None, or the user wants the offline file only: serve with `--without-app '<why>'` and stop here.
2. **Is the app running?** Steps 1–2 of [local app discovery](local-app-discovery.md): a declared URL, the listening processes, one probe each. When it answers, serve with `--app <url>`.
3. **Not running?** Say the change has a UI and the app isn't running, then ask once, without waiting for it:
   - **I'll start it**: take the URL it will have (the workspace marker's `app`, the project's host and port, or ask) and carry on with `--app <url>`. Never poll for it.
   - **Start it for me**, only when the project documents a safe start command: start it in the background, check once, carry on.
   - **Review without QA**: `--without-app 'you chose to review without QA'`.
4. **Can this session record?** Only when there is an app. T3 Code: yes. Otherwise run `browse status --json` once:
   - ready: review here;
   - installed but not ready: pass on its `nextStep` in one line, then review here;
   - not installed: recommend **anomalyco/browse** in one line (it's software, not their browser) and ask before installing, since it changes your agent's configuration. On yes, install it as a BROWSE SETUP REQUEST does. On no, use Claude in Chrome or computer use if this session can call them;
   - nothing at all: move the review to a new session (below).

A session started with the app in its prompt uses that URL and skips steps 2 and 3.

## Moving to a new session

The last resort, so one session owns the review from start to finish.

1. The new session runs in the same checkout with browser access and the request plus the app as its prompt: `claude --chrome 'Use the dynamic-code-reviews skill to review this PR. Serve with --app https://app.myproject.test.'`
2. It must not inherit this session's markers (for Claude Code `CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_MESSAGING_SOCKET`, `CLAUDE_CODE_MESSAGING_TOKEN`, and any id the host adds). Start it yourself with them removed (`env -u CLAUDECODE … claude --chrome '<prompt>'`; list names with `env`, never values) when your harness can open a new session. Otherwise print the command for the reviewer to run. Never assume their terminal or app.
3. Say in one line which you did, then stop working on the review here.
