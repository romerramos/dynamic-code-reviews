# Show the UI changes

Step 7 of "Open the review first" in SKILL.md. When the change has a UI and the review is served with `--app`, capture the screens it alters in the background while the reviewer reads.

## Tool

Use the screenshot browser from "Which browser to use": browse, Chrome DevTools MCP or Playwright. Each saves full-size files.

Never Claude in Chrome or computer use: their screenshots are the copy shrunk for the model (at most 1456 px wide, `save_to_disk` included), and `dcr screenshot` refuses them.

If Chrome DevTools MCP says its browser is already running, another session holds its profile. Tell the reviewer to set it up with `--isolated` (README, "Browser for screenshots") and use Playwright meanwhile.

## Capture

1. Open the app in a new page of your own, never the review's tab. With browse: `browse navigate <app url>`.
2. Sign in with a development account the project seeds. (browse uses the reviewer's profile, so they may already be signed in.)
3. Set a 1440 × 900 viewport at 2x, never whatever size the window has:
   - browse: `emulate` with `{"width": 1440, "height": 900, "deviceScaleFactor": 2}`
   - Chrome DevTools MCP: `emulate` with `1440x900x2`
   - Playwright: the viewport with `deviceScaleFactor: 2`

   Go narrower only for a change about a narrow layout, and say so in the title.
4. Reach each state (an open menu, an expanded list) with the same tool's clicks. Scroll what changed into view and capture the viewport, not the whole page.
5. Save a PNG:
   - browse: `browse screenshot --tab <id> --scale device --output <file>`
   - Chrome DevTools MCP: `take_screenshot` with a path. It writes only inside the workspace, so move the file out of the project.
   - Playwright: `screenshot` with a path.

Take at most six, the ones that say most. Change nothing in the project and create no data; leave out a screen the existing data can't reach.

## Post

```json
[{"path": "<image file>",
  "title": "<the screen or state, at most 60 characters>",
  "caption": "<one line on what changed in it>",
  "page": "<the app path>",
  "paths": ["<the changed files it shows>"]}]
```

```
<skill>/bin/dcr screenshot --repo <root> --name <slug> --agent <you> --file <screenshots.json>
```

They appear in the Overview's **Seen in the app**, beside the QA recordings, one at a time in a viewer. The title and caption are what the reviewer reads beside each image, so write them to be read.

- **On a comment**: when a comment claims something visible, add `"comment_id": "<its id>"` (`paths` then defaults to its file). At most three per comment. It also shows in Seen in the app, linked, so post each image once.
- **Reuse**: when a comment needs a screen you already captured, post the same file with its id rather than a retake.
- **Replace**: post again under the same `id`.

These show the app as it is now. A screenshot of the screen a group's story is about goes under that group's first step instead, with `"step": "<its title>"` and `"side": "after"`; other before and after pictures in the guide come only on request ("Show me the UI", [previews.md](previews.md)).

## When there is nothing to capture

Give the reason instead: `dcr screenshot --repo <root> --name <slug> --none '<why>'` (no UI here, or no tool that saves full-size images). A change to templates, components, styles or copy has a UI: don't skip this to finish fast.
