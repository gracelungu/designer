# Import repository

One flow from a repo folder to live, editable components on the canvas, and back to the repo as a pull request.

1. **Projects / Import repository** (file menu, or the Assets panel when no project is open). Recent projects are listed; a repo whose relay is ready opens straight away.
2. **Claude sets up the relay.** The local Claude Code reads the repo (read-only) with the `project-component-discovery` skill and returns how each component mounts: export, props, preview fixtures, styles, aliases, and a custom renderer when needed. Designer saves this in the repo as `.designer/components.json`. The next open, and every teammate who pulls, uses it without a new scan. **Rescan** refreshes it.
3. **Components on the canvas.** Picked groups are laid out on a **Components** page, each one rendered live from the real source in an isolated frame. Selecting one shows its props in the Style panel (no Code view needed); **Add variant** places a copy with its own props next to it.
4. **Branches** (left rail): the current branch, a two-step *Send to repository* (Claude turns canvas edits into a code change you review, then *Create pull request* commits it on a branch and pushes it), and every branch here and on origin with ahead/behind against main and its pull request (via `gh`). Switch, merge, new branch, Get latest.

Built on existing pieces: `componentCatalog.ts` (scan), `componentPreview.ts` (isolated renders), `sync.ts` (canvas → code), `share.ts` (branch + PR), `versions.ts` (switch/create/merge).

![Projects](import-repository/1-projects.png)
![Relay](import-repository/3-relay.png)
![Place](import-repository/4-place.png)
![Components page](import-repository/5-components-page.png)
![Props](import-repository/6-props.png)
![Branches](import-repository/7-branches.png)
