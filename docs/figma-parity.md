# Figma feature mapping

Checked against Figma's help docs and a live Figma file (UI3: left rail, pages and layers, bottom toolbar, right panel with Design/Prototype tabs).

## Done in this pass

| Area | Figma | Designer |
|---|---|---|
| Opening | Straight into the file | Opens on the canvas. Projects, Figma import, versions live in the file menu. |
| Shell | Labeled left rail (File, Assets), file name + Drafts, pages, layers, minimize UI | Same layout and positions |
| Main menu | Logo menu with File/Edit/View/Object/Text/Arrange/Preferences/Help | Same, with submenus and shortcut hints |
| Actions | Cmd/Ctrl+K quick actions | Searchable actions menu |
| Pages | Add, rename, duplicate, delete, switch | Pages panel |
| Components | Create (Alt+Cmd+K), instances, detach, reset, purple styling | Yes, with override tracking |
| Variants | Combine as variants, variant property switching | Yes |
| Assets | Search, drag in components | Assets panel |
| Boolean ops | Union, subtract, intersect, exclude (Alt+Shift+U/S/I/E) | Yes (non-destructive groups) |
| Masks | Use as mask | Yes |
| Rulers and guides | Shift+R, drag from rulers | Yes, snapping included |
| Pixel grid, outlines, snap to pixel | Shift+', Cmd+Y | Yes |
| Layout guides | Columns, rows, grid | Yes |
| Fills | Solid, linear and radial gradient, image; blend modes | Yes |
| Selection colors | Section listing all colors in a selection | Yes |
| Export | PNG/JPG/SVG at scales, copy as PNG | Yes |
| Prototype | Tab, connections, flow start, Present | Yes (instant, dissolve, slide, push) |
| Dev Mode | Toggle in toolbar and top right | Switch shows the code inspector |
| Right panel | Position, Layout, Appearance, Typography, Fill, Stroke, Effects, Export | Same order and names |
| Toolbar | Move, Region, Shape, Creation, Type and Code groups with dropdowns; Comment; Actions; mode switcher | Same layout, menus and shortcuts |
| Region tools | Frame, Section, Slice (S) | Yes; a slice exports everything inside its area |
| Type tools | Text, Text on path | Yes (click a shape to run text along it) |
| Code tools | Code (B), Spec (D) | Code opens components from code; Spec drops a spec card |
| Draw mode | Pen, Brush, Pencil as illustration tools; selection bar | Yes (mask, boolean, group, flip, component) |
| Actions | Panel above the toolbar with search and tabs | All / Assets / Claude tabs, keyboard navigation |
| Shortcuts | Large set (see in-app sheet) | About 40 added |

## Not done yet

- Live side-by-side pass for every panel and menu (only the shell and Design panel were compared against live Figma).
- Vector editing: flatten, outline stroke, real boolean geometry on paths.
- Rich text: mixed styles inside one text layer, lists, text styles.
- Local styles and variables UI (color/text/effect styles, modes).
- Auto layout: wrap, absolute position toggles, min/max sizing.
- Smart animate and prototype variables.
- Motion mode (beta in Figma) and the Draw mode's brush presets and stroke styles.
- Plugins & widgets tab in Actions (Designer has a Claude tab instead).
- Slice tool, sections, measurement and annotations.
- Find and replace, multi-edit, plugins and widgets.
- Background blur, layer blur variants, stroke per side.
