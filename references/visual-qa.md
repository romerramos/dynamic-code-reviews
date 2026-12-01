## Fast report and optional visual evidence (from SKILL.md)

The reviewer reads from the start (see "Open the review first"). Finish the code
review without waiting for browser setup, video, or template examples. A
visual finding still needs the evidence required to support its claim: use the
smallest decisive browser check and attach a readable still when the behavior is
visible in one state (`dcr screenshot` with the comment's id, see "Open the review first"). Capture a short video when timing, motion, or a sequence of
states is essential, or when the user requests video. Full template previews and
demonstration videos are optional enrichments; run them when the user requests
them, without a prerequisite question. A review with no optional media remains a
complete review. Do not set a pending QA status for work that was not requested or
planned.

For UI work requiring a browser, discover the local app and access path yourself
using [local app discovery](local-app-discovery.md). A supplied URL or
session takes priority. Ask one precise question only when multiple plausible
servers or an unresolved access boundary remain after inspection. Never ask the
user for a URL or test login before trying the project's documented setup,
running processes, routes, fixtures and safe development data.

For a plain review request, finish after `dcr series finish` and the normal report check.
Do not start the recorder or create preview examples; serving the review and listening with `dcr wait` is the normal hand-over (see Live review), not an optional request.
If the user also requested QA or previews, finish the code review first and
continue with those additions in the same turn. The Overview always offers a quiet **Visual evidence** line with **Copy video QA
prompt**. Changed templates offer **Preview this template** (served: asks you directly, see "Template previews through the live connection") or **Select for preview** (offline: collects a prompt to copy); the header **Previews**
list shows every template's state: Ready (rendered, with a New mark until opened),
Requested (copied, waiting for your agent to save them), Selected, and Not previewed.
Copying the prompt moves the selection to Requested, so the selection count returns
to zero. These controls work offline and only prepare text for the developer to
paste into a coding agent. Keep previews and QA separate; copying does not start work.

When the user pastes a visual prompt, continue the saved series. Read its latest
revision, verify the requested snapshot and checkout, and generate only the
requested additions. Preserve existing findings and evidence. If the code has
changed, review the delta before attaching new evidence. Batch finished additions
into one revision; skip a full code re-review when the snapshot is unchanged.

For QA requests, read [visual QA](visual-qa.md). The copied QA prompt
requests video. Choose the checks yourself from findings and changed user flows;
the developer does not need to write a QA plan. Link finding evidence to its
comment and keep other relevant walkthrough/flow checks compact. Honor an
explicit request for a different medium. Video uses the existing [tab recorder](tab-capture.md) and the
harness's visible computer-use pointer. Prepare the app, access and controllable
tab before opening the recorder; sharing needs no typed confirmation. Capture
the actual flow directly. No routine cursor probe, rehearsal video, synthetic
cursor, or per-session capability audit. Investigate recording only when the
requested capture actually fails. After attaching the batch, open the completed standalone report, then stop the helper.

For template previews, read [previews](previews.md). Validate the
selected files against the snapshot, render them in rolled-back savepoints and
attach with `dcr series previews --targeted`. Reuse project examples and assets.
Validate output and expected content before publication; use browser inspection
only to resolve a concrete rendering uncertainty, not to polish every example.

When both are requested together, use `dcr series enrich --targeted` with a JSON
object containing `qa` and `previews`. A full preview pass omits `--targeted` and
retains the full coverage gate. Publish one completed enhancement revision;
avoid pending and cosmetic correction revisions. Update validation statements
when new evidence changes them, and reassess findings only when warranted.

# Report-first visual evidence

Use only when the diff suggests a specific visual state or user interaction worth
checking: clipping, layout, validation, focus, navigation, loading, or error states.
Backend-only work needs no decorative browser captures. Choose a few high-value
states and a short flow; avoid exhaustive screenshots or full-session recordings.

The Copy video QA prompt button copies a complete request. Derive the QA plan from saved
findings, walkthroughs and changed user flows. Attach finding evidence with its
comment_id; every flow is also a line of the Overview's Evidence section. A review may
already hold screenshots from its first round (`dcr screenshot`): give a clip that
shows the same thing that screenshot's id as `screenshot_id`, and it replaces the still.

## Publish first; capture only useful evidence

1. Complete the code review and identify the specific visual behavior, expected
   result and relevant source/comment anchor. For a visible finding, run the
   smallest check that proves or falsifies it. For optional demonstration media,
   publish and link the report immediately; a missing runtime must not hold up
   the code conclusions. Do not create an `awaiting-environment` task merely
   because UI files changed.
2. Discover the app and login path with
   [local-app-discovery.md](local-app-discovery.md). Use a supplied URL/session
   first, then project configuration, listeners, safe HTTP probes, routes,
   fixtures and synthetic development data. Ask only about a specific remaining
   ambiguity or access boundary. Verify the runtime matches the reviewed head;
   otherwise qualify the evidence.
3. Choose the lightest medium that shows the behavior. A sharp PNG is enough for
   a static result. Use a continuous WebM/MP4 clip for timing, transitions or a
   user-requested video. The saved report may be `complete` with a PNG-only flow.
   Use [tab-capture.md](tab-capture.md) for the native recorder when video or
   capture-stream PNGs are needed. A supported browser's original PNG screenshot
   may also serve as static evidence; inspect its saved pixels and dimensions.
4. Prefer one tab: serve the review with `--app <url>` and record in its App view
   (see [tab-capture.md](tab-capture.md)). The reader clicks **Record** and shares the
   review tab itself; only the app pane is recorded. A person's own clips show their
   real pointer. Start QA review does not record here: the agent opens the app in a
   browser tab of its own and records it there (T3 Code's browser, which draws its
   pointer, or browse with `live/qa-pointer.js` drawing it); the QA request gives the
   steps. When the agent records in the App view itself (`dcr record` from the terminal),
   the review draws the agent's pointer and click rings inside the app from the agent's
   real input events, live in the recorded frames; a computer-use tool that moves the
   system pointer shows as it is. Never add or move a cursor after recording. The two-tab flow
   below is the fallback for an app the proxy cannot show.
   For the two-tab flow, prepare access and open the app tab with the
   supported browser before serving the recorder. Identify the tab's actual
   title. The reader clicks **Choose QA tab** and **Share**; `control wait-ready`
   detects sharing without a typed reply. An initial review needs no recorder
   or background wait. The Overview's **Copy QA prompt** starts a later agent
   turn when the developer is ready.
5. Capture the planned state or short flow with safe test data. Record the
   meaningful actions directly, without a routine pointer probe or rehearsal
   video. Use the pointer the harness renders; never synthesize cursor movement
   or click overlays. Inspect the requested evidence once, and investigate only
   an actual failure. Avoid trimming by recording a short clip initially.
   Restore temporary data, including failed setup attempts.
6. Preserve existing flows for the same snapshot when composing the QA update.
   Attach one QA update with the command below. Check the saved report's status,
   media count, embedded data URIs and comment links without printing media data.
   Open the media once in the browser when available. Keep failed flows associated
   with their finding and keep passed flows compact. Finish with `complete`,
   `partial`, `blocked` or `skipped` only for an attempted or explicitly chosen QA
   pass. `complete` means the planned checks finished, not that they passed.

The report remains readable during optional capture. Once evidence is attached,
link `current.html` again; an already-open report needs a reload. A later user
request starts a new agent turn and can enrich the saved review. No local process
silently restarts Codex after handoff.

## Media input and attachment

For a timed flow, save a continuous WebM clip and PNG stills with the bundled
helper in [tab-capture.md](tab-capture.md); recording and encoding happen in the
browser. Attach the short clip as `motion_preview` and its decisive stills as
assets. For static evidence, attach one original PNG and omit `motion_preview`.
Existing GIFs and legacy sequences remain supported for history.

```json
{
  "status": "partial",
  "fingerprint": "<exact snapshot fingerprint>",
  "summary": "Checked the last-row dropdown with a continuous tab recording and native PNG stills.",
  "environment": "Local test app; build SHA verified against the reviewed head; Chrome, 1280 x 800; synthetic account.",
  "flows": [{
    "title": "Last row: assignment menu",
    "journey": ["Templates", "Last row", "Assignment menu"],
    "steps": ["Open templates", "Click the last row's assignment count"],
    "expected": "All menu items remain readable beyond the table boundary.",
    "observed": "The menu clears the footer; a long name requires horizontal scrolling.",
    "result": "failed",
    "comment_id": "wrap-assignment-names",
    "motion_preview": {"path": "menu.webm", "caption": "Open the assignment menu; the long unit-type name extends past the visible boundary."},
    "assets": [
      {"path": "before.png", "caption": "Step 1: the last row is visible above the footer."},
      {"path": "last-row.png", "caption": "Step 2: the long unit-type name extends past its visible width."}
    ]
  }]
}
```

A flow's title is a line of the Overview's Evidence list: a few words, at most 60
characters ("Yearly once offer: start follows move-in"), with the detail in steps,
expected and observed; `dcr evidence attach` and `dcr screenshot` refuse a longer one.
Paths resolve relative to the QA JSON, not the current directory. `comment_id` is
optional; it associates that generated comment with the evidence flow.
Prefer flow comment_id to assign the evidence to one comment, including text-only
flows. Legacy asset associations use the first linked comment as owner. The
owning comment shows one compact preview; its viewer contains media and steps. Keep discussion empty
when the flow already supplies the explanation; use journey and expected/observed
for its concise visible summary. Unmatched failures remain visible; every flow,
passed or failed, is also a line in Evidence. Keep gutter popovers compact. New comments and
changed findings belong in a normal review update, then attach media to that
revision. Use a short factual caption instead of repeating the image in prose.
Text-only copy does not carry image bytes; share the offline report for evidence.

```sh
<skill>/bin/dcr series qa --repo <root> --name <series> \
  --revision <latest-number> --update <scratch>/qa.json
```

The helper checks the expected revision, snapshot, unchanged code/context, media
type and total size; embeds media; saves it into that revision; and refreshes the current
report. PNG/JPEG/WebP/GIF and MP4/WebM are accepted, with a 24 MiB total input budget.
Prefer shorter clips and fewer duplicate stills to stay within the budget;
do not add external media URLs, SVG/HTML images or unbounded full-session video.
The helper does not prove the runtime build identity: record how it was verified,
or state uncertainty and do not present a different build as reviewed-head QA.
Treat all captures as potentially containing sensitive data; use test fixtures,
inspect framing, and exclude credentials or unrelated screens before embedding.

Use `pending` only for an optional capture already agreed and underway. Use
`blocked` for an attempted capture that failed and `skipped` for an explicit user
choice. Omit QA entirely when no visual pass was planned. For a new code revision,
old media is not automatically reused: `prepare` drops it, leaving the evidence
accessible in historical HTML.

## Capability limits

The capture helper is independent of Codex, Claude, Grok, OpenCode and Pi. Each
harness still controls its browser using its own supported tools. Native pointer
rendering is a property of that browser/automation arrangement; it is not
implemented by this skill. Do not promise pointer visibility for an untested harness. Use the actual
requested recording to identify a missing pointer; no extra per-session probe. The helper
uses standard tab-sharing and media recording APIs in desktop Chromium; macOS
is exercised, Linux/Omarchy and Windows Chrome with WSL still need live validation.
See the capture reference for WSL paths and the one-time share interaction.
