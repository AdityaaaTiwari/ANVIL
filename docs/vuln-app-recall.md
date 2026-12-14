# Injection recall on five deliberately vulnerable apps

How many of the injection flaws that security trainers put in their apps on purpose does ANVIL report?

## Method

We used five apps that are vulnerable on purpose: DVWA, PyGoat, RailsGoat, NodeGoat and WebGoat. Between them they cover PHP, Python, Ruby, JavaScript and Java. For each app we labelled by hand every flaw in its SQL injection, command injection and code injection lessons. That gives 47 flaws (48 before the correction below), each with:

- the line that runs the query, command or code (the *sink*);
- the lines that build the unsafe string.

The list is in [`benchmarks/vuln-apps/ground-truth.json`](../benchmarks/vuln-apps/ground-truth.json), with the commit each app was labelled at. A flaw counts as caught when `anvil review --all` reports a finding on its sink line or on one of its builder lines.

Each flaw also has a category that says what kind of analysis it needs:

| Category | What it is |
|---|---|
| inline | The unsafe string is built inside the sink call, on one line |
| inline-multiline | The same, but the call spans several lines |
| one-hop | The string is built into a variable in the same function, then passed to the sink |
| orm-fragment | A value is put into an ORM fragment that has no SQL keyword |
| cross-function | The string is built in a helper method |
| raw-query | The whole SQL statement comes from the request |
| nosql | MongoDB `$where` injection |

ANVIL's rules are line-based. The first three categories are what they are meant to catch. The last four need data flow across functions, taint tracking from the request, or a rule ANVIL does not have yet. We count them anyway, so the total is honest.

Run it yourself:

```bash
# clone each app at the listed commit into one folder, then:
npx tsx scripts/vuln-app-recall.ts <that folder>
```

## Results

| | Caught | Line-local (inline, inline-multiline, one-hop) |
|---|---|---|
| ANVIL 2.6.1 (main 428bfdd) | 33 / 48 | 33 / 37 |
| ANVIL 2.7.0 (multi-line statements and one-hop data flow) | 37 / 48 | 37 / 37 |
| ANVIL 2.8.0 (NoSQL rule `ANVIL-R012`; corrected list of 47) | **38 / 47** | **37 / 37** |

| Category | 2.6.1 | 2.7.0 |
|---|---|---|
| inline | 12 / 12 | 12 / 12 | 12 / 12 |
| one-hop | 21 / 24 | 24 / 24 | 24 / 24 |
| inline-multiline | 0 / 1 | 1 / 1 | 1 / 1 |
| orm-fragment | 0 / 1 | 0 / 1 | 0 / 1 |
| cross-function | 0 / 4 | 0 / 4 | 0 / 4 |
| raw-query | 0 / 4 | 0 / 4 | 0 / 4 |
| nosql | 0 / 2 | 0 / 2 | 1 / 1 |

In 2.6.1, most one-hop SQL flaws were already caught, because the line that builds the query matches ANVIL-R007. Four were not:
- two WebGoat queries that a formatter split across lines (`String query =` / `"SELECT … '"` / `+ name`);
- WebGoat challenge 5, where `prepareStatement(` has the concatenation on the next lines;
- PyGoat's `command = f"nslookup {domain}"`, run two lines later by `subprocess.Popen(command, shell=True)`.

ANVIL 2.7.0 joins statements that span lines and follows a string through one local variable to the SQL or shell call. It catches all four. On WebGoat it also reports two flaws outside the labelled lessons: the JWT `kid` header lookup (`"… WHERE id = '" + kid + "'"`) and the `ORDER BY` column in the SQL-mitigation lesson. Both are real injection points.

Measuring this also found a false positive in the new code. A constant query that a formatter split into `"… GRANTEE =" + " ?"` looked like a built string. Literal-only concatenation is now joined before the SQL rules run.

The 11 flaws still missed need flow across functions, taint tracking from the request, or rules ANVIL does not have yet (NoSQL, ORM fragments). Semgrep or CodeQL results can be imported for those with `anvil gate --import-sarif`.

Other high or medium findings in these apps are not judged (DVWA 32, PyGoat 7, RailsGoat 15, NodeGoat 1, WebGoat 15), because the apps are full of deliberate flaws of other kinds. Precision is measured on real projects instead. On 18 real repositories (bat, urfave/cli, express, fastapi, flask, gin, prettier, requests, tokio, vite, AutoFixture, click, cobra, gson, ky, okio, ripgrep and rubocop), the new data-flow checks add **0 high findings**. See also [field-test.md](field-test.md) and [rule-confidence-catalog.md](rule-confidence-catalog.md).

## Correction (14 December 2026)

The original list had two NoSQL entries for NodeGoat's `app/data/allocations-dao.js`: lines 73 and 78. Line 73 sits inside a `/* ... */` block. It is the lesson's commented-out fix, not running code. We removed it, so the list now has 47 flaws, and the 2.6.1 and 2.7.0 rows above keep their original denominators. The real `$where` injection on line 78 stays in the list. ANVIL 2.8.0 catches it with the new `ANVIL-R012` rule, and it does not report the commented-out line, because 2.8.0 also skips code inside block comments.

## Limits

- The ground truth covers each app's injection lessons. It does not cover every injectable line in the app.
- One person labelled it. Corrections are welcome as issues or PRs.
- We wrote the rules and the labels, so this is not an independent benchmark. It is a fixed, public list, and the misses are reported.
