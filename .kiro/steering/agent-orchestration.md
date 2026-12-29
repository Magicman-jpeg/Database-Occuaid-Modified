---
inclusion: always
---

# Orchestration playbook

The pattern that worked, step by step, adapted to OccuAid.

## Pipeline

1. **Setup step.** Create the feature branch off `origin/main` and bootstrap the task directory
   (`.agents/tasks/<task-id>/`) and any missing tooling.
2. **Plan step.** Produce the planner's findings and plan in the task directory. The planner
   resolves open decisions itself and records them in `DECISIONS.md`.
3. **One coder step per FEAT.** Each `features/FEAT-NNN.json` is implemented, verified and committed
   locally by its own step. The coder sets `status` and fills `findings` when it finishes.
4. **Converge loop.** Run a fixer, then a semantic reviewer. At most 2 iterations in a workflow run
   (`AI_ARCHITECTURE.md` section 3 step 7 allows 3 outside one). Stop as soon as the verdict is
   APPROVED.
5. **Hand off.** The coder hands the branch to the orchestrator. The orchestrator alone pushes the
   branch and opens the pull request, and merges only after APPROVED plus a passing check. See
   `AGENTS.md` under Publishing.

## Gates

- Reviewer verdict must be APPROVED.
- `tools/check.sh` must exit 0. `tools/check.sh --all` adds `tests/sprites.test.mjs`,
  `tools/build_erd.py --check` and the PHP suite; run it before final verification.
- Baseline counts may grow but must never shrink or fail (`AI_ARCHITECTURE.md` section 6).
- Any visual change needs rendered screenshots in both colour schemes, not an assertion.
- Only then merge.

## Effort sizing

- Low: scaffolding and docs.
- Medium: the default.
- High: content-heavy work or tricky logic.

## Writing a complete prompt

Include, in this order:
1. The user's request, verbatim.
2. Context: repo, worktree path, branch, relevant files, earlier decisions.
3. Constraints: what not to touch, style rules, and no push because the orchestrator publishes.
4. Proof of done: the exact commands that must pass, their expected counts, and the commit message.

## Mid-run amendment technique

When the user changes direction while a step runs:
1. Write an addendum file into the repo, somewhere tracked. `.agents/` is ignored through the global
   gitignore, so an addendum left only there will not survive.
2. Also `send_message` to the running step's session.
3. Steps can finish before a message lands. Check `git status` and `git log` to confirm the addendum
   is committed and was seen.
4. If not, commit it yourself, copy it into the task directory, add a README there telling steps to
   read it, and re-send the message to the next step.

## Reading results

Use `inspect_workflow` to read captured step outputs. Do not assume a step did what it reported.
Check the diff and run the check script yourself.
