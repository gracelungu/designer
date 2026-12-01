# Security

## Reporting a vulnerability

Please report security problems privately through GitHub's **Report a vulnerability** button on the
repository's Security tab, not in a public issue. We aim to reply within a week.

## How Designer is built to stay safe

- **Local only.** The app's server listens on 127.0.0.1, checks the Host header (against DNS
  rebinding) and requires a random per-run token on every HTTP and WebSocket request.
- **Your own accounts.** Claude Code runs as installed, unmodified, with your own sign-in.
  Designer never handles Claude credentials.
- **Least environment.** Only the environment variables Claude Code, git and package managers need
  are passed on to the processes Designer starts.
- **Guarded permissions.** Claude Code's permission modes apply; "Bypass permissions" is hidden unless
  `DESIGNER_ALLOW_BYPASS=1` is set, and Claude Code's managed settings still apply.
- **Dependencies.** Every package licence is checked in CI (`npm run licenses -- --check`); shipped
  packages are listed in THIRD_PARTY_NOTICES.md inside the app.
- **Signed releases.** Mac builds are signed and notarised when built by the release workflow.
