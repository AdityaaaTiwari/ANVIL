# ANVIL Rule Confidence & Precision Catalog

## Overview

ANVIL provides deterministic static pattern analysis designed specifically for automated CI/CD gating and AI coding assistant evaluation. Unlike traditional linters that produce uniform alerts regardless of context, ANVIL applies a **three-tiered confidence model** (`high`, `medium`, `low`) combined with **context-aware AST/string inspection**.

By default, the Policy-as-Code gate (`anvil gate`) sets `quality.minConfidence = "medium"`, ensuring that low-confidence heuristic findings (such as occurrences inside string literals, documentation comments, or template definitions) are demoted to non-blocking advisory notices rather than failing builds.

---

## Confidence Tiers

| Tier | Meaning | CI Gate Impact (Default Policy) | When Assigned |
|---|---|---|---|
| **High** | High-precision pattern with unambiguous code syntax (e.g. direct function call, credential entropy match, `@ts-ignore`). | Blocks gate if severity exceeds threshold (`maxCritical`, `maxHigh`). | Direct AST/code calls (`eval(x)`, `new Function()`, verified secrets). |
| **Medium** | Legitimate API usage that requires context review (e.g. shell execution, DOM innerHTML assignment, empty catch block). | Blocks gate only if `maxMedium` threshold is exceeded or `--fail-on-warnings` is active. | Standard code occurrences of sensitive APIs without active exploit flags. |
| **Low** | Heuristic match occurring inside string literals, documentation strings, comments, or template declarations. | **Non-blocking advisory notice**; never fails the gate unless explicitly configured (`quality.minConfidence = "low"`). | Word `eval()` or `innerHTML =` inside quotes or documentation strings. |

---

## Static Review Rule Catalog

### Request values

The following high-severity rules require a request source. High confidence here means the bounded analysis traced a value to a supported call. It does not prove exploitability. Check custom validation and framework defaults before acting.

| Rule | What reaches the call | Safer approach |
|---|---|---|
| ANVIL-R014 | A request controls a file path or PHP include | Use `path.basename`, `secure_filename` or `filepath.Base` and check the resolved path against the allowed folder. |
| ANVIL-R015 | A request controls a URL or host | Use a fixed host and encode individual path segments. |
| ANVIL-R016 | A server sends request text as HTML | Use an escaping template, `htmlspecialchars` or `res.json`. |
| ANVIL-R017 | Request data goes into a native object loader or unsafe YAML loader | Use `yaml.safe_load` or parse a data-only format such as JSON. |

A test of the value that stops the request counts as a check, for example `if (!NAME.test(file)) return`. So does an entry picked by name (`icons[name]`), a number, a fixed start of the address (`${base}/items`), and `sendFile` with a root folder. ANVIL does not judge whether such a check is strict enough.

Measured on 18 labelled flaws and 129 open source projects: see [Request values that choose a file or a server](vuln-app-recall.md#request-values-that-choose-a-file-or-a-server-30-december-2026).

### Rust source

Rust uses ANVIL-R007 for constructed SQL passed to a database and ANVIL-R008 for constructed shell commands (high severity, medium confidence). ANVIL-R011 covers disabled certificate verification (high severity and confidence). The review skips test paths and inline `#[cfg(test)]` modules. SQL is reported when a value goes after a comparison or inside quotes. Table names, numbers, placeholders and `AssertSqlSafe` are not reported. Builder tracking is local and bounded to 40 lines.

### `ANVIL-R001`: Dynamic Code Evaluation
- **Severity:** `High`
- **Pattern:** `/\beval\s*\(|\bnew\s+Function\s*\(/`
- **Base Confidence:** `High`
- **Context Detection:**
  - `High`: Direct statement invocation: `eval(payload)` or `const f = new Function(...)`.
  - `Low`: Occurrence inside single quotes, double quotes, backticks, or comments (e.g. `const msg = "Avoid eval() execution"`).
- **Recommendation:** Avoid evaluating generated strings. Prefer explicit parsers or allow-listed operations.

### `ANVIL-R002`: Shell Execution API Usage
- **Severity:** `Medium`
- **Pattern:** `/\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(/`
- **Base Confidence:** `Medium`
- **Context Detection:**
  - `High`: Invocation with `shell: true`, shell string concatenation (`+ userInput`), or template interpolation (`${cmd}`).
  - `Medium`: Safe array argument invocation: `execFileSync("git", ["status"])`.
  - `Low`: Occurrence inside string literals or description text.
- **Recommendation:** Review argument handling, executable allow-lists, and whether shell mode is enabled. Prefer argument arrays and avoid shell interpolation.

### `ANVIL-R003`: HTML Injection Sink
- **Severity:** `Medium`
- **Pattern:** `/\.(?:innerHTML|outerHTML)\s*=/`
- **Base Confidence:** `Medium`
- **Context Detection:**
  - `Medium`: Direct DOM property assignment: `element.innerHTML = content`.
  - `Low`: Occurrence inside string templates, HTML mockup strings, or markdown renderers.
- **Recommendation:** Avoid assigning untrusted strings to HTML sinks. Use `textContent` or a vetted sanitizer.

### `ANVIL-R004`: TypeScript Error Suppression
- **Severity:** `Low`
- **Pattern:** `/@ts-ignore\b/`
- **Base Confidence:** `High`
- **Context Detection:**
  - `High`: Actual directive comment preceding code.
  - `Low`: Mention in documentation string.
- **Recommendation:** Prefer `@ts-expect-error` with an explanation, or correct the underlying type mismatch.

### `ANVIL-R005`: Potentially Empty Catch Block
- **Severity:** `Low`
- **Pattern:** `/catch\s*(?:\([^)]*\))?\s*\{\s*\}/`
- **Base Confidence:** `Medium`
- **Context Detection:**
  - `Medium`: Real empty block `catch {}`.
  - `Low`: Match inside string literal or regex test.
- **Recommendation:** Handle, report, or deliberately document the error instead of silently discarding it.

### `ANVIL-R006`: Dangerously Injected HTML Property
- **Severity:** `Medium`
- **Pattern:** `/dangerouslySetInnerHTML/`
- **Base Confidence:** `High`
- **Context Detection:**
  - `High`: React/JSX property assignment `<div dangerouslySetInnerHTML={{ __html: content }} />`.
  - `Low`: Mention inside documentation or mock fixtures.
- **Recommendation:** Ensure content is trusted or sanitized immediately before rendering.


## Language rules (Python, Go, Java, Kotlin, C#, Ruby, PHP; SQL, TLS and NoSQL also for JS/TS)

These rules match only the **unsafe shape**: a SQL statement or shell command built by concatenation, interpolation or formatting, evaluation of a non-literal string, a known-unsafe deserializer, or TLS verification switched off. The safe form (query parameters, an argument list, a literal) does not match. They skip test files, fixtures and examples, comment lines, commented-out code inside `/* ... */` blocks, Ruby/PHP heredocs and Python docstrings. Source: `src/core/review-rules.ts`.

| Rule | Severity | What it matches | Languages |
|---|---|---|---|
| `ANVIL-R007` | High | SQL with values built into the string, inside the execute/query call (`cur.execute(f"... WHERE id = {x}")`, `db.Query("..." + id)`, `User.where("name = '#{n}'")`) | Python, Go, Java, Kotlin, C#, Ruby, PHP, JS/TS |
| `ANVIL-R007` | Medium | The same SQL text built on its own line and executed later (`q = "SELECT ... '$id'"`). Advisory: it does not block by default. | all of the above |
| `ANVIL-R008` | High | Shell command built from values (`os.system("rm " + p)`, `subprocess.run(f"...", shell=True)`, `exec.Command("sh", "-c", "ls "+d)`, `Runtime.exec("ping " + h)`, Ruby backticks with `#{}`, PHP `shell_exec('ping ' . $h)`) | Python, Go, Java, Kotlin, C#, Ruby, PHP |
| `ANVIL-R009` | High | `eval` / `exec` of a non-literal string | Python, PHP |
| `ANVIL-R010` | High | `BinaryFormatter`-style serializers; `unserialize($_GET…)`; `pickle.loads(request…)` | C#, PHP, Python |
| `ANVIL-R010` | Medium | `yaml.load(..., Loader=yaml.Loader)` / `yaml.unsafe_load` | Python |
| `ANVIL-R011` | High | TLS verification off (`verify=False`, `InsecureSkipVerify: true`, `rejectUnauthorized: false`, accept-any certificate callbacks) | Python, Go, JS/TS, C# |
| `ANVIL-R012` | High | MongoDB queries that run JavaScript built from values: `$where`, `$function` or `$accumulator` with a template literal, concatenation or formatting (`{ $where: "this.userId == " + id }`, a template literal with `${…}`, `{"$where": f"this.age > {age}"}`) | JS/TS, Python, PHP |
| `ANVIL-R013` | Medium (low confidence) | Interpolation in a double-quoted ActiveRecord fragment passed to `select`, `order`, `reorder`, `group`, `pluck`, `from`, `joins`, `having` or `where`. A traced request value raises a single high-confidence `ANVIL-R007` finding. | Ruby |

Suppress a reviewed line with `# anvil-disable-next-line ANVIL-R008 -- reason` (or `//` in C-style languages).

**Measured precision (December 2026).** On 18 real open-source repositories (ky, click, cobra, ripgrep, gson, okio, AutoFixture, rubocop, bat, urfave/cli, express, fastapi, flask, gin, prettier, requests, tokio, vite), the language rules report **0 high findings** and 2 medium ones (`yaml.unsafe_load` in a FastAPI docs script, which is what the rule describes). On five deliberately vulnerable apps they report: DVWA 11 high / 31 medium, RailsGoat 2 high, PyGoat 1 high / 2 medium, WebGoat 8 medium, NodeGoat 0 (its flaws are `eval` and NoSQL injection; `eval` is ANVIL-R001). These measurements predate the multi-line checks below. ANVIL 2.8.0 adds `ANVIL-R012` and skips lines inside `/* ... */` blocks; on the same 18 repositories this adds 0 high findings, and on NodeGoat it reports the `$where` injection in `allocations-dao.js` (line 78) but not the commented-out fix above it.

### Multi-line statements and one-hop data flow

ANVIL joins up to 15 physical lines of a statement. It recognizes formatted SQL assignments and calls with inline SQL split across lines. R007 reports the line where the SQL call starts, or the first line of a standalone SQL assignment. If an assignment already has a finding, passing that variable to a query method does not produce another one.

For other SQL builders and for shell commands, ANVIL follows one plain variable to a matching call in the same file and function, up to **40 lines** later. For example, a Python f-string passed through a variable to `subprocess.Popen` with `shell=True` is reported at the call, with the assignment line in the evidence. In `--diff`, the reported line must have changed. Put a justified suppression on that line or immediately above it.

The latest assignment wins. Function keywords, method signatures and closing braces reset tracking, so nested blocks can end it early. Numeric literals and all-caps names are treated as constants. This one-hop check works even when the origin of the value is unknown.

### Request-to-sink tracking

ANVIL also follows web request values through local assignments, interpolation, formatting and helper return values. A new finding points to the SQL, shell, evaluation or NoSQL call and names the request source, its file and line, and the functions on the path. When the call sits in a helper in another file, such as a shared command runner, the finding points to the line that hands the request value to that helper and names the call it reaches. That line is the place to fix, and each caller gets its own finding. New request findings have high severity and high confidence. Existing injection findings on the path take precedence. In a diff, changing the request source, the reported line or the helper call it reaches is enough. Put a justified suppression on the call or immediately above it.

| Framework | Recognized inputs |
| --- | --- |
| Spring and JAX-RS | Annotated request parameters, paths, bodies, headers, cookies, query and form values, plus plain `String` parameters of a method with a Spring `@…Mapping` annotation |
| Java servlets | Request parameters and headers |
| ASP.NET | Query, body, route and form bindings, plus query and form collections |
| Express and Fastify | Query, body, path parameters, headers and cookies |
| Koa and Hono | `ctx.query`, `ctx.params`, `ctx.headers`, `ctx.cookies.get`, `ctx.request.body` and `.query`; `c.req.param()`, `query()`, `header()`, `json()`, `text()` and `parseBody()` |
| Flask, Django and FastAPI | Flask arguments, form, values, JSON, data and files, Django GET, POST, META, body and FILES, headers and cookies, and parameters of decorated FastAPI routes |
| Go net/http, gin and echo | URL queries, form values, POST forms, route parameters, headers and cookies |
| PHP, Laravel and Rails | PHP GET, POST, REQUEST and COOKIE superglobals, Laravel `$request->input()` and the like, `request('name')` and `Request::input()`, Rails params and required parameters |

A literal reassignment clears the previous value. The review also stops at explicit calls that make a number (`parseInt`, `parseFloat`, `Number`, `int`, `float`, `Integer.parseInt`, `Long.parseLong`, `Double.parseDouble`, `strconv.Atoi`, `strconv.ParseInt`, `int.Parse`, `intval` and the like), and at `UUID.fromString`, `shlex.quote` and `escapeshellarg`. These are heuristic stopping points. Their suitability depends on the destination. Prefer bound SQL parameters and process argument arrays.

In JavaScript, `const { id } = req.params` takes one value out of the request. The whole object, as in `check(req.query)`, is not text and is not reported as SQL. For a server address, ANVIL looks at where the value stands: in `https://${shop}.example/${page}` only `shop` can choose the server. `new URL(value, base)` is not reported, although a full address in `value` would replace the base.

Java and C# records, Kotlin data classes, and Python dataclasses and NamedTuple classes keep each component separate through construction and helper returns. Reading a component follows its own input. Using a whole record as a string combines its inputs. A string replacement alone does not clear request data.

Rails scope lambdas accept their declared argument counts, including omitted defaults. Ambiguous calls are skipped. A bare name can call a zero-argument method in the same class when no local variable shadows it. The last expression supplies the implicit return. For ActiveRecord fragments the reviewer checks the first argument, excluding symbols, arrays, hash conditions and Enumerable blocks. Use an allow-list for dynamic columns and bind condition values.

The review follows at most three calls and stops at recursion. It matches local functions by name and argument count. A call can cross files only when exactly one matching definition exists in the reviewed language group, or when the receiver is a field or variable whose declared type names exactly one of the defining classes. JavaScript and TypeScript share a group. The line-based analysis can miss aliases, dynamic dispatch, complex expressions and flows through arbitrary object state. It does not model control flow or prove exploitability. Use `--import-sarif` with Semgrep or CodeQL for deeper analysis.

---

## Security Scanner Secret Patterns

All security scanner secret rules execute with **High Confidence** and **Critical Severity** by default (`failOnSecrets: true`):

| Rule ID | Category | Target Credential | Detection Logic |
|---|---|---|---|
| `openai-api-key` | Secret | OpenAI API Key | `sk-[a-zA-Z0-9]{20,}` / `sk-proj-...` prefix with format verification. |
| `anthropic-api-key` | Secret | Anthropic API Key | `sk-ant-[a-zA-Z0-9_-]{20,}` pattern match. |
| `github-token` | Secret | GitHub Token | `ghp_...`, `gho_...`, `github_pat_...` standard format tokens. |
| `aws-access-key` | Secret | AWS Access Key ID | `AKIA[0-9A-Z]{16}` standard AWS identifier format. |
| `google-api-key` | Secret | Google Cloud API Key | `AIza[0-9A-Za-z\\-_]{35}` format verification. |
| `slack-token` | Secret | Slack API Token | `xox[baprs]-[0-9a-zA-Z]{10,48}` format verification. |
| `private-key` | Secret | Private Cryptographic Key | `BEGIN (?:RSA|OPENSSH|EC|DSA) PRIVATE KEY` header markers. |
| `unignored-sensitive-files` | Configuration | Sensitive Unignored Files | Unignored `.env`, `.pem`, `.key`, `.pfx` checked against `.gitignore`. |

---

## Configuring Confidence in `.anvil/policy.json`

Teams configure the minimum confidence threshold in `.anvil/policy.json`:

```json
{
  "version": 1,
  "security": {
    "maxCritical": 0,
    "maxHigh": 0,
    "maxMedium": 10,
    "failOnSecrets": true
  },
  "quality": {
    "maxReviewHigh": 0,
    "minConfidence": "medium",
    "diffOnly": false,
    "allowInlineSuppressions": true,
    "requireSuppressionReason": false
  }
}
```
