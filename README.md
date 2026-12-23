# Dynamic Code Reviews

A code review you read in your browser while an AI agent reviews alongside you.

Ask your coding agent to review your uncommitted changes, a commit or a pull request. Within a
minute or two the review opens in your browser, with every changed file in a sensible reading
order. While you read, the agent leaves review comments beside the code and tells you when one
arrives. When it has finished, the full walkthrough (explanations, findings, test results) replaces
the outline. Your progress and comments carry over. You reply to the agent from the page; it answers
there.

It works for any language. Small Ruby helpers collect the diff and render the page; the agent writes
the review. Reviews are saved in your repository (`.reviews/`, git-ignored) as self-contained HTML
files that open offline.

## What a review gives you

- **Read first, comments as they come.** The review opens before the agent has read the code. Its
  comments appear in the code and on the Overview as it writes them, with a notice wherever you are.
  Your browser comes to the front on the review tab when it is ready.
- **A walkthrough grouped by behaviour**, not by folder, with a reading order and a note on each
  changed range. Read file by file or step by step, in unified or split view, light or dark.
- **A conversation with your agent.** Comment on any line and choose Ask agent. The agent replies in
  the page; it explains and suggests, and never changes your code from the review.
- **Straight to the PR.** On a pull request review, Comment on GitHub copies a comment and opens its
  lines in the PR's Files changed tab, ready to paste. Nothing is posted for you.
- **Your teammates' GitHub comments, answered.** When you come back to a pull request's review, the
  comments people left on GitHub since are in it: on their lines, with their name and avatar, and
  replies in their thread. Your agent reads each person's review as one message and answers every
  comment in its thread; adversaries already in a conversation answer a reply too. Nothing goes to
  GitHub until you send it, and your answer to a teammate goes under their comment.
- **Publish when you are done.** The header's last button counts down what is left: the files that
  need you (those JevMyPR says need a person; it marks the others reviewed for you), the open
  comments, and the code being the pull request's as pushed. Then it posts a short report to the
  pull request, a few lines of counts and outcomes and never what anyone wrote, and marks the
  reviewed commit with a `dynamic-code-reviews` check. Publishing again updates the same comment.
- **Template previews.** For a changed Rails view or ViewComponent, ask for a preview: the agent draws
  it from the code with the app's real stylesheet, then checks it before handing it over. Show it at
  phone, tablet or desktop width, wrapped to its content or fitted to the screen.
- **Your running app inside the review** (when the agent finds it): use it, comment on any element,
  record a clip, or press Start QA review and the agent records the flows behind its comments.
- **On your other devices**, with Tailscale: open the same live review from your phone or a laptop in
  a remote session. See [Open reviews from your other devices](#open-reviews-from-your-other-devices).
- **Branch, Not committed, Last update.** The list reads the whole change (the pull request's, on a pull request), what a checkout has not committed yet, or, behind the clock icon, only what the last update changed, with the comments it outdated. Each keeps the walkthrough's groups and steps, showing only their files in it. After an update the page opens on Last update.
- **Fix this, Apply this, Answer.** A comment your agent wrote leads with what you would do about it: fix an issue, apply a suggestion, answer a question (and have the agent act on your answer). The agent changes the code in your checkout, and the next revision shows that change alone: a review of a pull request goes on to follow your checkout, and one behind your code is updated first, without asking. Then it says what it did, and your adversaries check it on their own. Press it on as many comments as you like: they queue, and the agent does them one at a time, each as its own revision. Resolving a queued comment takes it out, and so does a fix that already dealt with it.
- **History.** Each change to the code saves a revision; a follow-up review reuses the explanations of code that did
  not change.

## Install

Clone this repository into your agent's skill folder, under the name `dynamic-code-reviews`. Keep the
whole folder together; there is no installer, package manager or build step. The repository is
public: `gh repo clone` needs `gh auth login`, and `git clone
https://github.com/romerramos/dynamic-code-reviews.git <folder>` works without an account.

| Agent | Command |
| --- | --- |
| Claude Code | `gh repo clone romerramos/dynamic-code-reviews ~/.claude/skills/dynamic-code-reviews` |
| Codex | `gh repo clone romerramos/dynamic-code-reviews ~/.agents/skills/dynamic-code-reviews` |
| OpenCode | `gh repo clone romerramos/dynamic-code-reviews ~/.config/opencode/skills/dynamic-code-reviews` |

Create the parent folder first if it does not exist (`mkdir -p ~/.claude/skills`). Install it once:
OpenCode also finds the Claude Code and Codex locations, so one clone can serve several agents. Restart
the agent if the skill does not appear. For a single project, use the project's own folder instead
(`.claude/skills/`, `.agents/skills/` or `.opencode/skills/`).

### Browser for QA

In T3 Code the agent records QA in T3's own browser and needs nothing more. Elsewhere it uses browse.

In T3 Code the review opens beside the thread in embedded mode (`?embed`): one bar on top to switch
between Guide and Files and to pick which changes (Not committed first), a unified diff, and T3's own
light or dark (`?mode=system`). Add `?embed` to a review's address to read it that way in any narrow panel.

Optional, and recommended. [anomalyco/browse](https://github.com/anomalyco/browse) (an extension and a command, from the
makers of OpenCode) lets the agent drive your own Chrome, signed in as you, from any agent app (Claude Code, Codex,
OpenCode, Cursor, T3 Code and others). It is the most reliable way for the agent to open the review,
record a QA review and take full-size screenshots, more so than Claude in Chrome or computer use. The
agent can use its `browse` command from the shell straight away, so nothing needs a restart.

1. Add its extension to Chrome from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg)
   (`browse extension` prints the link).
2. Install the command: `curl -fsSL https://opencode.ai/browse/install | bash` (Windows:
   `irm https://opencode.ai/browse/install.ps1 | iex`; or `npm install -g @opencode/browse`).
3. Add it to your agents and connect the extension: `browse install` (or `browse install -a claude`
   for one agent; `browse pair` connects another browser).
4. Check: `browse status` says it is connected.

When it is not ready, Start QA review says what is missing and offers **Install anomalyco/browse**, which
asks your agent to do steps 2 and 3 and opens the Web Store page for step 1. Then press Start QA review
again: the agent records the app in a tab of its own, so there is nothing to share or approve.

**Agents installing this skill:** mention anomalyco/browse once, by that name, and ask before running anything; it changes the
person's agent configuration.

### Browser for screenshots

While you read, the agent takes screenshots of the running app as evidence. It needs a browser it
drives that saves full-size images: browse (`browse screenshot --output`), Chrome DevTools MCP or
Playwright. Claude in Chrome and computer use only save a shrunken copy, which reads blurry. Without
browse, set up Chrome DevTools MCP. The review never uses ego lite, which is
too slow for it. Set Chrome DevTools MCP up with two flags:

- `--isolated`: each session gets its own throwaway browser, so several sessions can take
  screenshots at once. Without it, the second session finds the browser "already running" and
  cannot take any. The agent signs in with the project's development account each time.
- `--headless`: the browser stays off your screen.

**Agents installing this skill:** this changes the person's agent configuration, so ask them first,
showing the command. Replace any existing `chrome-devtools` server; keep its other flags if it has
any. Then tell them to restart the agent.

| Agent | Command |
| --- | --- |
| Claude Code | `claude mcp remove chrome-devtools -s user; claude mcp add -s user chrome-devtools -- npx -y chrome-devtools-mcp@latest --isolated --headless` |
| Codex | `codex mcp remove chrome-devtools; codex mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --isolated --headless` |
| Others | Add `npx -y chrome-devtools-mcp@latest --isolated --headless` as a local (stdio) MCP server named `chrome-devtools`. |

The remove command fails harmlessly when there is no such server yet. Needs Node.js 18+ and Chrome.

**Update:** `git -C ~/.claude/skills/dynamic-code-reviews pull --ff-only` (use your install path). A
copy that is not a Git clone is updated by replacing the folder with a fresh copy of this repository;
keep `.reviews/` if the folder has one.

**Remove:** move the folder out of the skill directory and restart the agent. Reviews already saved in
your projects keep working.

### Requirements

| What | Needed for |
| --- | --- |
| Ruby 3.1+ and Git on `PATH` | Everything. Ruby's standard library only, no gems. |
| A browser | Reading the review. Chrome, Edge, Brave, Arc, Firefox or Safari. |
| A browser tool for the agent: your agent app's own browser when it can record (T3 Code), else browse, or else Claude in Chrome or computer use | Opening the review in a tab the agent can also use, and recording QA in a tab of its own. Optional. QA video needs browse, or T3 Code's own browser; Claude in Chrome and computer use take stills only. See [Browser for QA](#browser-for-qa). |
| browse, Chrome DevTools MCP with `--isolated --headless`, or Playwright | Screenshots of the running app as evidence. See [Browser for screenshots](#browser-for-screenshots). |
| macOS, or Linux with Hyprland (Omarchy), Sway or X11 (`wmctrl` or `xdotool`) | Bringing the browser to the front when the review opens and when it is ready (`dcr focus`). Elsewhere the agent tells you which tab. In T3 Code the review opens in T3's browser beside the thread, so nothing is raised. |
| Tailscale | Optional. Opening reviews from your other devices. |
| `gh`, or a GitHub or Linear connector | Optional. Reviewing a pull request with its real base and linked issues. |
| `gh`, signed in | Optional. Posting comments and reviews to the pull request from the review page. Without it, Comment on GitHub copies the comment and opens its lines. |
| Node.js 18+ | Chrome DevTools MCP (screenshots), and the maintainer checks below. |
| Universal Ctags | Optional. Clicking a name in the code to go to where it is defined, in any file of the review. Run `bin/dcr setup` once to download a pinned build for macOS, Linux or Windows into `tools/ctags`, or install it yourself (`brew install universal-ctags`). Without it there are no links. |

No npm, Docker, database, API key or network connection is needed to collect and render a review.

## Use it

Ask your agent in plain words:

```text
/dynamic-code-reviews review my uncommitted changes
/dynamic-code-reviews review this PR
/dynamic-code-reviews review the last commit
/dynamic-code-reviews review the critical parts of this repo
Continue the task-export review with my latest changes.
```

With no scope it reviews your uncommitted changes, or the open pull request of the current branch
when the working tree is clean. For an app with no change to review (a vibe-coded app on `main`),
ask for the critical parts: the agent picks the files for sign-in and users, regulated data, secrets
and security, and payments (about 20, never the whole app), shows you the list with a reason for each,
and reviews them whole once you approve it. You do not need to run any command yourself: the skill collects,
serves, opens and answers. When you are done, press **Finish review** in the page; ask the agent to
close the review when you no longer need it.

**Choose how it reviews.** What the agent looks for comes from a *review lens*, chosen in a served
review's Settings under **Review lens** (or `dcr lens use <id>`); the agent reads it when it starts a review.
The default follows the agent. In Claude Code it is **Claude Code Review**: Claude Code's own `/code-review`
finds and verifies the bugs, at the level chosen beside it (`high` unless you pick another; `dcr lens level <level>`),
and each later revision is checked only for what it changed. Elsewhere it is **Dynamic Code Reviews**: this
skill's own calibration with the best of the others. The others are other authors' review skills, used as they wrote them: **Addy Osmani** (five axes, with the
structural fix), **Matt Pocock** (the repository's standards and the issue, kept apart), **Superpowers**
(a senior reviewer against the plan) and **pstack** by poteto (what the change breaks beyond the diff,
against pstack's principles). Whichever you pick, comments, the walkthrough and the page stay the same.

## Open reviews from your other devices

If [Tailscale](https://tailscale.com) is installed and running on the computer that runs the review,
the review is also shared on your tailnet. Nothing to configure per project.

**What you get.** The agent's message says where the review is, twice: when it first opens and when
it is finished. Next to the usual local address there is a tailnet one:

```text
On this computer: http://127.0.0.1:52318/#overview
On your tailnet:  https://my-laptop.tail1234.ts.net:52318/#overview
```

Open the tailnet address on your phone, tablet or another computer on your tailnet and you get the
same live review: the agent's comments arriving, Send to agent and replies, previews. The running app
inside the review works too, through the review itself, so your phone never needs to reach the app
directly (a plain `localhost:3000` app works the same as one behind a proxy). Sign in to the app once
there: the tailnet address keeps its own cookies.

This is what makes remote sessions work: when you drive the computer from elsewhere (for example from
Herdr on your phone), the browser on that computer is out of sight, but the agent's message with the
tailnet link is in front of you.

**How it works.** The review server listens only on `127.0.0.1`. The skill starts it with `--share`,
which asks Tailscale Serve to publish that port on your tailnet over HTTPS, and does the same for the
app proxy. When the server stops, it removes those Serve entries again.

**Who can open it.** Only devices on your tailnet can reach it; it is never on the public internet
(it does not use Tailscale Funnel). On a shared company tailnet, colleagues could reach the address, so
the review also checks who is asking: Tailscale adds the visitor's login to every request, and the
review answers only your own login. Ask the agent to share a review with a colleague and it adds
their login (`--share-with`).

**What you need.**

- Tailscale installed, logged in and running on the computer that runs the review. A machine running
  Tailscale as a server works without prompts.
- MagicDNS and HTTPS certificates turned on for your tailnet: Tailscale admin console, DNS page. On a
  company tailnet an admin may need to do this once.

If any of this is missing, the review simply stays local and the agent says why in one line.

**What does not work remotely.** Recording a clip yourself needs tab sharing, which phone browsers do
not offer; use it from a desktop browser. Start QA review works from anywhere: the agent records on its
own computer. Bringing the window to the front only applies
to the computer itself.

**Without Tailscale.** From another computer with SSH access, forward the two ports the agent's message
shows and open the local address: `ssh -L 52318:127.0.0.1:52318 -L 50186:127.0.0.1:50186 <host>`. Or
read the saved HTML file (`.reviews/<series>/current.html`) anywhere; it works offline but cannot talk
to the agent.

## Workspace names

Apps that make worktrees name the folders their own way (T3 Code's `t3-c6839a9e`), so with several
open it is hard to tell which review is which. A tool that names its workspaces can say so in
`workspace.json` in the checkout's git dir (`git rev-parse --absolute-git-dir`), which git never commits:

```json
{"name": "orion", "app": "https://app.orion.test", "plan": "/path/to/plan.md"}
```

The served review then shows `orion` in its header and tab title, `dcr serve` and `dcr link` print it,
and `dcr serve` shows `app` inside the review when no `--app` is given. `plan` is the tool's plan for the
issue (its parts, the pull requests they go in, which are done), as an absolute path: `dcr context` names
it, and the agent reviews the change as the part of the plan it is. Every field is optional. The
workspace kit's `ws` writes it for its workspaces; without a marker the folder name is shown, as before.

## Stopping reviews

A review keeps its server running in the background so you can come back to it. Ask the agent to close
it, or to close all reviews, and it stops them, together with their tailnet share. The saved HTML stays
readable without a server.

## Output and privacy

Reviews live in the reviewed repository:

```text
.reviews/task-export/
  current.html        # the latest review, opens offline
  index.html          # every revision
  revisions/001.html  # one per diff: saved when the code changes, and saved into for what is added later
  state.json          # your progress and the conversation, while served
```

The helpers add `/.reviews/` to Git's local `info/exclude`; your tracked `.gitignore` is not touched.
"Publish" in the `series` commands means saving a local revision. Only the page's **Publish** and
`dcr report --publish` post anything about a review: one short comment of counts and outcomes, and a
check on the reviewed commit. Neither carries code, comments or anything said in a conversation.

**Share this skill, not your reviews.** A review contains your source code, analysis, repository paths
and commit IDs. Obviously sensitive files are left out, but this is not a secret scanner. Check a
review's content before you send it to anyone.

## For agents: the `dcr` commands

The skill's instructions are in [SKILL.md](SKILL.md); agents follow them, and people do not need these
commands. Everything runs as `<skill>/bin/dcr <command>`, with Ruby 3.1+ (under mise:
`mise exec ruby -- <skill>/bin/dcr ...`). Run a command without arguments for its options.

| Command | What it does |
| --- | --- |
| `context` | What was already said on a pull request and around it, for the agent to read before it reviews: the description, the conversation, review threads (resolved or not), the stack below and above it, the issues it closes, its issue-tracker id and what people mention. Read-only on GitHub, never posted; secrets in it are replaced by a placeholder; one line when there is no pull request. With `--name` the read is kept privately beside the review, for the adversaries (with agent session links removed too), and `--since-last` prints only what changed since it, for a new revision. |
| `collect` | Snapshot uncommitted changes, a commit or a PR range; `--mode repo --scope <files.json>` reads a repository's chosen critical files whole. |
| `critical` | Candidate files for a critical-code review: sign-in and users, regulated data, secrets and security, payments, with the signals each matched (never the matched text). |
| `series start --in-progress` / `series finish` | Open the review from an outline, then save the full review into the same revision. |
| `series prepare` / `series publish` | Continue a saved series incrementally. |
| `screenshot` | Post screenshots of the running app to the review: in the Overview's Seen in the app, or on a comment. A later QA clip of the same thing takes a screenshot's place. |
| `log` | What the agent's commands did to a review, one line each: what ran, what was refused and why, who ran it and with which copy of the skill. |
| `sync` | Update a review to the code as it is now, with no new analysis: comments follow their lines or become outdated. The served page's Update button does the same. A pull request's review is updated from GitHub: `--pull-request` (and Update in the page) takes its head as pushed now; it shows the checkout only when its reviewer asks (`--follow-checkout`, or Update from my checkout behind Update's arrow). A review of the checkout becomes its branch's pull request's once there is one (`--switch-to-pull-request`, or Switch to pull request behind Update's arrow), keeping comments, conversations and progress. |
| `serve [--share] [--app <url>]` | Serve a review live: conversation, previews, the running app, tailnet sharing. `--app` defaults to the app the checkout's workspace marker names (see Workspace names); `--without-app '<why>'` says the change needs no app. |
| `focus` / `link` | Bring the review's browser tab to the front; print its local and tailnet addresses. |
| `comment` | Post a review comment to a review in progress. With `"follows"`, it takes up an outdated comment on the new lines. |
| `reply --outcome` | After the code changed, say what became of a comment: `addressed`, `still-applies` or `not-relevant`. The adversaries then check it on their own, and a review comment they all agree is dealt with resolves itself, even when another comment's fix did it. |
| `wait` / `reply` / `comments` | Receive the reviewer's messages, answer a thread, list threads. |
| `preview submit` / `preview fail` | Answer a template preview request. |
| `record` / `evidence attach` | Record and attach visual QA evidence. |
| `stop [--all]` | Stop a served review and its wait, and remove its tailnet share. |
| `export` | One offline HTML file with the comments, replies and recordings. |
| `lens` | The review lens to read before judging the code, and its files; `list`, `use <id>`, `level <level>` for a delegated lens, and `update [<id>]` for maintainers. |
| `report [--publish]` | What is left before the review can go to its pull request, and the short report it posts, read from the saved review with no page open. `--publish` posts it (one comment, updated in place later) and marks the reviewed commit, only when nothing is left. The page's Publish does the same. |

References: [review JSON](references/report-schema.md), [incremental reviews](references/incremental-reviews.md),
[finding the running app](references/local-app-discovery.md), [template previews](references/previews.md),
[visual QA](references/visual-qa.md).

## Limits

- Syntax highlighting is bundled for Ruby, JavaScript and TypeScript, HTML, CSS, SQL, JSON, YAML and
  shell; other languages show as plain text.
- Template previews are for Rails views and ViewComponents. Drawn previews are approximations made by
  the agent from the code.
- A saved series belongs to its checkout, branch and base. Continuing after rewriting the base needs a
  new series.
- A full PR review needs the real base and head from GitHub; a local comparison is labelled as such.
- It is used on macOS. The helpers use portable Ruby and Git, but Linux and Windows (WSL) have not
  been verified.

## How the code is laid out

- **Pages** come from one place, `lib/dcr/page.rb`, rendered from ERB templates in `assets/`
  (`report.html.erb`, `history.html.erb`). A review page is rendered from its data (the review and
  snapshot it embeds) and the place it opens in: the saved offline file, the served page (seeded
  with saved progress, plus the live panel and the app view) or an export (the conversation baked in).
  That mode decides what the page carries; nothing edits a rendered page afterwards.
- **The server** behind `dcr serve` is `lib/dcr/server.rb`: the socket, the addresses a request may
  arrive on and the token. `lib/dcr/http.rb` is the small HTTP/1.1 it speaks (Ruby ships no server).
  Requests go to two handlers: `ReviewSite` (the review pages, the live API, export and QA requests)
  and `Recorder` (the recorder page, its command queue and uploads). A handler maps a request to a
  response and never touches sockets; `LiveAPI` maps the JSON routes to changes in the series state.
- **Agents** are named on everything they write (`lib/dcr/agents.rb`): who posted a comment and who
  replied. **Adversaries** are agent CLIs the reviewer chooses in Agents. Choose a model and,
  where supported, an effort per provider. These defaults live in `~/.config/dcr/settings.json`.
  Switching the review agent automatically leaves its own default out. To include a second reviewer
  from that provider, add a different model or effort for this review only. **Main** chooses who
  replies in the thread, remembered separately for each review agent. The others give second
  opinions. Remove a provider with **×** and restore it with **Add adversary**, or turn off the
  whole panel without losing your choices.
  While enabled, every eligible adversary checks each new agent comment (including ones in review
  JSON) and each reported outcome in the background (`lib/dcr/second_opinion.rb`). For an older
  comment with no checks, use **Ask** in its thread to start them. A reviewer's
  own question goes to them only when its **+** is ticked. Each answers independently. Once the
  review agent answers, the main adversary compares the answers by letter and says how far each
  agrees with it. Claude, Codex, Grok,
  Gemini, Antigravity (`agy`, through a reading-only agent of its own) and opencode CLIs are asked
  headless and read-only, and may look things up on the web. When the review kept a read of
  its pull request (`dcr context
  --name`), each question also says, in a few lines, what was already said near the comment: its
  file's threads, the stack and what the author planned or deferred, with agent session links and
  secrets removed, since it goes to another company's agent.
- **Review lenses** (`lib/dcr/lenses.rb`, `lenses/`) say what the agent looks for. `lenses/lenses.json`
  lists them; each is a folder with its own adapter, `LENS.md`, which says what to take from the lens and how
  its labels become Conventional Comments. A lens taken from another author keeps that author's files
  unchanged in `upstream/`, with their `LICENSE`, pinned to the commit in the manifest. `dcr lens update`
  fetches them again at their repository's head and pins it; reread each changed lens's `LENS.md` against
  what moved. To add one, add its folder and entry, then run the update. A lens with `delegate` hands the
  judging to the agent's own review skill instead, and its `LENS.md` says how that skill's findings become
  the review's. `default` names a lens per harness (`claude`, from `CLAUDECODE` in the environment) and `*`
  for the rest. The choice is kept in `~/.config/dcr/settings.json` as `reviewLens`, the level as `reviewEffort`.
- **JevMyPR's verdict** (`lib/dcr/jevmypr.rb`) is the strip above a served review: whether the
  change needs a human review, an LLM review or none, with its decision board's confidence and a
  link to the verdict page, and how many files need the reviewer, which opens a list of them. That
  list, also opened from the sidebar's foot, gives JevMyPR's summary and how each member of its
  board (Jev, OpenAI, Gemini) voted. A file's own header says what JevMyPR thinks of it; the sidebar
  only carries the risk word (`CRIT`, `HIGH`, `MED`) on the files the Risk ranking calls out, and
  the tip on that word says both. It comes from [JevMyPR's open
  API](https://github.com/romerramos/jevmypr#open-api), an outside service, so it is on by default,
  and the reviewer can turn it off per repository in Settings (kept in
  `~/.config/dcr/settings.json`). While it is on, the server sends the review's title and every
  changed file's name and patch, once per diff, and keeps the answer in the series' `state.json`.
  When JevMyPR is unreachable or refuses (rate limit, budget, too big), the strip shows its message
  and the review works as usual. Exports never carry it.
- **Themes** are pairs of [daisyUI themes](https://daisyui.com/docs/themes/), `NAME-light` and
  `NAME-dark`, in `assets/themes/NAME.css`; the page sets `data-theme="NAME-light"` and
  `data-mode="light"`. `assets/themes/base.css` is the contract: every colour the app's stylesheets
  read is a token there, derived from daisyUI's variables, so a theme that sets only those already
  covers the whole app, and may pin any token or add rules of its own. The stylesheets hold no
  colours and key on `data-mode`, never on a theme's name. Beyond colour, a theme has `--round`
  (every corner radius is multiplied by it), `--shade` (the colour of drop shadows), the two font
  tokens and `--status-h` (room for a status line); its own fonts are vendored under
  `assets/vendor/fonts/` and embedded in the page. AIda (`aida.css`) is the look the app was drawn
  with; Terminal (`terminal.css`) draws it as a terminal app in JetBrains Mono, in Catppuccin Mocha's
  colours in the dark and Rosé Pine Dawn's in the light, and asks for the matching syntax theme in each
  (`@syntax`, and `@syntax-light` for the mode that differs, in its opening comment). Minimal is the default (`@default`), in the system's light or dark mode. Minimal
  (`minimal.css`) is black, white and grey and shows three things: the list of steps, what is being
  read, and the bar. It hides the header and the toolbar, whose controls are all behind ⌘K. A
  new file in that folder appears in the Theme list under Settings.
- **The bar and ⌘K** (`assets/report.js`). The bar (`#review-bar`) sits under what is being read and
  changes with it: its field asks or comments on the selected lines, the line the keyboard is on,
  the file or the review; its button is the next step (Start reading, Reviewed and next, what is
  left to settle); Back from a definition and a newer push show in it. A theme shows it with
  `.review-bar{display:flex}`. ⌘K (Ctrl K) is in every theme: every command, the steps, the files
  and the lines of code, narrowed as you type.
- **Where a review opens** (`ReviewTools.landing`). On the step, file and scroll position where the
  reader stopped, kept with the review's progress and, for a refresh, in the tab. An address that
  names a step or view goes there.
- **State** lives in the series folder: `manifest.json` and the saved pages for revisions, and
  `state.json` for the reviewer's progress and threads (`lib/dcr/state.rb`). The progress (viewed
  files, resolved comments, notes, the reviewer's own comments) is also kept outside the worktree, in
  `~/.config/dcr/progress/` (`lib/dcr/progress_archive.rb`), so a deleted series folder or a torn-down
  worktree does not lose it; a new revision keeps the viewed files whose diff did not change.
- `scripts/` holds the command-line entry points that `bin/dcr` dispatches to, and the review and
  series logic.

## Maintainer checks

Run focused checks for what you change, from this folder:

```sh
ruby scripts/test_review.rb        # collection, rendering, validation
ruby scripts/test_series.rb        # series, in-progress reviews, increments
ruby scripts/test_critical.rb      # critical-code reviews: the candidates, the chosen files, updates that keep to them
ruby scripts/test_live.rb          # live server state, threads, focus, tailnet sharing
ruby scripts/test_server.rb        # the served page, the recorder's command queue and uploads
ruby scripts/test_themes.rb       # the theme contract: tokens, light and dark for every theme, no stray colours
ruby scripts/test_symbols.rb      # where names are defined, for go to definition (skips without ctags)
ruby scripts/test_second_opinion.rb # adversaries: the panel, model lists, the questions, headless runs (stand-in CLIs)
ruby scripts/test_lenses.rb        # review lenses: files and licenses present, the choice saved, dcr lens
ruby scripts/test_jevmypr.rb       # JevMyPR's verdict: what is sent, on unless turned off, errors and no network (a stand-in service)
ruby scripts/test_github.rb        # posting to the pull request through gh (a stand-in gh, nothing reaches GitHub)
ruby scripts/test_github_inbox.rb  # teammates' GitHub comments taken in, handed to the agent, answered under them
ruby scripts/test_pr_context.rb    # what was already said on a pull request, read before reviewing (a stand-in gh)
ruby scripts/test_publish.rb       # the review's report: what it counts, what it leaves out, publishing it once and in place
ruby scripts/test_live_previews.rb # preview requests, stylesheets, stand-ins
ruby scripts/test_app_proxy.rb     # the running app inside the review
ruby scripts/test_browse.rb        # whether browse can record QA, and the request to install it
ruby scripts/test_workspace.rb     # the workspace marker: its name in the served review, its app for serve
node scripts/test_ui.js            # the review page's own logic
node --check assets/report.js
```

The full list is every `scripts/test_*` file. The Ruby checks create temporary Git repositories with
your existing Git identity; they never touch your projects or a remote. For changes to the page, follow
the browser checks in [the UI guide](references/ui-guidelines.md).

## Bundled libraries

daisyUI, Prism, Lucide and GLightbox are embedded so reviews work offline; versions, sources and
licences are in [assets/vendor/SOURCES.md](assets/vendor/SOURCES.md). Universal Ctags is not in the repository:
`bin/dcr setup` downloads it, and SOURCES.md says which build and under which licence. The review lenses
from other authors are in `lenses/`, each with its own licence and pinned commit (all MIT). The skill's own code has no
distribution licence yet. Inspired by CodeRabbit's walkthroughs and change grouping; no CodeRabbit
account or integration is involved.
