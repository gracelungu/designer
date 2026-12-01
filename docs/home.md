# Home: organizations, projects and files

Designer opens on a home screen that lists your work by where the code already lives. Nothing needs setting up:
the organization comes from each repository's Git remote.

| Designer | Comes from | Saved where |
| --- | --- | --- |
| Organization (switcher at the top left) | The GitHub, Azure DevOps or GitLab organization or user in the repo's `origin` remote. Repos with no remote are under **This computer**. | Nowhere. It is read from `.git/config`. |
| Project | One repository | The repo itself |
| Design file (with its own pages) | A file in the repo | `.designer/canvas.json` (the repo's main file, from before files existed) and `.designer/files/<id>.json` |
| Draft | A design file in no repo | Designer's own folder (`~/Designer/canvas.json`, `~/Designer/files/`) |

Why the repository is the project and not the organization: most teams have several repos (web app, mobile,
design system), and those read naturally as projects under one organization. A team with one repo gets one
project with many files, so the single-repo setup still works.

## Saved and shared

Edits save to disk as you go. A design file reaches teammates only once it is committed (Save version or
Share for review), so cards show **Not shared yet** until then, and Recents has an **Only on this computer**
tab. Files follow the repo's branches: switch branch and the files on that branch show.

## What the screens do

- **Recents**: files you opened lately across every project and your drafts.
- **Drafts**: files not in any repository.
- **All projects**: the organization's repos on this computer, each with covers of its first files. For a
  GitHub organization, repos you have access to but have not cloned are listed under **Not on this computer**
  (needs the GitHub CLI signed in), with **Clone and open**.
- **Project**: the repo's design files, its branch, and **New design file**.
- Cards: right-click or the ⋯ button to open, rename or move to the trash. Trashed files are copied to
  `~/Designer/.designer/trash` before they are removed from the repo.
- **Back to files** in the main menu and the file menu returns here.

Repos are found among the ones opened before, their neighbouring folders, and the usual code folders
(`~/dev`, `~/code`, `~/Projects`, `~/src`, `~/repos`, `~/GitHub`, `~/Developer` and a few more), one level deep.

Card images are drawn by the canvas when you save a file and kept in `~/Designer/.designer/thumbs` (never in
the repo). A file you have not opened on this computer shows a sketch of its frames instead.

Comments belong to the file they were made on (a `file` field in `.designer/comments/<id>.json`; none means the
main file).
