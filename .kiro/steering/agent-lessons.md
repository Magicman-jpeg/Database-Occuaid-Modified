---
inclusion: always
---

# Lessons: environment gotchas

Each item: symptom -> cause -> fix. Measured in this sandbox, not inherited.

**a. `gh pr create` fails.** The command does not work in this environment -> use the API:
`gh api repos/OWNER/REPO/pulls -f title=... -f body=... -f head=... -f base=main`. Merge with
`gh api -X PUT repos/OWNER/REPO/pulls/N/merge -f merge_method=squash`. Only the orchestrator does
this.

**b. github.com pages return 403.** Web pages are blocked, but the API works ->
`gh api repos/OWNER/REPO/contents/PATH --jq .content | base64 -d` reads any public repo file.

**c. `permissions.yaml` cannot be edited.** It protects itself and secret paths on purpose -> do not
try to work around it. The user edits it.

**d. Background servers die or block.** The shell waits on the child, and background processes are
killed between tool calls -> start the server and use it in the same call, in the
nohup-subshell form, with a project-local log:
`(nohup $PHP_BIN -S 127.0.0.1:8471 -t docs > .agents/logs/serve.log 2>&1 &)`.

**e. File tools cannot write `/tmp`.** It is denied by `permissions.yaml` -> put scratch output in
`.agents/logs/`.

**f. Chromium DOES launch here.** Earlier notes claimed the sandbox cannot run a browser. That is
false: the real UI renders and screenshots in both light and dark colour schemes. Export

```
PLAYWRIGHT_CORE=/inner_container/opt/toolchains/.nvm/versions/node/v24.24.0/lib/node_modules/@playwright/mcp/node_modules/playwright-core
CHROME=/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome
HOME=/projects/sandbox/.chrome-tmp
TMPDIR=/projects/sandbox/.chrome-tmp
```

then serve `docs/` and capture in the same shell call. Because this works, no visual change may be
claimed from assertions alone.

**g. `tests/sprites.test.mjs` cannot find playwright-core.** Its built-in default is
`/projects/sandbox/.pw/playwright-core`, which no longer exists -> set `PLAYWRIGHT_CORE` to the path
in item f. With it set, the suite passes 197 checks.

**h. Notes vanish.** `.agents/` is ignored, but through the **global** gitignore
`/root/.config/git/ignore`, not the repo `.gitignore`, so there is nothing in the repo to explain
why -> anything future agents must read goes in `.kiro/steering/` or `docs/`, never only in
`.agents/`.

**i. Green checks, real bugs.** Reviewers catch what automated checks miss. Examples seen on this
codebase and its predecessor:
- A timeout path logged unreached items as wrong answers.
- A modal menu let Enter and number keys reach the surface behind it.
- Sidebar controls leaked Enter into a submit handler.

Always run the semantic reviewer, even when checks pass.
