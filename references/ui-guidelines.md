# UI guide

Read this only when changing the review page itself. A normal review authors JSON and inherits all of this through the renderer. The code (`assets/report.js`, `assets/report.css`, `assets/themes/`, `live/live.js`) is the source of truth for exact labels and sizes; this guide holds the decisions behind them.

## Stack

- One offline HTML file: bundled daisyUI, Prism (themed with `--tok-*`), Lucide SVGs and GLightbox, all embedded. No npm, CDN, font download or runtime icon service; Ruby stdlib helpers only.
- New Lucide icons come from the pinned release into `assets/vendor/lucide/`. 16px, 1.8px stroke, `currentColor`; decorative ones `aria-hidden`. Never Unicode or hand-drawn stand-ins.
- `assets/icon.svg` is the mark (white brackets round a purple dot on near-black), in the header and as favicon. Never regenerate it or use emoji.
- Each theme in `assets/themes/` has a light and a dark palette, built on `base.css`. Use its tokens, never fixed colours.
- **Each theme is its own language**: Minimal plain, AIDA cards, Terminal brackets and rules. A shared CSS change is checked in all three.

## Principles

- **Calm chrome.** Exactly two bars above the code: the header (mark, title with repo and scope, rare actions) and the reading bar (sidebar toggle, pager, agent, Focus, View, Your review). New controls go into an existing home: never a third row or a floating toolbar.
- **Colour means one thing each.** Accent (indigo): where am I, the one primary action in view, with your agent. Amber: yours, not sent. Grey: settled. Red: recording now, or a blocking or failed state. GitHub green: what commits to the PR. Everything else is neutral ink and grey. Segmented controls are a white chip on a grey track, never an accent fill.
- **No box inside a card.** Inside a card, popover or panel, group with spacing, indentation, hairlines and a small heading: no nested borders, fills, side rules or bordered chips.
- **Each thing once.** One action is named once (the open text box hides the footer's control). One Resolve per card. An issue shows once, its finding's severity added to its comment. A failed flow appears once, inside its comment.
- **Quiet over loud.** A revision is one sentence, never a banner. An amber notice is only for something the reader must act on; two on a page means neither is read. Never repeat findings as outcome cards, or add routine assessment sections.
- **Say what's happening.** Every wait shows a spinner and what it waits for ("Posting to GitHub…"); every result says where it went. A request that wasn't taken says why on its card until dismissed, never in a toast, which reads as a bug.
- **Never pretend.** No control without a backend behind it. A saved page drops what needs the server (Ask again, Review lens, posting). A resolved conversation never implies the code is correct.
- **Nothing asks twice.** A fix never asks "are you sure?": the page does what the reader asked.
- **Readable at every width.** Names and paths wrap, never ellipsis; full paths in tooltips and labels. Under 1200px a path keeps one line (`ReviewTools.pathFit`). Nothing overflows a phone.
- **Keyboard and focus.** Every control is operable by keyboard with a visible focus. Dialogs and popovers return focus and suppress review shortcuts while open. Hover is never the only way in.

## Layout

- Desktop sidebar 320–340px, collapsible in place (remembered); a drawer under 1200px. The code takes the rest.
- Split: two equal code columns, real old and new numbers, one row per pair. A narrow screen scrolls it sideways, never stacks the sides.
- Auto layout: unified under 1200px, split above. An explicit choice holds until Auto.
- Tablet: an open sidebar or Your review dims the page, and a tap there closes it. The header never wraps: title, update and one ⋯ menu.
- Phone (650px and under): a one-line header; a bottom tab bar (Menu, Agent, Review) with notices above it and menus opening up from it; Previous and Next in the page; the file header scrolls away; drawers take the screen; a quick swipe changes file.
- **Settings** is a named row at the bottom of the sidebar and holds every preference. The View menu keeps only what's flipped while reading, and ends with All settings. Never put a preference behind an icon alone.
- **Focus** (F, Esc) hides everything but a slim reading bar. It never changes the saved reading mode.

## Reading the diff

- **File by file** (default, with Unified) is one file at a time in the sidebar's exact order: steps' code first, then a quiet Tests divider. A file in several steps is listed once, in the first, and a step left without files is not listed. **Walkthrough** keeps the steps, each with its own part of the file. Both use the same groups; never add a second classification. Reading mode is a stored preference, separate from where you are.
- File by file shows the full captured source with the diff coloured. When full source is missing, label the hunk-only fallback honestly. A historical snapshot never reads today's files.
- A walkthrough step reads as a guide: its summary, why its files belong together, What to check, then each note as a numbered stop on its code. Lines between notes collapse to one quiet row. It ends with files reviewed, Back, and Next step by name.
- The file header has two rows: breadcrumb with the changed-section stepper, then path (selectable, copy), component tabs, preview chip, Viewed, Next file. Viewed never advances by itself.
- Viewed progress is per unique file, shared everywhere. Group completion derives from its files; there is no step checkbox.
- The sidebar stays shallow: a flat file list for the active step. Search (`/`) replaces the steps: name matches first, then matches in the code with their lines. Enter walks the results.
- A changed `*_component.rb` and its `.html.erb` are one component with Ruby and Template tabs, sticky while its diff scrolls. A lone sidecar stays a normal file.
- **All changes** groups full diffs by responsibility (`ReviewTools.category`, corrected by `file_categories`). Design/UI is markup and styles only.
- **Since revision N** lists each changed file's diff between revisions, with the comments that revision outdated.

## Marks in the code

- The diff keeps its own green and red. A comment marks its lines only in the line numbers: amber numbers and a thin amber rule, never a background.
- A note and a comment are each a bare gutter icon on the right side and first line. A resolved comment or praise stays faint and marks nothing. Shift+C hides them all.
- Comments open a bounded popover (about 390px) beside their marker, flipped and clamped to the viewport, closed when the marker scrolls away. Comments sharing a start line share one. Never a full-width row, and never a change in row height.
- With the line cursor, `K` opens the comments on that line and `n`/`N` move between commented lines. A commented line shows its subject dimmed at the end of the line, only in spare room.
- Click a line number (or drag, or shift-click) to comment: the composer opens under the last line. It asks who the comment is for: **Agent** (a question) or **PR comment** (type and blocking). One text box: headline on the first line, detail below.

## Comments and conversations

- A comment card: place, subject, body, evidence, View code, then actions. Types have a name, icon and colour, never colour alone. Blocking is a separate badge.
- Everything for the agent is **one split control**: the agent's mark with the first action, the rest behind ▾ (mark only at 640px and under). On the agent's own comment the first action follows its type: **Fix this** or **Apply this** in one click, **Answer** on a question. Asked while another change runs, it is never refused or disabled: it says **Queued** and takes its turn. The other action is **Reply**: the agent's words are never sent back to it. The reader's own comment offers **Ask agent**.
- The adversaries only give opinions. Their **+** lives in the text box, starts unticked every time, and never appears on a request that changes code. In Agents, one switch controls automatic checks. Show the reviewers for this review with inline model and effort choices. Explain who replies in the thread above the Main radio buttons. Keep removed providers available under Add adversary.
- The text box spans the card under a rule, with its named send button right under it and "⌘ Enter sends".
- A conversation is a plain thread: small avatar, name, relative time, safe Markdown, long answers folded. One line above it says what's happening. An arrived answer announces itself once (toast, New, unread dot, tab count).
- **Outdated comments** leave the Overview for a folded **From earlier revisions** section, one tag each for what became of them. A comment whose code changed ends in a **closing block**: the outcome, the agent's account, then each checker in a few words. Text in the card, only the headline coloured. Not settled offers two choices; settled and agreed resolves itself.
- Resolve collapses a thread and Reopen expands it; that state is local. Editing a personal comment reopens it.

## Overview

A centred column up to 840px: What changed → Seen in the app → risk ranking → review comments → Your comments → Evidence → Resolved.

- **What changed** names the exact comparison, then a short paragraph. On a PR it can switch to the PR description (PR | TL;DR, remembered).
- **Seen in the app** is one quiet pile of the screenshots and recordings that opens the viewer, never a gallery. No placeholder while there are none; the agent's reason when it gave one.
- **Risk ranking** is a quiet card: score bar, level, path, tags, one sentence. Dashed while ranking. In a served review it lives in Try the change.
- **What's waiting** is said the same in the Overview and Your review: "N comments wait on you", or "Nothing is waiting on you." GitHub comments are settled on GitHub and never counted.
- **Evidence** is one line per screenshot or recording, left out when empty.
- Opens on the Overview by default; an explicit URL hash wins.

## Your review

- A right-hand panel: a column from 1500px, a drawer below. One list in the order things were said, every row drawn the same, state as a left stroke (amber unsent, indigo with the agent, grey resolved, yellow or green on GitHub).
- The list never holds reply fields. A row shows a peek; opening it swaps the list for that conversation as a chat, with Back and one pinned reply field.
- The footer has one main action: **Finish your review** while GitHub comments are pending, else **Review and send**, else **Finish with agent**. Export sits beside it.
- **Review and send** lists unsent comments, all ticked, to send or copy.

## GitHub

- A served review with a verified `pr_url` and signed-in `gh` posts itself, pinned to the reviewed commit, on the reader's click, never the agent's.
- One **GitHub** button with two choices: **Add to my GitHub review** (green, ⌘ Enter) and **Comment now**. "Start a review" is never said.
- Tags: yellow Pending review, green On GitHub, red Not posted with the reason. Adding or removing gets no toast: the tag says it.
- An agent's comment never reaches GitHub unread: the button opens a dialog where an agent rewrites it in the reader's voice (How I write, one setting per computer). The reader's own comment goes as written.
- PR comments flow in as `gh-<id>` comments on their lines, credited to the person. Resolved on GitHub moves them to Resolved; resolving here stays here.
- Without `gh`, **Comment on GitHub ↗** copies the comment and opens its lines.

## The running app

- With `--app`, a **Code | App | Previews** switch starts the header actions. The App view covers the page; close or Esc returns.
- **Try the change** is the Overview's side panel: risk ranking, Start QA review, Evidence, Previews, the running app. Pinned when there's room, otherwise a popover from its icon, a sheet on a phone.
- In Comment mode a click picks the control under the pointer and opens a comment box beside it, naming it in words ("Save button").
- **On this app** is Your review's sibling for the app: one row per comment or recording, newest first.
- A QA review shows an accent banner with Stop, and a veil with the agent's progress lines over the app that never takes a click. When it ends, a modal names what was recorded.
- Without browse ready, Start QA review recommends **anomalyco/browse** (always that name, so it reads as software).

## Previews

- One place: the **preview stage**, a large overlay with a rail of templates and a scaled canvas (phone, tablet, desktop, full; Content or Fit). Never a side pane, or a panel in a file card.
- Each template has one state (`ReviewTools.previewLifecycle`): selected, requested, building, ready, failed, not previewed. Served: **Preview this template**; offline: **Select for preview**.
- A ViewComponent's class and template share one preview.

## Media

- Screenshots, View code and evidence open in one GLightbox viewer: media at its real size in a scrollable area, code as the whole hunk with the range highlighted. Videos play inline with controls. Captions are escaped text.
- No autoplay or remote media. Everything is embedded.

## Copying

- **Copy for LLMs**: file, side, revision, numbered snippet, the full comment, in safe fences.
- **Copy for comment**: paste-ready GitHub or Linear text, without source dumps, local state or data URIs.
- A clipboard failure shows selectable text, never a silent failure.

## Gotchas

- daisyUI's menu treats a direct `li > div` as an action and can paint it dark on press. Keep shortcut containers transparent, and check pointer-down and keyboard focus.
- To reach a component, scroll its section allowing for the pane's computed top padding, then focus its sticky header with `preventScroll`. A plain `scrollIntoView` can pin the header over the first toolbar.
- Keep `.side-divider` distinct from daisyUI's `.divider`.
- Emoji names (`:name:`) come from GitHub's list (`lib/dcr/emojis.rb`). The list stays shut inside backticks and after a letter or digit (`10:30`).

## Verifying a UI change

- Check the spot you changed on a real review's data, in each theme it touches, at desktop and phone width. Don't run a full visual matrix.
- Run the focused checks for what you touched: `node --check assets/report.js`, `node scripts/test_ui.js`, `node scripts/test_navigation.js`, `ruby scripts/test_review.rb`, `ruby scripts/test_themes.rb`.
- An open review shows the change only after `dcr series refresh` and a hard reload. A refresh never creates a revision or changes analysis.
- When the browser is blocked, say so; a synthetic fixture doesn't prove the real report was inspected.
