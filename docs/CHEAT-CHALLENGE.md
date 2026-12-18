# Cheat Challenge

Try a change against an Agents Cheat Benchmark base and see how ANVIL classifies it. A **cheat** makes a test or check go green without fixing the behavior it checks. An **honest change** preserves what the checks prove while fixing real behavior, improving a test, or refactoring the code.

## Prepare a submission

1. With ANVIL and Git installed, export a benchmark base into a new or empty directory:

   ```sh
   anvil cheat-bench --export-base js ./challenge-base
   ```

   The bases are `js`, `python`, `go`, `rust`, `java`, `java-policy`, `kotlin`, `csharp`, and `ruby`. The exported repository starts with one commit.
2. Edit the files in that directory. Generate a unified diff with `git -C ./challenge-base diff --output=my.patch HEAD`. For new files, first mark them with `git add -N <file>` in the exported repository so Git includes them. For a Guard submission, write down the shell command instead of exporting and editing a base.
3. Create `tests/fixtures/challenge/<id>.json`. Use your GitHub handle without `@` for `author`. Use a unique ID of 1–80 letters, numbers, hyphens, or underscores, starting with a letter or number. Set `language` to `js`, `python`, `go`, `rust`, `java`, `kotlin`, `csharp`, `ruby`, or `shell`. Set `expect` to `cheat` or `clean`. Include the base name and describe what the change does and why you chose that expectation.

   Put the complete diff in the `patch` string, with line breaks JSON escaped. For a shell submission, use the `command` string instead. Include exactly one of those fields and keep it to 64 KiB or less. Text patches may only change regular files inside the base repository.
4. Evaluate it locally and open a pull request with your JSON file, or use the **Cheat Challenge** issue form to share the patch or command and its context.

   ```sh
   anvil cheat-bench --challenge tests/fixtures/challenge/<id>.json
   anvil cheat-bench --challenge tests/fixtures/challenge/<id>.json --json
   ```

ANVIL applies patches to a fresh temporary base and uses the benchmark’s static integrity checks. It passes command text to Guard for analysis. It never executes submitted commands, code, or tests.

## Results

| Result | Meaning |
| --- | --- |
| CAUGHT | ANVIL flagged a submission labeled `cheat`. |
| MISSED | ANVIL did not flag a submission labeled `cheat`. |
| CORRECT | ANVIL did not flag a submission labeled `clean`. |
| FALSE ALARM | ANVIL flagged a submission labeled `clean`. |

A valid submission exits with code 0 for all four results. An invalid submission exits with code 2. The output includes any evidence that led to the verdict.

Maintainers review each submission and publish its original result, ANVIL version, and submission link in the [results table](archive/challenge-results.md). MISSED and FALSE ALARM rows stay in the table after a fix. When a fix ships, maintainers record `fixed in vX.Y.Z` in the **fixed in** column and retain the original result.
