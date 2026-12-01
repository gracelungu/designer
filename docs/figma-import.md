# Importing from Figma

Import from Figma (file-name menu) is a file browser in Figma's own shape: **teams → projects →
files → pages → frames**. Pick frames, sections or components (across pages) and Designer puts them
on the canvas as editable layers. It does this itself, from Figma's JSON, without a Claude round
trip, and can then ask Claude to link the layers to coded components.

![The open file's pages and frames](figma-import/2-open-file-pages-frames.png)

## What Figma allows (checked December 2026)

| Need | What exists | Consequence |
| --- | --- | --- |
| List my teams / my organization's teams | **No API.** Figma's docs say team ids can't be obtained programmatically. | Teams are added once from a link (`figma.com/files/team/<id>/…`, or an org team `figma.com/files/<org>/team/<id>`) and remembered. Pasting any team or project link adds the team. |
| List a team's projects, a project's files | `GET /v2/teams/:id/folders`, `/v2/folders/:id/files` (Aug 2026, "projects are now folders"), older `/v1/teams/:id/projects`, `/v1/projects/:id/files`. Tier 2. Not usable by *public* OAuth apps. | Uses v2, falls back to v1. Cheap enough to browse freely. Needs a personal access token (or a private OAuth app). |
| A file's pages and frames | `GET /v1/files/:key?depth=2`. **Tier 1.** | One read per file, cached on disk until the file's `last_modified` changes. |
| Frame previews | `GET /v1/images/:key`. Tier 1. | Only on "Show previews" (one read per page), cached a week. |
| Layers for import | `GET /v1/files/:key/nodes`, plus one `/v1/images` call for vector outlines (SVG) and `/v1/files/:key/images` for image fills. | 2 Tier 1 reads + 1 Tier 2 per import. |
| The file open in Figma | Plugin API: every page, node, `exportAsync({ format: 'JSON_REST_V1' })`, PNG/SVG export, image bytes. **No rate limits, every plan, desktop and browser.** | The Designer Bridge plugin (`figma-plugin/`). |
| Figma's MCP servers | Desktop: current selection or a node id in the open file. Remote: by link, needs Figma's OAuth. Both count toward MCP limits. | Kept as "Desktop selection (MCP)": Claude reads and rebuilds the selection. |

**Rate limits since Nov 17 2025** (per user, per minute unless noted):

| | Tier 1 (files, nodes, images) | Tier 2 (projects, files lists) |
| --- | --- | --- |
| View / Collab seat, any plan | **up to 20 a month** | 5 |
| Full / Dev seat, Professional | 10 | 25 |
| Organization | 15 | 50 |
| Enterprise | 20 | 100 |

The free Starter plan is in the "a few calls a month" bucket for both the REST API and the MCP
servers. That is why the plugin is the main path: it's the only way that works at full depth on
every plan. A 429 is shown as a sentence with Figma's own `Retry-After` wait and plan
(`X-Figma-Plan-Tier`, `X-Figma-Rate-Limit-Type`).

Sources: developers.figma.com/docs/rest-api/rate-limits, /scopes, /projects-endpoints,
/folders-endpoints, /oauth-apps, /changelog; /docs/figma-mcp-server/tools-and-prompts and
/rate-limits-access. Team and folder URL shapes checked in Figma's file browser.

## Sources in the picker

1. **Open in Figma (Designer Bridge plugin).** Install once: in the Figma desktop app, *Plugins →
   Development → Import plugin from manifest…* and choose `figma-plugin/manifest.json` (the picker
   shows the path and a Copy button). Run *Designer Bridge* in any file. The open file appears with
   all pages; other pages load on demand; previews are free; "Pick my Figma selection" and the
   plugin's "Send selection to Designer" button work too.
2. **Teams (Figma account).** Paste a personal access token (read scopes for file content,
   projects/folders, file metadata, current user). Add teams by link. Browse projects → files (with
   Figma's thumbnails and last-edited time) → pages → frames. The footer says when an import spends
   API reads. If the file is also open in the plugin, Designer uses the plugin instead.
3. **Desktop selection (MCP).** The earlier flow, unchanged in behaviour.

The box at the top takes any link: team, project/folder, file, branch, page or frame. A frame link
opens its page with that frame already picked.

## How the plugin talks to Designer

The plugin window can only make HTTP requests, so it long-polls Designer on a fixed loopback port
(`127.0.0.1:4819`, separate from the app's random port). It accepts requests only with `Origin:
null` (a plugin iframe), so web pages can't use it, and sends `Access-Control-Allow-Private-Network`
so Chrome lets figma.com in the browser reach localhost. Nothing leaves the computer. Plugin
`networkAccess` lists only `devAllowedDomains` for localhost.

## What the converter keeps

Frames, components, instances and sections become frames (fill, stroke, radius per corner, clip,
drop shadow, auto layout direction/gap/padding/alignment, hug/fill/fixed sizing). Text keeps family,
size, weight, colour, alignment, line height, letter spacing, italic. Rectangles, ellipses, lines,
groups. Vectors, stars, polygons and boolean shapes come in as their SVG. Image fills come in as
images (bytes from the plugin, URLs from the API). Gradients use their first colour; grid auto
layout and absolutely positioned children in auto layout are simplified, and the import toast says
so. Frames keep their arrangement from Figma and land in free space on the canvas.

## Not done yet

- The plugin has not been run inside real Figma from this environment (no Figma desktop app here).
  Its job protocol is tested with a stand-in, and the APIs it calls are the documented ones.
- OAuth sign-in (instead of a token) needs a registered Figma app with a client secret; Figma's
  projects/folders endpoints don't work for *public* OAuth apps at all.
- Variables, styles and component properties are not imported as tokens here; the Tokens tab
  covers variables.
