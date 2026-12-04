# AGENTS.md instructions

## Unslop (always apply)

Before writing any prose (responses, docs, comments, commit messages), read and apply the unslop skill at `~/.codex/skills/unslop/SKILL.md`: strip AI writing tells and keep a human voice.

## Making changes

- Inspect the working tree before editing. Preserve existing user changes.
- Follow the conventions in neighboring code and reuse existing helpers when they fit.
- Keep the diff scoped to the request. Leave unrelated formatting and refactors for a separate change.
- Preserve behavior that existing callers rely on unless the task calls for a change.
- Always try to provide the absolute best solution, without compromising code quality, do not make the code overly verbose unless required, short and simple, though effective should be the avenue for code quality.
- Ask before destructive operations or publishing outside the workflow below.

## Publish fixes

- Base each fix on GitHub's current `main`. Once the fix passes verification, push its branch to `JashuaRai/Rodeo-Reader` and open a PR against `main` in the same turn. Link the PR and report its status.
- Merge after required checks pass, then delete the merged branch. Start new work from `main` and keep topic branches only while work is active.
- The Mac deployment job follows GitHub's merged `main`. Check its deployment status after a merge. If the MacBook Air is offline or Rodeo Reader is open there, leave the update queued and report it as pending.

## Verification

- Run the larger checks that exercises the changed behavior through its normal entry point. Run broader checks when shared code or configuration changes. Test all changes with initial smoke tests and continue iterating until all tests pass and an actual computer use agent has done shown that it works as intended. When testing this app, use the actual computer use features to simulate working on this app. If you are running on a. Model which does not have computer use. Then sue the T3 orchestration v2 and spin up a codex thread on the newest Sol model which can verify the changes.
- Add a regression test when existing tests would miss the bug.
- Stop any servers or app instances you started. Remove temporary files and profiles you created, then verify the processes exited.
- Report what changed, which checks passed, and what you couldn't verify.

## Electron cleanup

When finished with an Electron test or dev server you started, stop the server and close its Electron instance. Delete the temporary server files and test profile you created. Verify that the server and its Electron processes have exited before handing back.
