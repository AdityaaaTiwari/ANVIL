# Injection recall on five deliberately vulnerable apps

How many of the injection flaws that security trainers put in their apps on purpose does ANVIL report?

## Method

We used five apps that are vulnerable on purpose: DVWA, PyGoat, RailsGoat, NodeGoat and WebGoat. Between them they cover PHP, Python, Ruby, JavaScript and Java. For each app we labelled by hand every flaw in its SQL injection, command injection and code injection lessons. That gives 46 flaws (48 before the two corrections below), each with:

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
| ANVIL 2.8.0 (NoSQL rule `ANVIL-R012`; corrected list of 47) | 38 / 47 | 37 / 37 |
| ANVIL 2.9.0 (request values followed through helper calls and across files) | 44 / 47 | 37 / 37 |
| ANVIL 2.10.0 (records, data classes, Rails scopes, ORM fragment advisory) | 46 / 47 | 37 / 37 |
| ANVIL 2.10.0 on the corrected list of 46 (17 December) | **46 / 46** | **37 / 37** |

| Category | 2.6.1 | 2.7.0 | 2.8.0 | 2.9.0 | 2.10.0 |
|---|---|---|---|---|---|
| inline | 12 / 12 | 12 / 12 | 12 / 12 | 12 / 12 | 12 / 12 |
| one-hop | 21 / 24 | 24 / 24 | 24 / 24 | 24 / 24 | 24 / 24 |
| inline-multiline | 0 / 1 | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 |
| orm-fragment | 0 / 1 | 0 / 1 | 0 / 1 | 0 / 1 | **1 / 1** |
| cross-function | 0 / 4 | 0 / 4 | 0 / 4 | 2 / 4 | **3 / 4** |
| raw-query | 0 / 4 | 0 / 4 | 0 / 4 | 4 / 4 | 4 / 4 |
| nosql | 0 / 2 | 0 / 2 | 1 / 1 | 1 / 1 | 1 / 1 |

In 2.6.1, most one-hop SQL flaws were already caught, because the line that builds the query matches ANVIL-R007. Four were not:
- two WebGoat queries that a formatter split across lines (`String query =` / `"SELECT … '"` / `+ name`);
- WebGoat challenge 5, where `prepareStatement(` has the concatenation on the next lines;
- PyGoat's `command = f"nslookup {domain}"`, run two lines later by `subprocess.Popen(command, shell=True)`.

ANVIL 2.7.0 joins statements that span lines and follows a string through one local variable to the SQL or shell call. It catches all four. On WebGoat it also reports two flaws outside the labelled lessons: the JWT `kid` header lookup (`"… WHERE id = '" + kid + "'"`) and the `ORDER BY` column in the SQL-mitigation lesson. Both are real injection points.

Measuring this also found a false positive in the new code. A constant query that a formatter split into `"… GRANTEE =" + " ?"` looked like a built string. Literal-only concatenation is now joined before the SQL rules run.

In 2.7.0, 11 flaws were still missed. They needed flow across functions, taint tracking from the request, or rules ANVIL did not have yet (NoSQL, ORM fragments).

ANVIL 2.9.0 follows a value from the web request (a Spring `@RequestParam`, `req.query`, `request.args`, `params[...]` and so on) through up to three helper calls, also across files, to the SQL or shell call:
- **raw-query (4 / 4):** WebGoat's SQL lessons 2–5 pass the request parameter to an `injectableQuery(query)` helper, which runs it with `executeQuery` or `executeUpdate`. All four are now caught on the line that runs the query.
- **cross-function (2 / 4):** WebGoat's command-injection tasks 2 and 3 build a command from the request and hand it to a shared `CommandExecutionService`, which starts `sh -c`. The finding sits on the line that hands the command to the service, where the fix belongs, and names the `ProcessBuilder` call it reaches. Task 3 needs the receiver's declared type to pick the right `search` method out of four.

Still missed:
- **WebGoat task 4:** the value travels in a record field through a deny-list.
- **WebGoat task 5:** the value is carried by a configuration object.
- **RailsGoat:** `select("#{col}")` has no SQL keyword.

Semgrep or CodeQL results can be imported for these with `anvil gate --import-sarif`.

ANVIL 2.10.0 closes two of those three:
- **WebGoat task 4:** the command is built from a record. A helper wraps the request value in `SanitizedPayload(title, …)`, and the caller reads it back with `payload.sanitizedTitle()`. ANVIL now tracks values per record component, for Java and C# records, Kotlin data classes, and Python dataclasses and `NamedTuple`. The helper's deny-list `replace` does not count as cleaning, so the value still counts as request input.
- **RailsGoat:** the admin controller passes request fields to an `Analytics.hits_by_ip` scope lambda, which runs `select("#{col}")`. ANVIL now reads scope lambdas, implicit returns and bare zero-argument helpers. The fragment line gets the new `ANVIL-R013` advisory (medium, low confidence), and the controller line that passes the value gets the high finding.

Still missed: WebGoat task 5, where the value travels inside a configuration object.

Measuring 2.9.0 on these apps also found two false positives in the new code before release. Both are fixed and covered by tests:
- Rails hash conditions, such as `Message.where(id: params[:id])`, are bound by the ORM, so they are not injection.
- A call to the class's own method, such as `super.execute(file, …)`, is not a database driver call.

With them fixed, every new finding in the five apps is a labelled flaw.

Other high or medium findings in these apps are not judged (DVWA 32, PyGoat 7, RailsGoat 15, NodeGoat 1, WebGoat 15), because the apps are full of deliberate flaws of other kinds. Precision is measured on real projects instead. On 18 real repositories (bat, urfave/cli, express, fastapi, flask, gin, prettier, requests, tokio, vite, AutoFixture, click, cobra, gson, ky, okio, ripgrep and rubocop), the new data-flow checks add **0 high findings**. The 2.9.0 request tracking was measured on those 18 plus spring-petclinic, full-stack-fastapi-template and node-express-realworld-example-app: **0 new findings of any severity** on all 21. See also [field-test.md](field-test.md) and [rule-confidence-catalog.md](rule-confidence-catalog.md).

## Correction (14 December 2026)

The original list had two NoSQL entries for NodeGoat's `app/data/allocations-dao.js`: lines 73 and 78. Line 73 sits inside a `/* ... */` block. It is the lesson's commented-out fix, not running code. We removed it, so the list now has 47 flaws, and the 2.6.1 and 2.7.0 rows above keep their original denominators. The real `$where` injection on line 78 stays in the list. ANVIL 2.8.0 catches it with the new `ANVIL-R012` rule, and it does not report the commented-out line, because 2.8.0 also skips code inside block comments.

## Correction (17 December 2026)

We also removed WebGoat `CommandInjectionTask5Service.java:60`, the last flaw 2.10.0 missed. While working on it we found that no request value reaches that shell call:
- Every command it runs is a constant chosen by the server: `"hostname"`, `"whoami"`, or the fixed probe built in `injectionPayload()`.
- The request only picks the execution mode and two true/false settings.

The lesson grades whether the defensive configuration blocks a known payload. It is not an injection from request input, so it does not belong in a list of request-to-sink flaws. A tool that reported it as one would be reporting a false positive.

The list now has 46 flaws. The rows above keep the denominators they were published with, and the last row shows 2.10.0 on the corrected list. Removing a label that a tool misses makes its score look better, so the reasoning is written here and in the `corrections` field of the ground-truth file. Anyone who disagrees can reopen it as an issue.

## Request values that choose a file or a server (30 December 2026)

`ANVIL-R014` to `ANVIL-R017` follow a request value into a file path, a server address, an HTML answer or an object loader. We labelled 18 such flaws in the same five apps by hand, before the rules ran on them. The list is [`request-ground-truth.json`](../benchmarks/vuln-apps/request-ground-truth.json).

```bash
npx tsx scripts/vuln-app-recall.ts <that folder> --requests
```

| | Caught | Inside one function | Across files | In an archive |
|---|---|---|---|---|
| ANVIL 3.4.1 | 1 / 18 | 1 / 10 | 0 / 7 | 0 / 1 |
| New rules, first run | 4 / 18 | 4 / 10 | 0 / 7 | 0 / 1 |
| After we read the misses | **12 / 18** | 9 / 10 | 3 / 7 | 0 / 1 |

The last row is tuned on this list, so the first run says more about code we have not seen. The injection list above stays at 46 / 46.

Still missed:
- **DVWA file inclusion and reflected XSS (4):** the value travels through a global variable from an included file to a template.
- **WebGoat zip slip:** the name comes from inside an uploaded archive.
- **WebGoat XSS lesson 5a:** the text is collected in a `StringBuffer` and sent by a helper of the framework.

### False alarms on real projects

We compared 3.4.1 with the new version on 129 open source projects and read every difference.

| Projects | New findings on the first run | Of these real |
|---|---|---|
| 55 used while tuning | 81 | none that we could confirm; most were Rust table names and placeholders |
| 24 not seen before | 4 | 0 |
| 24 more | 6 | 4 |
| 26 more, at the end | 6 | 0 |

After fixing the general causes, all 129 together have 11 new findings. In 6 of them a request value does reach the file path or address: four in one project that checks only the file ending, one export that puts an ID from the request in a file name, and one form check that contacts an address on purpose. The other 5 are false alarms. "Real" is our reading of the code. We did not attack any of these projects.

**More frameworks, later the same day.** We then added Koa, Hono, Laravel, echo and destructuring (`const { id } = req.params`), and found that `` fetch(`https://${host}/x`) `` had been missed in every project, because the `//` was read as a comment. The first run of these additions gave about 100 false alarms on 79 of the projects, nearly all in RSSHub and Strapi. After fixing the causes, 28 findings are new there: 25 in RSSHub, a program whose work is to fetch the sites that a request names, and 3 elsewhere, of which we could confirm none. 6 more old false alarms are gone. On 19 projects not seen before, the first run gave 1 new finding, and it was false. Both lists of labelled flaws give the same result as before.

The same work removed 54 old high-severity false alarms, 53 of them in one large Rails project. Most were hash conditions such as `where(id: params.ids)`, in service classes where `params` is an ordinary argument.

## Limits

- The ground truth covers each app's injection lessons. It does not cover every injectable line in the app.
- One person labelled it. Corrections are welcome as issues or PRs.
- We wrote the rules and the labels, so this is not an independent benchmark. It is a fixed, public list, and the misses are reported.
