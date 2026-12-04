# Import repository

One flow from a repo folder to live, editable components on the canvas, and back to the repo as a pull request.

1. **Projects / Import repository** (file menu, or the Assets panel when no project is open). Recent projects are listed; a repo whose relay is ready opens straight away.
2. **Storybook or Claude.** When the repo has Storybook stories, Designer asks how its components should render and recommends **Use Storybook**. **Let Claude handle everything** skips Storybook: the local Claude Code works out how every component renders by itself (the relay below), and nothing else is started. A repo without stories goes straight to the next step.
3. **Set up rendering.** With Storybook chosen, Designer reuses a Storybook that is already running for this repo; otherwise it starts the repo's own `storybook` script with its package manager (`npm run storybook -- --ci`, `yarn storybook --ci`, …); if that fails, it starts Storybook's CLI from the repo's dependencies with its own flags (`storybook dev --ci --no-open --port …`). Components with a story render from Storybook. The rest, and any story that won't load, render through the relay. At the same time, **Claude sets up the relay.** The local Claude Code reads the repo (read-only) with the `project-component-discovery` skill and returns how each component mounts: export, props, preview fixtures, styles, aliases, and a custom renderer when needed. Designer saves this in the repo as `.designer/components.json`. The next open, and every teammate who pulls, uses it without a new scan. **Rescan** refreshes it.
4. **Components on the canvas.** As soon as the components are known, Designer runs a **setup check** in the background: it puts one simple component (one with a story when Storybook runs, few required props, a name like Button or Badge) on the Components page under *Setup check*, waits for it to render, and leaves it there. The dialog says whether setup works; if it doesn't, **Send to Claude** hands Claude the error.
   Picked groups are laid out on a **Components** page, each one rendered live from the real source in an isolated frame. Selecting one shows its props in the Style panel (no Code view needed); **Add variant** places a copy with its own props next to it.
   After placing, Designer **checks that every component renders**. A story that fails switches to the relay and is checked again; anything still failing is listed as *There's an error* (the full error is only in the tooltip), and **Send to Claude** hands Claude every error to repair the relay.
   **Errors never show raw.** A component that fails to build or throws while rendering shows *There's an error* on the canvas, in the Library and in its props, with **Send to Claude**, which sends Claude the full error with the component's file. Several that break together share one note.
   **Drag and drop.** Drag a component from the Library's *Components from code* onto the canvas and it lands where it is dropped; clicking it still shows the one already on the canvas.
   **Edit as design** (right-click a live component, Alt+Mod+E, or the button under its props) turns what the component rendered into editable layers (frames, text, images, with fills, borders, corners and shadows), in a frame linked to the component's code. Claude then tidies it: layer names by role, auto layout where the code uses flex or grid, and colors and type mapped to the repo's tokens.
5. **Branches** (left rail): the current branch, a two-step *Send to repository* (Claude turns canvas edits into a code change you review, then *Create pull request* commits it on a branch and pushes it), and every branch here and on origin with ahead/behind against main and its pull request (via `gh`). Switch, merge, new branch, Get latest.

Built on existing pieces: `componentCatalog.ts` (scan), `componentPreview.ts` (isolated renders), `sync.ts` (canvas → code), `share.ts` (branch + PR), `versions.ts` (switch/create/merge).

![Storybook or Claude](import-repository/storybook-or-claude.png)
![Setup check](import-repository/setup-check.png)
![Short error with Send to Claude](import-repository/component-error.png)
![Projects](import-repository/1-projects.png)
![Relay](import-repository/3-relay.png)
![Place](import-repository/4-place.png)
![Components page](import-repository/5-components-page.png)
![Props](import-repository/6-props.png)
![Branches](import-repository/7-branches.png)

![Storybook started](import-repository/storybook-ready.png)
![Render check](import-repository/render-check.png)
![Edit as design](import-repository/edit-as-design.png)
