<div align="center">

# dsh-permission-rules

**DeepSeek Harness के लिए डिक्लेरेटिव अनुमति नियम और प्रोसेस-स्तरीय नेटवर्क पॉलिसी मिडलवेयर**

`DSH >=0.3.0-rc.4 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · **हिन्दी** · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<p align="center">
  <img src="docs/assets/dsh-permission-rules-shot01-settings-editor.png" alt="dsh-permission-rules Settings Permission Rules संपादक और प्रॉक्सी श्वेतसूची" width="100%">
  <br><sub>वास्तविक DSH Web UI: <code>Settings → Permission Rules</code> YAML नियम संपादक और स्थानीय HTTP/CONNECT प्रॉक्सी</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot02-rules-test-deny.png" alt="dsh-permission-rules /rules test deny निर्णय और शेल विश्लेषण" width="100%">
      <br><sub><code>/rules test</code> ड्राई-रन में <code>deny</code> निर्णय, नियम स्रोत और शेल डी-ऑब्फ़स्केशन</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/dsh-permission-rules-shot03-rules-doctor.png" alt="dsh-permission-rules /rules doctor और /rules decisions ऑडिट लॉग" width="100%">
      <br><sub><code>/rules doctor</code> और <code>/rules decisions</code> में अपरिवर्तनीय सुरक्षा बेसलाइन व हालिया ऑडिट लॉग</sub>
    </td>
  </tr>
</table>

<!-- automd:compat -->
> संगतता: DSH `>=0.4.0-rc.1 <0.5.0-0` (`0.4.1-alpha.1` और डिफ़ॉल्ट PTC `run_code` में मोनोटोनिक `tools/pre-execute` / `ctx.tools.guard()` के अनुकूल) · Node `^24.22.3 || >=26.13.1` · `Apache-2.0` · सत्यापित `dsh-v0.4.1-alpha.1` (2026-12-29)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> कुल npm डाउनलोड: **37,239** (2026-08-14 से 2026-12-21, आधिकारिक npm आँकड़े)
<!-- /automd:npm-downloads -->

## समस्या और उद्देश्य

केवल सिस्टम प्रॉम्प्ट से एजेंट को खतरनाक कमांड या अनधिकृत नेटवर्क कॉल से रोकना न तो निश्चित है और न ही ऑडिट योग्य। `dsh-permission-rules` `tools/pre-execute` पर क्रमबद्ध YAML `allow` / `deny` / `ask` नियम श्रृंखला लागू करता है, मोनोटोनिक `ctx.tools.guard()` और अंतर्निहित उच्च-जोखिम बेसलाइन जोड़ता है, लोकल HTTP/CONNECT प्रॉक्सी से शेल उप-प्रक्रिया ट्रैफ़िक नियंत्रित करता है और Web UI में `Settings → Permission Rules` एडिटर देता है।

- **शून्य कॉन्टेक्स्ट ब्लोट**: कोई अतिरिक्त मॉडल टूल या सिस्टम प्रॉम्प्ट नहीं जोड़ता; शुद्ध इन-मेमोरी फ़र्स्ट-मैच मूल्यांकन, शून्य LLM कॉल।
- **एंटी-ऑब्फ़स्केशन और लूपबैक सुरक्षा**: शेल `argv` टोकन (अनकोटेड `$(...)` व बैकटिक कमांड सब्स्टिट्यूशन सहित) जाँचता है और IPv4 / IPv6 / IPv4-mapped IPv6 (`::ffff:127.x.x.x` / `::ffff:7fxx:xxxx`) लूपबैक शॉर्ट-सर्किट को सामान्य नियमों से पहले लागू करता है।
- **मोनोटोनिक अस्वीकृति व आत्म-सुरक्षा**: `deny` `ctx.tools.guard()` द्वारा मोनोटोनिक रूप से लागू होता है; अंतर्निहित बेसलाइन डिफ़ॉल्ट रूप से अपरिवर्तनीय (`builtin.immutable: true`) और पॉलिसी/ऑडिट फ़ाइलें `protectPolicyFiles` द्वारा सुरक्षित हैं।

## आर्किटेक्चर और डेटा प्रवाह

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-permission-rules-flow-v5-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-permission-rules-flow-v5-light.svg">
  <img alt="dsh-permission-rules दोहरे चैनल टूल और नेटवर्क पॉलिसी आर्किटेक्चर" src="docs/assets/dsh-permission-rules-flow-v5-light.svg" width="100%">
</picture>

1. **टूल निर्णय चैनल**: प्रत्येक कॉल `tools/pre-execute` से क्रमबद्ध नियम श्रृंखला में जाती है और `tools` / `agents` / `params` / `paths` / `effects` / `profiles` / `when` मिलान के आधार पर `allow` (`next()`), `deny` (मोनोटोनिक ब्लॉक) या `ask` (आधिकारिक अनुमोदन सीम) तय करती है।
2. **प्रोसेस-स्तरीय नेटवर्क प्रॉक्सी**: लोकल HTTP/CONNECT प्रॉक्सी `deny-all`, `whitelist`, `allow-all` और `auto` मोड, लूपबैक शॉर्ट-सर्किट, `domains`/`ips`/`ports`/`schemes` मिलान व अपस्ट्रीम प्रॉक्सी चेनिंग से शेल ट्रैफ़िक नियंत्रित करता है।
3. **हॉट रीलोड, कोटा और ऑडिट**: Chokidar नियम परिवर्तन पर हॉट रीलोड करता है (त्रुटिपूर्ण नियम अलग कर), प्रति-टूल `quotas` लागू करता है और सभी निर्णय ऑडिट लॉग व वैकल्पिक JSONL लेजर में सहेजता है।

## त्वरित शुरुआत

### 1. प्लगइन इंस्टॉल करें

```bash
dsh plugin --profile web add dsh-permission-rules
```

### 2. पहला नियम लिखें (`.dsh/rules.yaml`)

```yaml
rules:
  - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
    action: deny
    reason: "No pushes from protected paths"

  - match: { tools: [edit, write] }
    action: ask
    reason: "File writes need confirmation"
```

### 3. ड्राई-रन और मुख्य उप-कमांड

```bash
# टूल चलाए बिना काल्पनिक कॉल का परीक्षण करें
/rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}

# नियम हॉट रीलोड / हालिया निर्णय देखें / नियम व प्रॉक्सी कवरेज जाँचें
/rules reload
/rules decisions
/rules doctor
```

`/rules list`, `/rules import-claude` (Claude Code `settings.json` इम्पोर्ट), `profile`, `grants`, `grant`, `revoke`, `quotas` और `network` भी समर्थित हैं। अनइंस्टॉल: `dsh plugin --profile web remove dsh-permission-rules`।

## मुख्य क्षमताएँ और सुरक्षा सीमाएँ

| क्षेत्र | मुख्य विशेषताएँ और सुरक्षा तंत्र |
| :--- | :--- |
| **क्रमबद्ध 3-अवस्था निर्णय** | मोनोटोनिक `deny`, `ask` पर आधिकारिक अनुमोदन सीम (उत्तरदाता न होने पर Fail-Closed), `allow`/मिस पर सख्त `next()` प्रतिनिधि |
| **बहु-आयामी मिलान** | टूल glob (`mcp__*`), `agents`, `params` (glob/regex/`!pattern`/`absent`), `paths`/`absolutePaths`, `effects`, `when` और शेल `argv`/कमांड सब्स्टिट्यूशन पहचान |
| **प्रोसेस-स्तरीय नेटवर्क** | लोकल HTTP/CONNECT प्रॉक्सी, IPv4/IPv6/IPv4-mapped लूपबैक शॉर्ट-सर्किट, Fail-Closed DNS डायलिंग (502), सेटिंग्स में वन-क्लिक अनुमति |
| **संचालन व इंटरऑप** | Chokidar हॉट रीलोड, `enforce: false` ड्राई-रन, प्रति-टूल `quotas`, Web Settings एडिटर; `dsh-auto-review`, `dsh-review-inbox`, `dsh-audit-log` के साथ शून्य-युग्मन सहयोग |

नियम प्रारूप [docs/rules-format.md](docs/rules-format.md), गोपनीयता [PRIVACY.md](PRIVACY.md) और E2E सत्यापन [VERIFICATION.md](VERIFICATION.md) में देखें।

## कॉन्फ़िगरेशन

| कुंजी | डिफ़ॉल्ट | विवरण |
| :--- | :--- | :--- |
| `rulesFile` | `.dsh/rules.yaml` | नियम फ़ाइल पथ; सापेक्ष पथ सेशन cwd से हल होते हैं, निरपेक्ष पथ वैश्विक रूप से सत्यापित |
| `fallbackPath` | *(none)* | सेशन cwd में नियम फ़ाइल न मिलने पर फ़ॉलबैक पथ |
| `badFilePolicy` | `fail` | फ़ाइल त्रुटि नीति: `fail` (तुरंत त्रुटि) या `ignore-with-warning` (चेतावनी सहित जारी) |
| `maxRules` | `256` | सक्रिय नियम श्रृंखला में कुल नियमों की अधिकतम सीमा |
| `patternMode` | `glob` | `params`/`paths`/`when.env` के लिए पैटर्न शैली: `glob` या `regex` |
| `watch` | `true` | Chokidar फ़ाइल निगरानी और परिवर्तन पर हॉट रीलोड |
| `enforce` | `true` | `false` पर ड्राई-रन मोड: `dryRun` हिट्स ऑडिट करते हुए कॉल की अनुमति देता है |
| `language` | `en` | `/rules` आउटपुट भाषा: `en`, `zh`, `es`, `pt`, `hi` |

सभी **39 कॉन्फ़िग कुंजियाँ**, प्रति-टूल `quotas` और पुराने सेशन लॉग सुधार हेतु [docs/configuration.md](docs/configuration.md) देखें।

## विकास और लाइसेंस

```bash
# पूर्ण सत्यापन चलाएँ (lint, संस्करण सिंक, typecheck, टेस्ट, 11-भाषा README सिंक, कवरेज, बिल्ड, पैक)
pnpm run check

# केवल 11-भाषा README सिंक जाँचें
pnpm run check:readmes
```

- **आवश्यकताएँ**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.3.0-rc.4 <0.5.0-0`, `pnpm@11.28.5`
- **घोषित अनुमतियाँ**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound`
- **लाइसेंस**: [Apache-2.0](LICENSE)
