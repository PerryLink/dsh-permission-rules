# dsh-permission-rules

[![npm version](https://img.shields.io/npm/v/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![CI status](https://img.shields.io/github/actions/workflow/status/PerryLink/dsh-permission-rules/ci.yml?branch=main&label=CI&style=flat-square&labelColor=2B3245)](https://github.com/PerryLink/dsh-permission-rules/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/dsh-permission-rules?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-permission-rules)
[![dshfind downloads](https://dshfind.com/api/badge/PerryLink/dsh-permission-rules?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-permission-rules?ref=badge)

**टूल-कॉल निर्णयों का नियंत्रण अपने हाथों में वापस लें — हर `allow` / `deny` / `ask` नियम YAML में रहता है: निर्धारक, त्वरित और ऑडिट योग्य।**

DeepSeek Harness के लिए Claude Code-शैली का घोषणात्मक अनुमति मिडलवेयर: मोनोटोनिक `ctx.tools.guard()` और अपरिवर्तनीय उच्च-जोखिम बेसलाइन के समर्थन के साथ `tools/pre-execute` पर क्रमबद्ध YAML नियमों का मूल्यांकन करता है, साथ ही शेल सबप्रोसेस बाहरी ट्रैफ़िक के लिए अंतर्निहित स्थानीय HTTP/CONNECT प्रॉक्सी के माध्यम से Codex-शैली की प्रक्रिया-स्तरीय नेटवर्क नीतियाँ लागू करता है।

<!-- automd:compat -->
> संगतता: DSH `>=0.4.0-rc.1 <0.5.0-0` · Node `^24.22.3 || >=26.13.1` · लाइसेंस `Apache-2.0` · अंतिम सत्यापन `dsh-v0.4.0-rc.1` (2026-12-24)
<!-- /automd:compat -->

<!-- automd:npm-downloads -->
> npm कुल डाउनलोड: **37,239** (2026-08-14 से 2026-12-21, [आधिकारिक API](https://api.npmjs.org/downloads/point/2026-08-14:2026-12-21/dsh-permission-rules); npm आधिकारिक गणना, CI/मिरर/बॉट सहित)
<!-- /automd:npm-downloads -->

[简体中文](README.md) · [English](README-en.md) · [Español](README-es.md) · [Português](README-pt.md) · [हिन्दी](README-hi.md)

```sh
dsh plugin --profile web add dsh-permission-rules
```

![Real screenshot of dsh-permission-rules Settings → Permission Rules page in DeepSeek Harness Web UI showing whitelist network policy, local proxy port, a real ask intercept, and the rules.yaml editor](docs/assets/dsh-permission-rules-hero-real.png)

*वास्तविक स्क्रीनशॉट (2026-12-13, DSH `dsh-v0.3.0-rc.1` Web UI → Settings → Permission Rules): व्हाइटलिस्ट नेटवर्क मोड, स्थानीय प्रॉक्सी पोर्ट, वास्तविक `ask` इंटरसेप्ट और `.dsh/rules.yaml` नियम एडिटर।*

*कम्युनिटी प्लगइन, DeepSeek से संबद्ध नहीं। मुख्य रिपॉजिटरी: <https://github.com/PerryLink/dsh-permission-rules> ([Gitee मिरर](https://gitee.com/perrylink/dsh-permission-rules))।*

## यह क्या है

`dsh-permission-rules` `tools/pre-execute` पर हर टूल कॉल से पहले क्रमबद्ध `allow` / `deny` / `ask` YAML नियम श्रृंखला रखता है और अस्वीकृतियों के लिए मोनोटोनिक `ctx.tools.guard()` पंजीकृत करता है। नियम ज्ञात कॉल का निर्धारक निर्णय लेते हैं; अनिश्चित कॉल आधिकारिक अनुमोदन सीम में `ask` भेजते हैं (जिसका उत्तर मानव या `dsh-auto-review` देता है)। अंतर्निहित स्थानीय HTTP/CONNECT प्रॉक्सी उसी नियम श्रृंखला के तहत शेल सबप्रोसेस के बाहरी कनेक्शन नियंत्रित करता है; `0.11.0` से इसमें Claude Code `settings.json` नियम कंपाइलर और `/rules import-claude` कमांड भी शामिल हैं।

![dsh-permission-rules architecture diagram showing tool calls and shell egress flowing into one ordered rule chain, splitting into tool verdicts and network outcomes, and landing in log-only audit events](docs/assets/dsh-permission-rules-flow-v5-light.svg)

*आर्किटेक्चर: टूल कॉल और शेल बाहरी ट्रैफ़िक एक क्रमबद्ध प्रथम-मिलान नियम श्रृंखला में प्रवेश करते हैं, टूल निर्णयों और नेटवर्क परिणामों में विभाजित होते हैं, और लॉग-ओनली ऑडिट इवेंट व वैकल्पिक JSONL लेजर में दर्ज होते हैं।*

## त्वरित शुरुआत

1. **इंस्टॉल करें** (npm अनुशंसित; शून्य नेटिव निर्भरताएँ; सक्रिय करने के लिए प्रोफ़ाइल पुनरारंभ करें):

   ```sh
   # npm चैनल (अनुशंसित)
   dsh plugin --profile web add dsh-permission-rules
   # git चैनल (नवीनतम main)
   dsh plugin --profile web add github:PerryLink/dsh-permission-rules
   ```

2. **अपना पहला नियम लिखें** (प्रोजेक्ट रूट में `.dsh/rules.yaml`; कस्टम फ़ाइल के बिना भी अंतर्निहित उच्च-जोखिम बेसलाइन सक्रिय रहती है):

   ```yaml
   # <project>/.dsh/rules.yaml
   rules:
     - match: { tools: [bash, pwsh], params: { command: "git push*" }, paths: ["**/secrets/**"] }
       action: deny
       reason: "No pushes from protected paths"

     - match: { tools: [edit, write] }
       action: ask
       reason: "File writes need confirmation"
   ```

3. **सत्यापित करें और अनइंस्टॉल करें**:

   ```sh
   dsh --profile web --dump-config | grep -A4 'id: permission-rules'
   # Windows PowerShell
   dsh --profile web --dump-config | Select-String 'id: permission-rules'
   # किसी टूल को चलाए बिना काल्पनिक कॉल का ड्राई-रन मूल्यांकन करें:
   /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
   # अनइंस्टॉल: dsh plugin --profile web remove dsh-permission-rules
   ```

### रनटाइम ओवरहेड और अनुमतियों का सारांश

| आयाम | विवरण |
|---|---|
| माउंटेड सतहें | शून्य अतिरिक्त मॉडल टूल और शून्य सिस्टम-प्रॉम्प्ट इंजेक्शन (शून्य संदर्भ वृद्धि); `/rules` कमांड, स्थानीय HTTP/CONNECT प्रॉक्सी और `Settings → Permission Rules` पंजीकृत करता है |
| घोषित अनुमतियाँ | `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (शेल सबप्रोसेस बाहरी ट्रैफ़िक के लिए स्थानीय नीति प्रॉक्सी) |
| मोनोटोनिक सीमा | `tools/pre-execute` वॉटरफ़ॉल + `ctx.tools.guard()` मोनोटोनिक अस्वीकृति; डिफ़ॉल्ट रूप से अपरिवर्तनीय उच्च-जोखिम बेसलाइन; नीति/स्थिति/ऑडिट फ़ाइलों की आत्म-सुरक्षा |
| नेटवर्क और टेलीमेट्री | शून्य टेलीमेट्री, शून्य नियम/लॉग अपलोड, शून्य नेटिव C++ निर्भरताएँ — देखें [PRIVACY.md](PRIVACY.md) |

### DSH Desktop Market से इंस्टॉल करें

DSH Desktop Market में सभी PerryLink प्लगइन ब्राउज़ करें: **Market → Sources → Add Source → पेस्ट करें** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ Select**। इंस्टॉलेशन अभी भी npm पहचान सत्यापन और आपकी पुष्टि से होकर गुजरता है।

## मुख्य क्षमताएँ

- **निर्धारक निर्णय और मोनोटोनिक अस्वीकृति**: `deny` मॉडल-दृश्यमान कारण के साथ रोकता है; `ask` आधिकारिक अनुमोदन सीम पर भेजता है; `allow` और गैर-मिलान सख्ती से `next()` द्वारा आगे बढ़ते हैं। `ctx.tools.guard()` उपलब्ध होने पर पहले के लिसनर अस्वीकृतियों को बायपास नहीं कर सकते।
- **समृद्ध मिलान आयाम**: टूल ग्लॉब (`mcp__*` सहित), `agents` (`main` / `subagent` / `preset:*`), `params` (glob/regex/`!pattern`/`absent`), `paths` और `absolutePaths`, सिमेंटिक `effects`, सत्र `profiles`, `when` होस्ट शर्तें, और शेल `argv` टोकनाइज़ेशन।
- **अपरिवर्तनीय अंतर्निहित बेसलाइन और नीति अधिकार**: `builtin.immutable: true` के साथ विनाशकारी कमांड, एस्केलेशन, curl-pipe-sh और संवेदनशील पथ नियम शामिल हैं; डिफ़ॉल्ट रूप से अविश्वसनीय प्रोजेक्ट `allow` नियमों को अनदेखा करता है (`projectRules: restrict-only`); नीति, स्थिति और लेजर फ़ाइलों की सुरक्षा करता है (`protectPolicyFiles: true`)।
- **स्तरित फ़ाइलें, कोटा, हॉट रीलोड और ड्राई रन**: वैकल्पिक `searchUp` मर्जिंग, `enforce: false` ड्राई-रन ऑडिटिंग, इन-मेमोरी प्रति-टूल `quotas`, डीबाउंस्ड Chokidar हॉट रीलोड (WSL पर ऑटो-पोलिंग), और प्रति-नियम दोष अलगाव।

### नियम सिंटैक्स और नेटवर्क नीति

पूर्ण शब्दावली और पाँच सुरक्षा बेसलाइन के लिए [docs/rules-format.md](docs/rules-format.md) और JSON Schema [docs/rules-format.schema.json](docs/rules-format.schema.json) देखें।

प्रक्रिया-स्तरीय नेटवर्क नीति चार मोड के साथ अंतर्निहित स्थानीय HTTP/CONNECT प्रॉक्सी के माध्यम से चलती है: `deny-all`, `whitelist`, `allow-all`, और `auto` (सक्रिय सैंडबॉक्स प्रीसेट को ट्रैक करता है; आधिकारिक Auto Review को `whitelist` पर मैप करता है)। `domains`, `ips`, `ports`, और `schemes`, वैकल्पिक `network.upstreamProxy` चेनिंग, और Settings से एक-क्लिक होस्ट अनुमति का समर्थन करता है।

### कमांड और उदाहरण

`/rules` प्रदान करता है: `list`, `/rules reload`, `profile`, `grants`, `grant`, `revoke`, `doctor`, `quotas`, `network`, `/rules decisions`, और `/rules test` (`--cwd`, `--env`, `--agent`, `--profile`, `--platform`, `--host` स्वीकार करता है)।

देखा गया ड्राई-रन मिलान (`/rules test`):

```text
> /rules test bash {"command":"git push origin main","cwd":"src/secrets/app"}
"bash" matches rule 1 (deny): 禁止 push 到受保护路径
```

देखी गई विफलता शाखा (अमान्य JSON तर्क):

```text
> /rules test bash {not json
Invalid JSON arguments "{not json": the arguments must parse as JSON.
```

## कॉन्फ़िगरेशन

सभी सेटिंग्स `.volatile()` चिह्नित Schemastery `Config` फ़ील्ड हैं, जिन्हें `cordis.patch.yml` में या DSH Plugins Settings में लाइव संपादित किया जा सकता है (प्रॉक्सी पोर्ट, बाइंड, env इंजेक्शन और `noProxy` परिवर्तन तुरंत पुनः बाइंड होते हैं)।

सबसे अधिक प्रयुक्त कुंजियाँ:

| कुंजी | डिफ़ॉल्ट | अर्थ |
|---|---|---|
| `rulesFile` | `.dsh/rules.yaml` | नियम फ़ाइल पथ (सत्र cwd के सापेक्ष, या माउंट पर सत्यापित पूर्ण वैश्विक पथ) |
| `fallbackPath` | *(कोई नहीं)* | जब cwd खोज में कोई फ़ाइल न मिले तो फ़ॉलबैक नियम फ़ाइल |
| `badFilePolicy` | `fail` | फ़ाइल-स्तरीय पार्स त्रुटि नीति: स्पष्ट `fail` या `ignore-with-warning` |
| `maxRules` | `256` | स्रोत श्रृंखला में कुल सक्रिय नियमों की सख्त सीमा |
| `patternMode` | `glob` | `params`/`paths`/`when.env` के लिए पैटर्न सिंटैक्स: `glob` या `regex` |
| `watch` | `true` | Chokidar फ़ाइल निगरानी और हॉट रीलोड |
| `enforce` | `true` | `false` ड्राई-रन मोड सक्षम करता है: कॉल को आगे बढ़ने देते हुए `dryRun` मिलान ऑडिट करता है |
| `language` | `en` | `/rules` आउटपुट भाषा: `en`, `zh`, `es`, `pt`, `hi` |

सभी **39 कॉन्फ़िगरेशन कुंजियों**, **प्रति-टूल कॉल `quotas` गाइड**, और **सत्र लॉग मरम्मत गाइड** के लिए [docs/configuration.md](docs/configuration.md) देखें।

## सामान्य प्रश्न (FAQ)

### नियम फ़ाइलें कहाँ संग्रहीत होती हैं, और क्या प्लगइन मेरी फ़ाइलें संशोधित करता है?

मूल्यांकन केवल `.dsh/rules.yaml` (या कॉन्फ़िगर किए गए `rulesFile`/`fallbackPath`) को पढ़ता है। फ़ाइलें केवल तभी लिखी जाती हैं जब आप Settings नियम एडिटर में स्पष्ट रूप से सहेजते हैं या अवरुद्ध होस्ट पर Allow क्लिक करते हैं, और वे ठीक उसी सत्यापन गेट से गुजरती हैं।

### यदि `dsh-auto-review` माउंट नहीं है तो `ask` का क्या होता है?

`ask` आधिकारिक अनुमोदन सीम के माध्यम से मानव उत्तरदाता के पास जाता है; यदि न तो `dsh-auto-review` है और न ही मानव उत्तरदाता, तो हार्नेस सुरक्षित रूप से विफल होता है। यह प्लगइन स्वयं कभी किसी मॉडल को कॉल नहीं करता।

### क्या प्रॉक्सी होस्ट के अपने बाहरी अनुरोधों को इंटरसेप्ट करता है?

नहीं। इंजेक्ट किए गए प्रॉक्सी वेरिएबल स्पॉन किए गए शेल सबप्रोसेस और env पढ़ने वाले उपभोक्ताओं को नियंत्रित करते हैं; होस्ट `fetch` लॉन्चर के पूर्व-प्रारंभित undici डिस्पैचर का उपयोग करता है।

### हॉट-पाथ प्रदर्शन ओवरहेड क्या है?

मूल्यांकन शून्य मॉडल या नेटवर्क कॉल के साथ इन-मेमोरी प्रथम-मिलान स्कैन है; पासथ्रू ऑडिट पंक्तियों को छोड़ने के लिए `audit: hits` सेट करें।

### क्या यह अन्य प्लगइन के साथ टकराएगा?

नहीं। यह कोई सामान्य टूल नाम नहीं लेता, केवल `permissionRules` और `permissionRulesRuntime` उजागर करता है, और `allow`/पासथ्रू को सख्ती से `next()` द्वारा आगे बढ़ाता है।

## सुरक्षा सीमाएँ

- **नीति, कर्नेल नहीं**: मूल्यांकन निष्पादन से पहले चलता है (TOCTOU विंडो); मजबूत अलगाव अभी भी होस्ट OS सैंडबॉक्स पर निर्भर करता है।
- **कोई अंतर्निहित समीक्षक नहीं**: `ask` उत्सर्जित करना इस प्लगइन की सीमा है — शून्य सबएजेंट या LLM कॉल।
- **OS सैंडबॉक्स नहीं बदलता**: सैंडबॉक्स प्रवर्तन होस्ट सैंडबॉक्स सीम का काम है।
- **अमान्य कॉन्फ़िग पर स्पष्ट विफलता**: अज्ञात YAML फ़ील्ड, अमान्य क्रियाएँ और गलत पैटर्न लोड पर विफल होते हैं।
- **बैकट्रैकिंग सीमाएँ और फ़ेल-क्लोज़्ड डायलिंग**: `maxGlobStars` ग्लॉब विस्तार सीमित करता है, संरचनात्मक जांच रेजेक्स की रक्षा करती है, और प्रॉक्सी केवल हल किए गए निर्णय पतों पर डायल करता है (अनसुलझे होस्टनेम पर 502)।

## अनुमतियाँ और डेटा

- **घोषित अनुमतियाँ**: `files:read`, `files:watch`, `files:write`, `session:append`, `network:outbound` (केवल स्थानीय सबप्रोसेस प्रॉक्सी द्वारा प्रयुक्त, PerryLink से संपर्क के लिए कभी नहीं)।
- **ऑडिट और संग्रहण**: लॉग-ओनली ऑडिट इवेंट (0.3.x पर `plugin:dsh-permission-rules/decision`), वैकल्पिक append-only `auditLedgerPath`, और सत्र प्रोफ़ाइल व अनुदानों के लिए उपयोगकर्ता-स्तरीय `statePath`।
- **टेलीमेट्री**: कोई नहीं — देखें [PRIVACY.md](PRIVACY.md)।

## ज्ञात सीमाएँ

- **प्री-मार्कर होस्ट ऑडिट लॉग**: `scripts/repair-session-logs.mjs` से पुराने लॉग सुधारें (देखें [docs/configuration.md](docs/configuration.md))।
- **ह्यूरिस्टिक पथ और रूढ़िवादी ग्लॉब**: पथ निष्कर्षण दस्तावेज़ीकृत पैरामीटर कुंजियों की जांच करता है जब तक कोई टूल डिस्क्रिप्टर न दे; ग्लॉब ब्रेस विस्तार छोड़ देते हैं।
- **प्रॉक्सी कवरेज दायरा**: होस्ट `fetch`, PTC सीधे नेटवर्क प्रभाव, ब्राउज़र/MCP ट्रैफ़िक और रिमोट exec-host स्थानीय प्रॉक्सी के बाहर हैं (`/rules doctor` इन अंतरालों को स्पष्ट रूप से सूचीबद्ध करता है)।
- **समवर्ती-सत्र TCP आरोपण**: जब कई सत्रों में शेल चल रहे हों, तो प्रॉक्सी सबसे सख्त प्रतिच्छेदन लागू करता है और प्रॉक्सी-स्तरीय `ask` को अस्वीकार करता है।
- **कोई सामग्री टेंट इंजन नहीं**: संग्रहीत नेटवर्क ब्लॉक सामान्य सीक्रेट आकारों को संपादित करते हैं, बिना क्रॉस-कॉल डेटा-फ़्लो ट्रैकिंग के।

## अंतर-संचालनीयता

- **शून्य नेमस्पेस या रूट टकराव**: केवल `permissionRules` और `permissionRulesRuntime` उजागर करता है, कोई क्लाइंट स्लॉट या `webServer` उपसर्ग पंजीकृत नहीं करता, और अनलोड पर `process.env` प्रॉक्सी वेरिएबल पुनर्स्थापित करता है (`network.injectEnv: false` इंजेक्शन बंद करता है)।
- **वॉटरफ़ॉल सह-अस्तित्व और स्थिर जांच**: `cc-safety-net` के साथ `next()` के जरिए `tools/pre-execute` और `tools/post-execute` आगे बढ़ाता है; `dsh-plugin-doctor` K10–K13 सभी `pass`।

### Trust Suite

`dsh-permission-rules` PerryLink Trust Suite की नीति परत है, जो बिना कोड युग्मन के [dsh-auto-review](https://github.com/PerryLink/dsh-auto-review) (`ask` का उत्तर देता है), [dsh-review-inbox](https://github.com/PerryLink/dsh-review-inbox) (मानव अपवाद कतार), [dsh-audit-log](https://github.com/PerryLink/dsh-audit-log) (हैश-श्रृंखलाबद्ध ऑडिट लॉग), और [dsh-review-lenses](https://github.com/PerryLink/dsh-review-lenses) (समीक्षा फ़िल्टर) के साथ जुड़ती है। प्रत्येक पैकेज स्वतंत्र और वैकल्पिक रूप से इंस्टॉल होता है।

## संगतता

| आयाम | स्थिति |
|---|---|
| Harness | DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0` (`dsh-v0.4.0-rc.1` पर सत्यापित, 2026-12-18) |
| Node | `^24.22.3 \|\| >=26.13.1` |
| प्लेटफ़ॉर्म | क्रॉस-प्लेटफ़ॉर्म (होस्ट + Web Settings क्लाइंट) |
| मॉडल | कोई भी |

## विकास और पारिस्थितिकी तंत्र

```sh
pnpm install
pnpm run typecheck && pnpm run lint
pnpm test && pnpm run test:coverage
pnpm run build && pnpm run pack:check
node scripts/check-readme-sync.mjs
```

हेडलेस एंड-टू-एंड सत्यापन रिकॉर्ड [VERIFICATION.md](VERIFICATION.md) में रहते हैं।

- मिरर और वितरण: [Gitee मिरर](https://gitee.com/perrylink/dsh-permission-rules) · [dshfind पृष्ठ](https://dshfind.com/plugins/PerryLink/dsh-permission-rules) · [DSH Market](https://dsh.market/) · `dsh1024` ([deepseek1024.com](https://deepseek1024.com))
- गुणवत्ता और गाइड: [OpenSSF Scorecard](https://securityscorecards.dev/viewer/?uri=github.com/PerryLink/dsh-permission-rules) · [dsh-plugin-doctor](https://github.com/PerryLink/dsh-plugin-doctor#verified-徽章) · [इकोसिस्टम फ़ील्ड गाइड](https://perrylink.github.io/dsh-plugin-guide/)

## परिवार और श्रेय

[PerryLink](https://github.com/PerryLink) DeepSeek Harness प्लगइन परिवार का हिस्सा — संपूर्ण कैटलॉग के लिए [docs/family.md](docs/family.md) देखें। योगदान और इश्यू रिपोर्ट के लिए [@PerryLink](https://github.com/PerryLink), [@am-i-dead](https://github.com/am-i-dead), [@22xuan](https://github.com/22xuan), [@sjh9714](https://github.com/sjh9714), [@weipeng1999](https://github.com/weipeng1999), [@alexchenzl](https://github.com/alexchenzl), [@zl190](https://github.com/zl190), और [@cuohua](https://github.com/cuohua) को धन्यवाद।

[Apache License 2.0](LICENSE) के तहत लाइसेंस प्राप्त।
