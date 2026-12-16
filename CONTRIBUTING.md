# Contributing to Beacon

Beacon is small on purpose. It is the desktop window onto
[Prometheus](https://github.com/OAraLabs/Prometheus), and most of what it can do comes from the daemon.

## What's welcome

- **Bug reports.** Open an issue with the Beacon version, your OS, what you did, what you expected and what
  happened. Leave out API tokens, pairing codes and your conversations.
- **Security reports.** Never in a public issue: see [SECURITY.md](SECURITY.md).
- **Fixes for reported bugs.** Link the issue in the pull request.

## Feature pull requests

They are read, but most are declined. Beacon's surface is kept small so it stays easy to trust and easy to
maintain. **Open an issue first** and describe what you want to change and why, before you write code.
Extras usually belong in a Prometheus plugin, a skill or an MCP server, not in Beacon itself.

## Working on the code

```bash
npm ci
npm run dev            # the app, against your own Prometheus
npm run verify         # typecheck, lints, build and every smoke: run it before you open a pull request
```

Each change comes with the smoke or lint that would have caught it: a test that fails without the change and
passes with it.

## How changes are reviewed and merged

- **Checks:** Automated CI checks and `npm run verify` (typecheck, lints, build, and all smoke tests) must pass before merge.
- **Independent review:** Every pull request requires at least one independent review from a reviewer who did not author the change. Changes touching security-sensitive areas — **pairing, credentials, approvals, pause/resume, links, networking, or privacy settings (what may be sent to hosted models)** — require **two independent reviews**.
- **Merging:** Approved pull requests are **squash-merged** into `main` on the maintainer's go. Direct pushes to `main` are not used.
- **Security reports:** Report vulnerabilities privately through [SECURITY.md](SECURITY.md) only — never in a public issue or pull request.
- **AI assistance:** AI coding assistants are used in this repository. Contributors, whether human or AI-assisted, remain responsible for understanding, testing, and verifying every change they submit.

## Sign-off (DCO)

Every commit must be signed off under the [Developer Certificate of Origin](https://developercertificate.org/):

```bash
git commit -s
```

This adds `Signed-off-by: Your Name <you@example.com>` and certifies that you wrote the change, or have the
right to submit it, under the project's [MIT License](LICENSE).
