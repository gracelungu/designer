# Canvas editor: what exists and what is next

The canvas follows the interaction model most design tools share (layers on the left, canvas in the
middle, properties on the right, single-key tool shortcuts), with Designer's own look, names and icons.
See [Independent design](independent-design.md) for the rules we follow when adding features.

## Done

| Area | Designer |
| --- | --- |
| Opening | Opens on the canvas. Projects, design-file import and versions live in the file menu. |
| Shell | Left rail (Layers, Library, Claude, Comments), pages and layers, collapsible UI |
| Main menu | File, Edit, View, Object, Text, Arrange, Preferences, Help, with shortcut hints |
| Command menu | Cmd/Ctrl+K: search every command, the component library, or ask Claude |
| Pages | Add, rename, duplicate, delete, switch |
| Components | Create, instances, detach, reset, override tracking, variants |
| Boolean groups, masks | Union, subtract, intersect, exclude (non-destructive); use as mask |
| Rulers, guides, pixel grid, outlines, layout guides | Yes, with snapping |
| Fills | Solid, linear and radial gradient, image; blend modes; selection colours |
| Export | PNG/JPG/SVG at scales, copy as PNG, slices |
| Interactions tab | Connections, flow start, present (instant, dissolve, slide, push) |
| Code view | Shift+D or the Code switch in the dock shows the code side of the selection |
| Style panel | Position, Layout, Appearance, Typography, Fill, Stroke, Effects, Export |
| Tool dock | Mode switch (Design, Draw, Code), tool groups with dropdowns, Comment, Commands |
| Draw mode | Pen, Brush, Pencil, and a selection bar (mask, boolean, group, flip, component) |

## Next

- Vector editing: flatten, outline stroke, real boolean geometry on paths.
- Rich text: mixed styles inside one text layer, lists, text styles.
- Local styles and variables UI (color/text/effect styles, modes).
- Auto layout: wrap, absolute position toggles, min/max sizing.
- Animated transitions between states, and prototype variables.
- Brush presets and stroke styles in Draw mode.
- Find and replace, multi-edit.
- Background blur, layer blur variants, stroke per side.
