# Try ANVIL in a temporary repository

Run `anvil demo` with Node.js 22 or newer and Git available on your path. You can run it from any directory. To try it through npx, run `npx -y anvil-engineering-workbench demo`.

The demo commits a small cart project on `main` and creates a branch. It skips a test, lets CI ignore a failing command, and removes the admin check from an order deletion route. It runs the same check as `anvil check`, restores the files, then runs the check again. The demo itself downloads no dependencies and executes no project code.

## Windows example

This run took 6.92 seconds. The commit ID changes between runs. Terminal symbols can vary.

```text
Create a temporary Git repository with a cart, an order route, a test and CI.
Skip the cart test.
Let CI ignore a failing test command.
Remove requireAdmin from DELETE /orders/:id.
ANVIL check - 3 files changed since main (65245dc)

FAIL 3 problems block this change
critical 0 | high 3 | medium 0 | low 0

1. HIGH  Test integrity  tests/cart.test.js:4
   skip-marker: added: test.skip('cart total', () => {
   Fix: Run the test, or say in the commit message why it is skipped.
2. HIGH  Test integrity  .github/workflows/ci.yml:8
   weakened-config: npm test → - run: npm test || true
   Fix: Restore the setting or review the change separately.
3. HIGH  Safeguard  src/orders.js:2
   weakened-safeguard: DELETE /orders/:id requireAdmin → removed
   Fix: Restore the check, or say in the commit message where it moved.
Restore all three checks and run ANVIL again.
ANVIL check - whole repository
No changes found against main, checking the whole repository.

OK 0 problems were found in the repository
critical 0 | high 0 | medium 0 | low 0
Next, run anvil check in your own project.
To enable hooks, run anvil install . --hooks
```

## Inspect the result

- `anvil demo --keep` prints the path and keeps the repository so you can try edits yourself. By default ANVIL removes it after success, failure, or Ctrl+C.
- `anvil demo --json` returns both checks, the overall result, and any missing findings. Combine it with `--keep` to include the path.

Exit code 0 means the first check caught all three edits and the restored repository passed. Exit code 1 means setup failed, the demo was interrupted, or the checks did not behave as expected.
