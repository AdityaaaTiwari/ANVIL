# Injection recall on five deliberately vulnerable apps

How many of the injection flaws that security trainers put in their apps on purpose does ANVIL report?

## Method

We used five apps that are vulnerable on purpose: DVWA, PyGoat, RailsGoat, NodeGoat and WebGoat. Between them they cover PHP, Python, Ruby, JavaScript and Java. For each app we labelled by hand every flaw in its SQL injection, command injection and code injection lessons. That gives 48 flaws, each with:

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

## Results (ANVIL main, 428bfdd)

Caught: **33 of 48 flaws**, including **33 of the 37 line-local ones** (inline, inline-multiline and one-hop).

| Category | Caught |
|---|---|
| inline | 12 / 12 |
| one-hop | 21 / 24 |
| inline-multiline | 0 / 1 |
| orm-fragment | 0 / 1 |
| cross-function | 0 / 4 |
| raw-query | 0 / 4 |
| nosql | 0 / 2 |

Most one-hop SQL flaws are caught because the line that builds the query already matches ANVIL-R007. The four line-local misses are these:

- **Two WebGoat SQL builders a formatter split across lines** (`String query =` / `"SELECT … '"` / `+ name`). Neither line on its own looks like built SQL.
- **WebGoat challenge 5.** `prepareStatement(` has the concatenation on the following lines.
- **PyGoat's command lab.** `command = f"nslookup {domain}"` is passed to `subprocess.Popen(command, shell=True)` two lines later.

The other 11 misses are out of reach for line-based rules: cross-function flow, raw queries from the request, NoSQL, and one ORM fragment. For those, import Semgrep or CodeQL results with `anvil gate --import-sarif`.

The apps also produce other high or medium findings: DVWA 32, PyGoat 7, RailsGoat 15, NodeGoat 1, WebGoat 14. They are not judged here, because these apps are full of deliberate flaws of other kinds. Precision is measured on real projects instead; see [field-test.md](field-test.md) and [rule-confidence-catalog.md](rule-confidence-catalog.md).

## Limits

- The ground truth covers each app's injection lessons. It does not cover every injectable line in the app.
- One person labelled it. Corrections are welcome as issues or PRs.
- We wrote the rules and the labels, so this is not an independent benchmark. It is a fixed, public list, and the misses are reported.
