# Getting started tour

The first time the canvas is in view, Designer walks through the app: it dims everything but one part at a time
and says what it is for. Ten short steps: the file menu, the panels, the Library, Claude, the canvas, the dock,
the Style panel and Share. **Skip tour** ends it at any step; Esc skips, arrow keys move, and it shows only once.
Replay it from the main menu, **Help and account → Getting started tour**.

It lives in `app/src/web/components/Tour.tsx`; the steps (a CSS selector, a title, a line of text, and what to open
first) are in `App.tsx`. Automated browsers skip it on start so tests drive the app directly.

![Tour](getting-started/tour.png)
