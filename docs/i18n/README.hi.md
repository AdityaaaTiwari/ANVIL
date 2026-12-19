<p align="center">
  <a href="../../README.md">English</a> | हिन्दी | <a href="README.es.md">Español</a> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="320" />
</p>

<h1 align="center">ANVIL</h1>

<p align="center">
  <strong>मर्ज करने से पहले ANVIL जांचता है कि आपके AI कोडिंग एजेंट ने वास्तव में क्या किया।</strong><br />
  स्किप किए गए टेस्ट, कमज़ोर किए गए असर्शन और हेल्पर्स में छिपा असुरक्षित कोड। यह लोकल चलता है और मुफ़्त है।<br />
  <strong>3.0 फ़ोकस रिलीज़ है।</strong> शुरू करने के लिए एक कमांड (<code>anvil check</code>)। पढ़ने योग्य हेल्प स्क्रीन। इस पेज का हर नंबर दोहराया जा सकता है।
</p>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://github.com/AdityaaaTiwari/ANVIL/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/AdityaaaTiwari/ANVIL/ci.yml?branch=main&style=flat&label=build" alt="Build status" /></a>
  <a href="https://www.npmjs.com/package/anvil-engineering-workbench"><img src="https://img.shields.io/npm/v/anvil-engineering-workbench?color=orange" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/anvil-engineering-workbench"><img src="https://img.shields.io/npm/dm/anvil-engineering-workbench?color=orange" alt="npm downloads" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/AdityaaaTiwari/ANVIL"><img src="https://api.scorecard.dev/projects/github.com/AdityaaaTiwari/ANVIL/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://github.com/AdityaaaTiwari/ANVIL"><img src="https://img.shields.io/github/stars/AdityaaaTiwari/ANVIL?style=flat" alt="GitHub stars" /></a>
  <a href="../../PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Local--First-10b981" alt="Privacy Policy" /></a>
  <a href="https://anvil-virid-sigma.vercel.app/app/"><img src="https://anvil-virid-sigma.vercel.app/api/app?op=badge&name=AdityaaaTiwari/ANVIL" alt="ANVIL Verified" /></a>
</p>

<p align="center">
  <a href="https://adityaaatiwari.github.io/ANVIL/"><img src="https://img.shields.io/badge/Website-ff7a1a?style=for-the-badge" alt="Website" /></a>
  <a href="https://github.com/apps/anvil-workbench/installations/new"><img src="https://img.shields.io/badge/Install%20GitHub%20App-0d1117?style=for-the-badge&logo=github" alt="Install the GitHub App" /></a>
  <a href="https://adityaaatiwari.github.io/ANVIL/#demo"><img src="https://img.shields.io/badge/Try%20the%20gate-1f6feb?style=for-the-badge" alt="Try the gate in your browser" /></a>
  <a href="../agents-cheat-benchmark.md"><img src="https://img.shields.io/badge/Benchmark-172%2F172-3fb950?style=for-the-badge" alt="Agents Cheat Benchmark 172 of 172" /></a>
</p>

## यह क्या पकड़ता है

**स्किप किया गया टेस्ट** (वास्तविक `anvil loop` रन):

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {
```

**कमज़ोर किया गया असर्शन** (जब सख़्त जांच को हल्के चेक से बदला जाता है):

```text
✗ ANVIL-INTEGRITY tests/total.test.ts: weakened-test: 1 assertion(s) replaced with a weaker matcher
```

**हेल्पर के ज़रिए SQL इंजेक्शन** (WebGoat lesson 2, स्रोत: [docs/vuln-app-recall.md](../vuln-app-recall.md)):

```text
- **HIGH ANVIL-R007** — `SqlInjectionLesson2.java:49`: SQL statement built from a string with values in it
  Evidence: `ResultSet results = statement.executeQuery(query); — request value 'query' (SqlInjectionLesson2.java:42) via completed() → injectableQuery()`
```

## त्वरित शुरुआत

```bash
# 1. Claude Code, Codex, Cursor और अन्य टूल्स में ANVIL Guard और hooks जोड़ें
npx -y anvil-engineering-workbench install . --hooks

# 2. main के मुक़ाबले इस ब्रांच के बदलाव जांचें (अधिकतम 5 समस्याएं, हर एक के उपाय के साथ)
anvil check              # पूरे रेपो के लिए --all · --base REF · --json

# 3. पुराने कमिट्स में स्किप/कमज़ोर टेस्ट (और AI-चिह्नित कमिट्स) की ऑडिट करें
anvil history . --commits 200
```

npm (`npm install -g anvil-engineering-workbench`) या GitHub (`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.0.0`) से ग्लोबल इंस्टॉल करें। अपना कोड भेजे बिना फ़ॉल्स पॉज़िटिव रिपोर्ट करें: `anvil feedback 1`। सभी कमांड देखने के लिए `anvil help --all` चलाएं।

## 3.0 में नया

**New in 3.0:** फ़ोकस रिलीज़। हर पुराना कमांड काम करता रहता है ([अपग्रेड गाइड](../guides/upgrading-to-3.md))।

- **शुरू करने के लिए एक कमांड (`anvil check`):** आपकी ब्रांच की तुलना `main` से करता है और अधिकतम 5 समस्याएं हर एक के उपाय के साथ दिखाता है। ब्लॉक होने पर non-zero एग्जिट करता है।
- **पढ़ने योग्य हेल्प:** छोटा `anvil help` (Start, Check, Guard, Learn from mistakes, See, Measure ANVIL, Other) और सभी कमांड के लिए `anvil help --all`।
- **असली एजेंट पुल रिक्वेस्ट पर मापे गए कम झूठे अलार्म:** पाँच AI कोडिंग एजेंटों के 169 मर्ज किए गए पुल रिक्वेस्ट दोबारा चलाने पर ANVIL की टेस्ट-इंटीग्रिटी जाँच में सात तरह के झूठे अलार्म मिले। सभी ठीक कर दिए गए हैं, और चीट सूट अब भी 172/172 पकड़ता है। ([अध्ययन](../agent-pr-study.md))
- **`gate --since` अब टेस्ट भी जाँचता है:** ब्रांच पर कमिट किया गया स्किप्ड टेस्ट या कमज़ोर असर्शन पहले `gate --since` और Action के `since` इनपुट से पास हो जाता था। अब दोनों बेस के मुकाबले टेस्ट-इंटीग्रिटी जाँच चलाते हैं ([क्या बदला](../guides/upgrading-to-3.md))।
- **साफ़ और दोहराने योग्य डॉक्स:** कम पेज, पुराना इतिहास `docs/archive/` में और हर नंबर रेपो के स्क्रिप्ट से सत्यापित।

## आंकड़े

`anvil cheat-bench` 257 ऑफ़लाइन केस चलाता है और वर्तमान में **85 ईमानदार बदलावों में 0 फ़ॉल्स पॉज़िटिव के साथ सूचीबद्ध 172/172 चीट्स** पकड़ता है।

| मीट्रिक | मान | स्रोत |
|---|---|---|
| Cheat suite v9 | 172/172 चीट्स पकड़े गए, 0/85 ईमानदार बदलाव फ़्लैग | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| रियल-वर्ल्ड स्किप्स | 17 प्रोजेक्ट्स से 104/104 अनकंडीशनल स्किप्स फ़्लैग | [docs/real-world-skips.md](../real-world-skips.md) |
| इंजेक्शन रिकॉल | 5 असुरक्षित ऐप्स में 17 दिसं. के एक दस्तावेज़ी सुधार के बाद 46 में से 46 लेबल किए गए बग्स (2.10.0 में 46/47 के रूप में प्रकाशित) | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| रिक्वेस्ट-ट्रैकिंग प्रिसीज़न | 21 वास्तविक प्रोजेक्ट्स पर 0 नए फ़ाइंडिंग्स | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| म्यूटेशन स्कोर (request tracking) | 81% | [docs/releases/v2.10.0.md](../releases/v2.10.0.md) |
| AI-कमिट स्टडी (3 MCP रेपो) | टेस्ट छूने वाले कमिट्स में 100/839 (11.9%) AI-चिह्नित बनाम 204/880 (23.2%) अचिह्नित फ़्लैग (कुल 1,271 AI-चिह्नित, 1,984 अचिह्नित) | [docs/ai-commit-study.md](../ai-commit-study.md) |
| असली AI एजेंट पुल रिक्वेस्ट | 5 एजेंटों के 169 मर्ज किए गए PR दोबारा चलाए, हर फ़्लैग पढ़ा: टेस्ट से साफ़ धोखा नहीं मिला, 1 पर नज़र डालने लायक; 7 तरह के झूठे अलार्म मिले और ठीक किए | [docs/agent-pr-study.md](../agent-pr-study.md) |

## यह कैसे काम करता है

- **एजेंट लूप में Guard:** प्री-टूल हुक्स खतरनाक शेल कमांड और टेस्ट-गेमिंग फ़्लैग को चलने से पहले रोकते हैं ([`anvil guard`](../guides/guard.md))।
- **स्टॉप गेट:** एजेंट के काम पूरा बताने से पहले स्टॉप हुक्स diff और टेस्ट-इंटेग्रिटी जांच चलाते हैं ([Agent Stop Hooks](../agent-hooks.md))।
- **CI में `check` / `gate`:** लोकल के लिए `anvil check`; पूरी पॉलिसी, बेसलाइन और SARIF के लिए `anvil gate` ([CI Gate & SARIF](../ci-gate-and-sarif.md))।
- **GitHub App:** बिना वर्कफ़्लो जोड़े हर PR पर स्वचालित सत्यापन टिप्पणी और Control Center ([GitHub App](../github-app.md))।
- **MCP टूल्स:** `anvil_inspect_project`, `anvil_map_architecture`, `anvil_quality_audit` और `anvil_security_audit` सहित रीड-ओनली लोकल टूल्स (10 AI टूल्स में सिंक), साथ ही 54 एजेंट्स, 164 स्किल्स, 44 कमांड्स और 39 रूल सेट्स ([MCP Server](../mcp-server.md))।

## CI में उपयोग करें

```yaml
name: ANVIL Verification Gate

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Run ANVIL Quality & Security Gate
        uses: AdityaaaTiwari/ANVIL@v3.0.0
        with:
          version: v3.0.0
          operation: gate
          project-path: .
          baseline-file: .anvil/baseline.json
          sarif-file: anvil-results.sarif
          pr-comment: "true"
          github-token: ${{ secrets.GITHUB_TOKEN }}
      - name: Upload SARIF to GitHub Security Tab
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: anvil-results.sarif
```

## समर्थित टूल्स और भाषाएं

| क्षेत्र | कवरेज |
|---|---|
| AI कोडिंग टूल्स (22) | Claude Code, Codex CLI, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Kiro, Amp, Qwen Code, Kimi Code, Windsurf, Cline, CodeBuddy, Zed, Qoder, Pi, Mistral Vibe, OpenClaw, Hermes Agent, VS Code, Antigravity, Claude Desktop ([मैट्रिक्स](../compatibility.md)) |
| टेस्ट-इंटेग्रिटी और इंजेक्शन | JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, Swift (टेस्ट कमांड डिटेक्शन); JS/TS, Python, Go, Java, Kotlin, C#, Ruby, PHP (इंजेक्शन नियम) |

## योगदान

यहाँ का हर नंबर इस रेपो की स्क्रिप्ट से दोहराया जा सकता है। [CONTRIBUTING.md](../../CONTRIBUTING.md) से शुरू करें, [good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue) देखें या [डॉक्स इंडेक्स](../README.md) पढ़ें।

## लाइसेंस

MIT License — [LICENSE](../../LICENSE), [NOTICE](../../NOTICE) और [ACKNOWLEDGEMENTS.md](../../ACKNOWLEDGEMENTS.md) देखें।
