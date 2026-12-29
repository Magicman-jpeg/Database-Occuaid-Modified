# OccuAid AI agent architecture

How AI agents work on this repo: who does what, how work is handed over, and what must never break. Facts come from `.agents/tasks/`, `.kiro/steering/`, `HANDOFF.md` and `tests/`.

## 1. Purpose and principles

| Principle | Meaning |
|---|---|
| One feature, one owner | Each feature file lists the files it owns. Nobody edits files they do not own. |
| State lives on disk | Progress is written to `.agents/tasks/<task-id>/`, not kept in chat memory. |
| Verify, then claim | A feature is "completed" only after its tests pass. |
| Small, targeted edits | Parallel agents share one working tree, so use `str_replace` style edits, never whole-file rewrites of shared files. |
| Do not invent | No new art, no new numbers, no new API strings. |
| Orchestrator publishes | Only the orchestrator pushes, opens pull requests and merges. Coders commit locally to the task branch and stop there (`AGENTS.md` under Publishing). |

## 2. Roles

| Role | Responsibilities | Inputs | Outputs | May NOT |
|---|---|---|---|---|
| Orchestrator | Explores, owns `task.json`, delegates, integrates, runs final verification, runs the review loop, commits, pushes, opens the PR, bumps `?v=` cache strings in `docs/index.html` | User request, repo | `task.json`, commits, PR | Skip verification, push with failing tests |
| Planner / architect | Splits the request into features with owned files and acceptance criteria; writes `context.json` | User request, repo, steering | `context.json`, `features/FEAT-NNN.json` (status `pending`) | Write product code |
| Coder | Implements exactly one feature, runs its tests, commits locally to the task branch, updates its feature file | Feature file, `context.json`, steering | Local commits in owned files, `status` and `findings` | Push, open or merge PRs, commit to `main`, edit files it does not own, work on a second feature |
| Semantic reviewer | Reads the diff against the request and acceptance criteria; looks for wrong behavior, missed requirements, constraint breaks | Diff, feature files, steering | Findings list (blocking or not) | Edit code, approve with failing tests |
| Security reviewer (optional) | Reviews auth, input handling and storage changes (for example the sign-in lockout) | Diff | Findings list | Edit code, change API or server strings |
| HCI auditor (optional) | Checks `DESIGN.md` rules: contrast, 44px targets, focus rings, reduced motion | Running site, `DESIGN.md` | Defect list, minimal fixes (FEAT-007 only) | Redesign, add accents |

## 3. Swarm workflow

| Step | Who | What |
|---|---|---|
| 1. Explore | Orchestrator | Read `HANDOFF.md`, steering, `DESIGN.md`, the files in play. |
| 2. Plan | Planner | Write `task.json`, `context.json`, one `FEAT-NNN.json` per feature. First feature is environment and baseline. |
| 3. Delegate | Orchestrator | Features whose owned files do not overlap run in parallel. Features that share a file run in order. |
| 4. Implement | Coders | Each builds, tests, commits locally to the task branch and updates its feature file. No pushing. |
| 5. Integrate | Orchestrator | Review the combined tree, bump `?v=` strings, resolve overlaps. |
| 6. Final verification | Orchestrator | Run every gate in section 6. All must match the baseline or improve it. |
| 7. Semantic review loop | Reviewer, coders | Review, fix, re-verify. Maximum 3 rounds (2 in a workflow run). Anything left is reported, not hidden. |
| 8. Publish | Orchestrator | Commit with a type prefix (`feat:`, `fix:`, `docs:`), push the session branch, open the PR. |

Overlap rule for this iteration: FEAT-003 owns `docs/style.css` and `docs/mascots.js`, so FEAT-004 must not edit `docs/style.css`. FEAT-002, 003 and 005 all touch `docs/app.js` in different regions, so they use targeted edits only. FEAT-007 runs last because it may touch anything.

## 4. Handoff contract

Layout (real example: `.agents/tasks/task-occuaid-polish/`):

```
.agents/tasks/<task-id>/
  task.json
  context.json
  features/FEAT-NNN.json
```

| File | Fields |
|---|---|
| `task.json` | `task_id`, `task_description`, `status`, `feature_order` (list of ids), `blocked_reason` |
| `context.json` | `project_type`, `language`, `build_system`, `test_framework`, `build_command`, `test_command`, `verification_instructions`, `snapshot_or_generated_files`, `setup_instructions`, `environment_constraints`, `contribution_requirements`, `key_patterns`, `relevant_files`, `directory_structure` |
| `FEAT-NNN.json` | `id`, `type` (`chore`, `docs`, ...), `description` (includes "Owns ..."), `status`, `steps`, `acceptance_criteria`, `verification`, `blocked_reason`, `findings` |

Status lifecycle:

| Status | Set by | Meaning |
|---|---|---|
| `pending` | Planner | Not started |
| `in_progress` | Coder, at start | Another agent must skip it |
| `completed` | Coder, after verification | Criteria met, tests pass, `findings` filled in |
| `blocked` | Coder | Cannot proceed; return control to the orchestrator |

`blocked_reason` is `null` or an object:

```json
{ "retryable": true, "detail": "what failed and why" }
```

`retryable: true` means a fixable problem (test failure, missing context). `retryable: false` means the environment cannot support it (missing tool, no network). `findings` records anything the next agent needs: quirks, deviations, files that lack art.

## 5. Steering rules and hard constraints

Always-on files: `.kiro/steering/occuaid-brand.md`, `.kiro/steering/occuaid-v8-final.md`, `.kiro/steering/agent-autonomy.md`, `.kiro/steering/agent-orchestration.md`, `.kiro/steering/agent-lessons.md`. `.kiro/steering/kit-design-system.md` loads only for `docs/**` work. The short contract every session reads is `AGENTS.md`. Full list of hard constraints: `HANDOFF.md` section 7.

| Constraint | Detail |
|---|---|
| DOM ids and `data-` attributes | Never rename. Tests and E2E depend on them. |
| API and server strings | Never change. PHP, store and shared tests assert them. |
| WCAG AA | 4.5:1 text contrast. Essential text uses `--gray-6` or darker. Mono labels 11px or larger. |
| One accent | Clinical Status Blue (`#2563EB` light, `#3B82F6` dark). Green, amber, orange, red only as status colors, always with icon and text. |
| Originals read only | Top-level files in `docs/assets/mascots/` are never edited. Derived art goes in `docs/assets/mascots/art/`, built by `tools/build_mascot_art.mjs`. |
| Cache busting | Changed CSS, JS or art needs a new `?v=` in `docs/index.html` (orchestrator only). Art changes also bump the registry `version` and `MASCOT_ART_VERSION` in `docs/mascots.js`. |
| Site root | The site is served from `docs/`. There is no `public/` folder, so there is nothing to sync; assets stay in `docs/assets/`. |
| Voice | ALL CAPS buttons through CSS only. Say staff and patients, never "users". Errors never blame. No em dashes in new copy. |
| Pets and mascots | `#pet-root` never blocks clicks. No mascots in tables, forms in progress or room data. No GitHub links in the site UI. |
| Offline | The site must work with no network. |

## 6. Verification gates

Set up first: `mkdir -p /projects/sandbox/.chrome-tmp`, then export `HOME` and `TMPDIR` to it and `LD_LIBRARY_PATH=/inner_container/usr/lib64`. Counts below are from `HANDOFF.md` section 5 (baseline after the polish iteration).

| Command | Baseline |
|---|---|
| `node tests/store.test.mjs` | 755 |
| `node tests/shared.test.mjs` | 286 |
| `node tests/audio.test.mjs` | 92 |
| `node tests/mascot.test.mjs` | 132 |
| `node tests/fx.test.mjs` | 65 |
| `node tests/layout.test.mjs` | 24 |
| `node tests/signin-rule.test.mjs` | 14 |
| `node tests/generate_poses.test.mjs` | 58 |
| `node tests/landing.test.mjs` | 29 |
| `node tests/pets.test.mjs` | 67 |
| `node tests/sprites.test.mjs` (needs headless Chromium and `PLAYWRIGHT_CORE`) | 197 |
| `node tools/check_mascots.mjs` | 109 entries, 247 files, 0 missing |
| `node tools/contrast.mjs` | 34 pairs checked, 0 failed, 1 watched (AA 4.5:1) |
| `node tools/storage-keys.mjs` | 17 keys checked, 0 missing |
| `python3 tools/build_erd.py --check` | 10 tables, 80 columns, 10 relationships, 90 CRUD statements |
| `bash tests/run-php-tests.sh` | ALL SUITES PASSED |
| `tests/e2e.browser.cjs` (`MODE=static`, `api`, `shared`) | 406, 411, 427 |

Counts may grow when a feature adds tests. They must never shrink or fail. `bash tools/check.sh` runs the first block as the per-feature gate: the ten Node suites plus `check_mascots`, `contrast` and `storage-keys`. `bash tools/check.sh --all` adds `tests/sprites`, the ERD check and the PHP suite, and is the final verification before handing a branch over. The browser E2E is not wired into `check.sh` and runs separately.

## 7. Owner requests mapped to roles (this iteration)

| Owner request | Feature | Role | Owned files | Tests |
|---|---|---|---|---|
| Effects, Duolingo-style micro-rewards | FEAT-004 | Coder | `docs/fx.js`, `docs/fx.css` | `tests/fx.test.mjs` |
| Aida cross swap on sign-in | FEAT-003 | Coder | `docs/mascots.js`, registry, `docs/app.js` (`renderLogin` mascot only) | `tests/sprites.test.mjs`, `tests/mascot.test.mjs` |
| Background music fix | FEAT-002 | Coder | `docs/audio.js`, `docs/layout.js` (volume), music toggle in `docs/app.js` | `tests/audio.test.mjs` |
| Bog dangle on buttons | FEAT-003 | Coder | `docs/style.css`, `docs/mascots.js` | `tests/sprites.test.mjs` |
| Dark mode double outline | FEAT-003 | Coder | `docs/style.css` | `tests/sprites.test.mjs` |
| Desktop pets (drag, spawn, dismiss) | FEAT-004 | Coder | `docs/pets.js`, `docs/pets.css` | `tests/pets.test.mjs` |
| Wrong-password rule message | FEAT-005 | Coder (security review optional) | login handler in `docs/app.js` | `tests/store.test.mjs` unchanged, E2E if feasible |
| HCI audit | FEAT-007 | HCI auditor | any, minimal fixes | all gates in section 6 |
| Architecture doc | FEAT-006 | Coder (docs) | `AI_ARCHITECTURE.md`, `README.md` | link check, no em dashes |
| Baseline, publish, `?v=` bumps | FEAT-001 and final steps | Orchestrator | `docs/index.html`, git | all gates |

## 8. Environment constraints

| Constraint | Consequence |
|---|---|
| No network assumed | No package installs, no CDN, no remote fonts. Tests use fake Upstash (`tests/fake-upstash.mjs`). |
| No image generation models | Never invent art. Only crop, scale or recolor the supplied originals. List characters that lack sprites in `findings`. |
| PHP needs `LD_LIBRARY_PATH` | Without it PHP fails with a `libgd` error. |
| Shared working tree | Parallel coders must not run `git stash`, `git checkout` or reformat files they do not own. |
| Background processes die between calls | Start a server and run its E2E in the same shell call. |

## 9. Prompt template: delegate one feature to a coder

```
You are a coder on OccuAid. Working dir: <repo path>, branch <branch>.
Task state: .agents/tasks/<task-id>/. Implement <FEAT-NNN> only.

Own ONLY: <file list>. Do not touch other files. Do not commit or push.
Mark the feature "in_progress" first. Read context.json, HANDOFF.md
section 7 and .kiro/steering/*.md before editing.

Requirements:
- <acceptance criteria, copied from the feature file>
- Keep every DOM id, data- attribute and API string. WCAG AA. One accent.
- Targeted edits only in shared files. No em dashes. No invented art.

Verify: <test commands and expected counts from section 6>.
Finish: set status "completed" (or "blocked" with blocked_reason
{retryable, detail}), fill "findings", and reply with changed files
and line ranges, test counts, and any open issues.
```
