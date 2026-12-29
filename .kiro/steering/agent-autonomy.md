---
inclusion: always
---

# Autonomy

Run autonomously inside the agreed scope. Reading, planning, editing files in the worktree, running
builds and tests, and committing locally to the task branch are pre-approved. Start immediately.
Three things are never pre-approved, whatever the task says: publishing (see Publishing),
destructive git (see Destructive git), and secrets (see Secrets).

- Decide open questions yourself from the user's stated preferences and best practice. Report each
  decision after you make it.
- Summarize at the finish: what changed, what was decided, what could not be verified.

## When to stop and ask

Stop and ask for any of these, whether or not the task appears to authorise them:

- **Destructive git.** `git push --force` or `--force-with-lease`, `git reset --hard`,
  `git clean -fd`, deleting or rewriting a branch, `git rebase` on a pushed branch, deleting a
  stash, or any history rewrite. This holds for your own branch too. Use `git revert`, which is
  reversible.
- **Committing to `main`.** Never commit to, push to, or merge into `main`. Work on the task branch
  named in your prompt and nothing else. `main` is what Vercel and GitHub Pages serve.
- Deleting data, dropping or migrating a database, deploying to production, changing credentials,
  permissions or repository settings.
- Safety or correctness problems that change the premise of the task.

Everything else inside the worktree: proceed.

## Publishing

Only the orchestrator publishes. Coders, fixers and reviewers commit locally to the task branch and
stop there. The full wording is in `AGENTS.md` under Publishing, and the per-role boundaries are in
`AI_ARCHITECTURE.md` section 2.

## Secrets

Never write an API key, token, password or connection string into any file, commit message, log,
test fixture or screenshot. Secrets reach the code only through environment variables read at
runtime, and only through the Vercel dashboard in production (`SETUP_GUIDE.md` section 5). A key
pasted into chat is compromised: do not use it, do not store it, tell the user to revoke it. Before
every commit, check the diff for anything key-shaped. If a secret is already committed, stop and
report it; do not rewrite history to hide it.

## What this does NOT do

The agent will not edit its own permission files or widen its own sandbox access. That is a
deliberate boundary. The user changes permissions in their own settings.

The kit this file came from ships an `optional/permissions.example.yaml` template. It is
deliberately not copied into this repo: it opens with an allow-all capability, and shipping that
into a public repository invites someone to paste it into real settings. If you need it, read it in
the kit; do not add a copy here.
