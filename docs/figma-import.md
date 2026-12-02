# Importing from Figma

Import from Figma (file-name menu) is a browser for your Figma work: **teams → projects → files →
pages → frames**. Pick frames, sections or components (across pages) and Designer puts them on the
canvas as editable layers. It does this itself, from Figma's JSON, and can then ask Claude to link
the layers to coded components.

Designer only reads what you open or pick in this window. Nothing is fetched in the background.

![The open file's pages and frames](figma-import/2-open-file-pages-frames.png)

## Ways in

1. **Designer Bridge, a plugin for Figma** — imports the file you have open in Figma, in the
   desktop app or the browser. Install it once: in the Figma desktop app, *Plugins → Development →
   Import plugin from manifest…* and choose `figma-plugin/manifest.json` (the import window shows
   the path and a Copy button). Run *Designer Bridge* and type the 6-digit pairing code Designer
   shows. The open file appears with all its pages (each page is read when you click it), previews
   of the frames you're looking at, and "Pick my Figma selection".
2. **A Figma account** — paste a personal access token (read access to file content,
   projects/folders, file metadata and current user) to browse your teams' projects and files
   without opening them. Add each team once by its link. A file's pages and frames are read when
   you open it; previews only when you click "Show previews".
3. **Desktop selection (MCP)** — Figma's own desktop MCP server (turned on in Figma's Dev Mode).
   Claude reads the current selection and rebuilds it.

The box at the top takes any Figma link: team, project/folder, file, branch, page or frame. A frame
link opens its page with that frame picked.

## Copy and paste

With Designer Bridge running, copy layers in Figma and paste them on the canvas. Figma's clipboard
holds Figma's own encoded data, which Designer does not decode: it only notices that the paste came
from Figma (`isFigmaClipboard` in `app/src/shared/clipboard.ts`) and asks the plugin for what is
selected in Figma, which is what was just copied (`POST /api/figma/paste`). The layers go through
the same converter as an import and land in the middle of the view.

Fallbacks, in order: the desktop MCP server's pictures of the selection; an SVG or PNG on the
clipboard (Figma's *Copy as SVG* / *Copy as PNG*); a toast with the plugin's setup steps. SVG
markup from any app pastes as layers (`app/src/web/canvas/svgPaste.ts`): rectangles, circles,
ellipses and text become editable shapes, a clipped group becomes a frame (taking its full-size
background rectangle as its fill), and everything else comes in as a picture of just that element.
The markup is sanitised (scripts, event handlers and outside links removed) before it is measured.

## What Figma's API offers (checked December 2026)

| Need | What exists | How Designer uses it |
| --- | --- | --- |
| List my teams / my organization's teams | No endpoint. Figma's docs say team ids can't be obtained programmatically. | Teams are added by link (`figma.com/files/team/<id>/…`, or `figma.com/files/<org>/team/<id>` for an organization's team) and remembered. |
| List a team's projects, a project's files | `GET /v2/teams/:id/folders`, `/v2/folders/:id/files` (Aug 2026), older `/v1/teams/:id/projects`, `/v1/projects/:id/files`. Not available to public OAuth apps. | Uses v2, falls back to v1. Needs a personal access token. |
| A file's pages and frames | `GET /v1/files/:key?depth=2` | When you open a file. |
| Frame previews | `GET /v1/images/:key` | Only when you click "Show previews". |
| Layers for import | `GET /v1/files/:key/nodes`, `/v1/images` (SVG for vector shapes), `/v1/files/:key/images` (image fills) | When you import. |
| The file open in Figma | Plugin API: pages, nodes, `exportAsync({ format: 'JSON_REST_V1' })`, PNG/SVG export, image bytes | Designer Bridge. |

**Rate limits.** Figma's REST and MCP APIs have rate limits that depend on plan and seat (see
developers.figma.com/docs/rest-api/rate-limits and /docs/figma-mcp-server/rate-limits-access).
Designer stays within them: it calls the API only for what you open or import, caches answers for
up to a week, and when Figma answers 429 it stops and shows the wait Figma asks for (from
`Retry-After`, `X-Figma-Plan-Tier` and `X-Figma-Rate-Limit-Type`). It never retries around a limit.

## Privacy and security

- **The token** goes in the macOS Keychain, the Linux Secret Service (`secret-tool`), or Electron's
  safeStorage, whichever the computer has; only without any of them is it a file that only you can
  read. It's never written to `figma-account.json` and never passed on a command line.
- **Cached answers** (`.designer/figma-cache/`) expire after 7 days.
- **Clear Figma data** (Account → Clear Figma data) deletes the token, remembered teams and the cache.
- **The plugin connection** uses a fixed loopback port (`127.0.0.1:4819`, separate from the app's
  own port). Every request must carry the pairing code; requests from web pages (any `Origin` other
  than a plugin's `null`) are refused. "New code" in the setup panel makes a new code and drops the
  paired plugin. The plugin keeps the code in its own `figma.clientStorage`.
- **The plugin** asks for no special permissions: no private plugin API, no user info. Its
  `networkAccess` allows only localhost, and nothing it reads leaves the computer.

## What the converter keeps

Frames, components, instances and sections become frames (fill, stroke, radius per corner, clip,
drop shadow, auto layout direction/gap/padding/alignment, hug/fill/fixed sizing). Text keeps family,
size, weight, colour, alignment, line height, letter spacing, italic. Rectangles, ellipses, lines,
groups. Vectors, stars, polygons and boolean shapes come in as their SVG. Image fills come in as
images. Gradients use their first colour; grid auto layout and absolutely positioned children in
auto layout are simplified, and the import message says so. Frames keep their arrangement from
Figma and land in free space on the canvas.

## Not done yet

- Designer Bridge has not been run inside real Figma from the build environment (no Figma app
  there). Its job protocol and pairing are tested with a stand-in.
- Signing in with Figma (OAuth) instead of a token needs a registered Figma app; Figma's
  projects/folders endpoints don't work for public OAuth apps.
- Variables, styles and component properties are not imported as tokens here; the Tokens tab covers
  variables.
