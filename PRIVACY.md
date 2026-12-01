# Privacy

Designer is an open-source desktop app that runs on your computer. The Designer project runs no
servers and collects nothing: no account, no analytics, no telemetry, no crash reports.

## What leaves your computer

Only these, and only when you use the feature:

| Where to | What | When | Under whose terms |
| --- | --- | --- | --- |
| Anthropic, or the cloud provider your Claude Code uses (Amazon Bedrock, Google Cloud, Microsoft Foundry) | Your prompts, and the files and screenshots Claude Code reads to answer them | When you ask Claude something | Your own Claude account or API key, through the Claude Code installed on your computer. Designer never sees or stores your Claude sign-in. |
| Figma | Requests for the files and frames you pick | When you import from Figma | Your own Figma account and Figma's terms |
| Your git host (GitHub, GitLab, Azure DevOps, ...) | Commits and branches you share, pull requests | When you save, share or get latest | Your own git sign-in on this computer |
| GitHub releases | A check for a newer Designer version | When the app starts (signed builds) | No personal data is sent beyond what any download sends |

## What Designer stores on your computer

- Settings, chats and transcripts in the Designer folder in your home directory.
- A per-project `.designer` folder inside your repository for design data you choose to keep with
  the code (for example imported design variables). Screenshots for review stay out of git.
- If you add a Figma personal access token, it is stored only on this computer, readable only by
  your user account. Imported Figma data is cached on this computer and can be cleared.

Designer reads only the environment variables Claude Code, git and package managers need
(for example `PATH`, `ANTHROPIC_*`, `CLAUDE_*`, proxy and cloud-provider settings), not every
secret in your shell.

## For organisations

Everything runs inside your own network and accounts, so Designer adds no new data processor.
Point Claude Code at your company's API key or cloud provider, and use Claude Code's managed
settings to control models, tools and permission modes. "Bypass permissions" is hidden unless
`DESIGNER_ALLOW_BYPASS=1` is set.

Questions: open an issue on GitHub.
