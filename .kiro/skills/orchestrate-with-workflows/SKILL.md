---
name: orchestrate-with-workflows
description: Run a multi-step build as an orchestrator with planner, coder, fixer and reviewer steps. Use when asked to "orchestrate", "plan and build", "assign agents", "run a workflow", "use sub-agents", or when a task is ambiguous, multi-file or architectural.
---

# Orchestrate with workflows

Full background: `.kiro/steering/agent-orchestration.md`. Rules: `AGENTS.md`,
`.kiro/steering/agent-autonomy.md`. Roles and gates: `AI_ARCHITECTURE.md`.

## Procedure

1. **Route.** Small obvious edit: one coder step. Anything else, or unsure: planner first.
2. **Setup step.** Create the branch off `origin/main` and bootstrap tooling, including
   `tools/check.sh`, which is the named gate for every later step. Effort: low.
3. **Plan step.** The planner writes its findings, plan and decisions into
   `.agents/tasks/<task-id>/` and splits the work into feature files. The layout is
   `task.json`, `context.json` and `features/FEAT-NNN.json`, with the fields in
   `AI_ARCHITECTURE.md` section 4: a FEAT file carries `id`, `type`, `description` (including who
   owns which files), `status`, `steps`, `acceptance_criteria`, `verification`, `blocked_reason` and
   `findings`. Effort: medium or high.
4. **Coder steps.** One per FEAT, in order. Each verifies, commits locally, sets `status` and fills
   `findings`.
5. **Prompt each step** with: the verbatim user request, context, constraints, and proof of done
   (the exact commands, their expected counts, and the commit message).
6. **Converge loop.** Fixer, then semantic reviewer. At most 2 iterations. Stop on verdict APPROVED.
7. **Amendments.** If the user changes direction mid-run: write an addendum file somewhere tracked
   in the repo, `send_message` to the running step, then check `git status` and `git log`. If it was
   missed, commit it, copy it to the task directory with a README pointing to it, and re-send to the
   next step.
8. **Inspect.** Use `inspect_workflow` to read outputs. Verify diffs yourself.
9. **Hand off, then publish.** Coders, fixers and reviewers end at a local commit on the task
   branch: they hand the branch to the orchestrator and never push, open or merge anything. The
   orchestrator alone pushes the branch, opens the pull request through `gh api`, and merges by
   squash only when the reviewer approved and `tools/check.sh` exits 0. Never commit to `main`
   directly. Share the link.
10. **Finish.** Summarize changes, decisions made, and anything unverified with a manual checklist.
