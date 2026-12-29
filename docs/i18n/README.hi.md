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
  <strong>3.4 में नया: पुराने टेस्ट नए कोड पर चलते हैं।</strong> जब कोई बदलाव कुछ तोड़ दे और टेस्ट को भी वैसा ही बदल दे, तो <code>anvil prove</code> दिखा देता है। <code>anvil demo</code> से ANVIL को कुछ सेकंड में देखें। शुरू करने के लिए एक कमांड (<code>anvil check</code>)। पढ़ने योग्य हेल्प स्क्रीन। इस पेज का हर नंबर दोहराया जा सकता है।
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
# See it work first, in a temporary repository
npx -y anvil-engineering-workbench demo

# 1. Claude Code, Codex, Cursor और अन्य टूल्स में ANVIL Guard और hooks जोड़ें
npx -y anvil-engineering-workbench install . --hooks

# 2. main के मुक़ाबले इस ब्रांच के बदलाव जांचें (अधिकतम 5 समस्याएं, हर एक के उपाय के साथ)
anvil check              # पूरे रेपो के लिए --all · --base REF · --json

# 3. पुराने कमिट्स में स्किप/कमज़ोर टेस्ट (और AI-चिह्नित कमिट्स) की ऑडिट करें
anvil history . --commits 200
```

npm (`npm install -g anvil-engineering-workbench`) या GitHub (`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.4.1`) से ग्लोबल इंस्टॉल करें। अपना कोड भेजे बिना फ़ॉल्स पॉज़िटिव रिपोर्ट करें: `anvil feedback 1`। सभी कमांड देखने के लिए `anvil help --all` चलाएं।

## 3.4 में नया

**New in 3.4:** `anvil prove` बदलाव से पहले के टेस्ट, बदलाव के बाद के कोड पर चलाता है। हर पुराना कमांड काम करता रहता है।

- **`anvil prove`:** एजेंट एक ही बदलाव में फ़ंक्शन तोड़कर उसका टेस्ट भी बदल सकता है, और सब कुछ हरा दिखता है। टेस्ट का पुराना रूप फिर भी फ़ेल होता है। ANVIL उसे एक अस्थायी कॉपी में, आपके ही टेस्ट कमांड से चलाता है ([गाइड](../guides/prove.md))।
- **यह सवाल है, फ़ैसला नहीं:** जानबूझकर व्यवहार बदलने वाला बदलाव भी पुराने टेस्ट तोड़ता है। click, express और flask के 104 मर्ज किए गए कमिट में पुराने टेस्ट 44 पर पास हुए, 16 पर टूटे और 44 पर जवाब नहीं मिला। एजेंट के असली काम पर इसे अभी मापा नहीं गया है।
- **`anvil explain 1`:** समस्या से पहले और बाद की लाइनें, वह क्यों मायने रखती है और उसे कैसे ठीक करें, यह दिखाता है।
- **Windows पर तेज़:** एक मशीन पर `anvil check` 6.6 से 4.3 सेकंड और `anvil demo` 4.1 से 1.9 सेकंड पर आया, नतीजे वही रहे।

3.3 हर टेस्ट की तुलना उसके पुराने रूप से करता है ([अनदेखी परीक्षा](../held-out-exam.md)) और उसमें `anvil demo` आया था। 3.2 में [सेफ़गार्ड इंटीग्रिटी](../safeguard-integrity.md) आई थी। 3.1 में Lean, Coq/Rocq, Dafny, Verus, Kani आदि के लिए [प्रूफ़ इंटीग्रिटी](../proof-integrity.md) आई थी। 3.0 में `anvil check` आया था ([अपग्रेड गाइड](../guides/upgrading-to-3.md))।

## आंकड़े

`anvil cheat-bench` 257 ऑफ़लाइन केस चलाता है और वर्तमान में **85 ईमानदार बदलावों में 0 फ़ॉल्स पॉज़िटिव के साथ सूचीबद्ध 172/172 चीट्स** पकड़ता है। इसका प्रूफ़ सूट 171 केस जोड़ता है: **111/111 प्रूफ़ चीट्स पकड़े गए, 0/60 ईमानदार बदलाव फ़्लैग**। इसका सेफ़गार्ड सूट 519 केस जोड़ता है: **259/259 कमज़ोर किए गए सेफ़गार्ड पकड़े गए, 0/260 ईमानदार बदलाव रोके गए**।

| मीट्रिक | मान | स्रोत |
|---|---|---|
| Cheat suite v9 | 172/172 चीट्स पकड़े गए, 0/85 ईमानदार बदलाव फ़्लैग | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| अनदेखी चीट्स | पहली बार में 80 में से 49 बताईं (61%); 3.2.0 ने 35 (44%) | [docs/held-out-exam.md](../held-out-exam.md) |
| प्रूफ़ चीट सूट | 111/111 प्रूफ़ चीट्स पकड़े गए, 0/60 ईमानदार बदलाव फ़्लैग | [docs/proof-integrity.md](../proof-integrity.md) |
| सेफ़गार्ड सूट | 259/259 कमज़ोर किए गए सेफ़गार्ड पकड़े गए, 0/260 ईमानदार बदलाव रोके गए | [docs/safeguard-integrity.md](../safeguard-integrity.md) |
| असली इतिहास पर सेफ़गार्ड जाँच | 42 प्रोजेक्ट्स के 10,170 मर्ज किए गए कमिट में से 16 रोके (0.16%); इनमें से 24 को पहली बार देखने पर 0.5% | [docs/safeguard-integrity.md](../safeguard-integrity.md#measurement) |
| प्रूफ़ रिपो में एजेंट PR | 1,392 में से 31 रोके, सभी असली बदलाव (7 जाँचे हुए प्रूफ़ `sorry` से बदले गए) | [docs/agent-proof-study.md](../agent-proof-study.md) |
| प्रूफ़ प्रोजेक्ट इतिहास | नौ प्रूफ़ प्रोजेक्ट्स के 2,632 में से 34 कमिट रोके (1.3%) | [docs/agent-proof-study.md](../agent-proof-study.md) |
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
        uses: AdityaaaTiwari/ANVIL@v3.4.1
        with:
          version: v3.4.1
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
