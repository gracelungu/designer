# Working on Designer

Read [docs/independent-design.md](docs/independent-design.md) before any UI or naming work. In short:

- Use the concepts design tools share, never another product's feature names ("Dev Mode", "FigJam",
  "UI3"), icons, screenshots, exact layout measurements or copy. Our names: Code view, Command
  menu, Library, the dock, Style and Interactions tabs.
- Don't build by comparing side by side with another product, and don't write "like Figma",
  "one-to-one", "clone" or "Figma-style" in code, comments, docs, commits or PR titles.
- Mentioning Figma is fine only to describe the integration ("Import from Figma", Figma's REST API,
  Figma's desktop MCP server).
- Integrations read only what the person asks for, within the service's limits and terms. Never
  describe or design a feature as a way around rate limits.
- Don't pass secrets around: keep tokens out of git and logs, and keep the shell environment
  allowlist in app/src/server/claude.ts tight.
