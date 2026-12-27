<p align="center">
  <img src="docs/hero.jpg" width="100%" alt="TraceCrate —— pi trace 适配与诊断规则二次开发版">
</p>

<div align="center">

[![Fork CI](https://github.com/Phoenix-svg12/tracecrate/actions/workflows/fork-ci.yml/badge.svg?branch=main)](https://github.com/Phoenix-svg12/tracecrate/actions/workflows/fork-ci.yml) [![fork of FankChen/tracecrate](https://img.shields.io/badge/fork%20of-FankChen%2Ftracecrate-1b2a49?style=flat-square&logo=github&logoColor=white)](https://github.com/FankChen/tracecrate) [![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/) [![React](https://img.shields.io/badge/React-61dafb?style=flat-square&logo=react&logoColor=black)](https://react.dev/) [![License MIT](https://img.shields.io/badge/license-MIT-05c8a8?style=flat-square)](LICENSE)

</div>

- **是什么**：配套主项目 [Incident Triage Agent](https://github.com/Phoenix-svg12/pi) 的可观测与回归分析端 —— 本地优先、纯前端的 Trace 工作台（无后端、无遥测、不运行 Agent）。
- **解决什么**：直接消费 pi 扩展导出的**工具终态事件 JSONL**（15 字段契约，无 `eventId`），无需中间转换格式；新增 `pi` 自动识别适配器与两条启发式诊断规则（重复调用 / 诊断工具累计超时）。
- **结果**：18 条真实模型运行 trace（141 条终态事件）全部自动识别导入、`warnings=0`；两条新规则在正常排障 trace 上 0 误报，2 个故障注入探针验证正向检出。合成案例 trace，非 benchmark。

> **二次开发声明**：本仓库是 [`FankChen/tracecrate`](https://github.com/FankChen/tracecrate) 的二次开发 fork，**不是原创项目**。上游基线提交：`534da067199b519725ed1387db8d23d3b4dca78b`（`TC_UPSTREAM_BASE_SHA`），主开发分支：`main`（由 `feat/pi-trace-adapter` 经内部 PR 合入）。本工作台本身只解析本地 trace 文件、不运行 Agent、无后端无遥测。下方保留了上游英文与中文 README 入口，本次改造的权威范围与记录见 [`docs/fork-scope.md`](docs/fork-scope.md)、[`docs/pi-event-contract.md`](docs/pi-event-contract.md) 与 [`docs/refactor-log.md`](docs/refactor-log.md)。

界面支持中英文切换（默认中文，右上角切换，选择保存在本地浏览器）。

## pi trace 导入与诊断界面实测截图

以下截图由本 fork 本地前端加载常驻样例 `examples/pi-timeout-probe.jsonl`（合成故障案例上的真实模型超时探针 trace）实机截取；中文为默认界面，英文界面可展开查看。

**中文界面（默认）**

- **时间线与错误详情**：错误正文直接显示 `timeout: log_parse (errorKind=timeout, ...)`，右侧「元数据」完整展示 `meta`（含 `argsHash` / `errorKind` 等）。注：图中顶部「报告 token 数」显示 `—`、「经过时间」为工具区间跨度（原因见 Compare 范围说明）。
  ![pi trace 中文时间线与元数据详情](docs/screenshots/pi-timeout-timeline-zh.png)
- **洞察规则卡片**：展示上游单事件「工具报告了错误」与「观测到诊断 HTTP 工具超时」（`3 of 3 ... 100.0%`）。该探针同参调用为 3 次，低于重复规则阈值 4，因此重复规则按设计不触发。
  ![pi trace 中文洞察规则卡片](docs/screenshots/pi-timeout-insights-zh.png)

<details>
<summary><b>英文界面截图</b></summary>

- **Timeline 与错误详情**：错误正文直接显示 `timeout: log_parse (errorKind=timeout, ...)`，右侧 Metadata 完整展示 `meta`（含 `argsHash` / `errorKind` 等）。注：图中顶部 `Reported tokens` 显示 `—`、`Elapsed time` 为工具区间跨度（原因见上文 Compare 范围说明）。
  ![pi trace timeline and meta inspector](docs/screenshots/pi-timeout-timeline.png)
- **Insights 规则卡片**：展示上游单事件 `Tool reported an error` 与我们的 `Diagnostic HTTP tool timeouts observed`（`3 of 3 ... 100.0%`）。该探针同参调用为 3 次，低于重复规则阈值 4，因此重复规则按设计不触发。
  ![pi timeout insight finding](docs/screenshots/pi-timeout-insights.png)

</details>

---

**快速导航**

- [pi trace 导入与诊断界面实测截图](#pi-trace-导入与诊断界面实测截图)
- [本次新增的两块能力（T1 / T2）](#本次新增的两块能力t1--t2)
- [真实数据验证摘要（合成案例 trace，非 benchmark）](#真实数据验证摘要合成案例-trace非-benchmark)
- [Compare 的范围说明](#compare-的范围说明)
- [本地运行与检查](#本地运行与检查)

---

## 本次新增的两块能力（T1 / T2）

- **T1：`pi` 格式 adapter**（`src/adapters/pi.adapter.ts`，自注册 id=`pi`，自动识别 15 字段 JSONL）
  - 一文件一 `runId`（含多个不同 `runId` 直接报错，不合并）；`Trace.id = runId`、`Trace.runId = runId`、事件 `id = ${runId}:${seq}`。
  - 事件状态与类型映射：pi `ok` → `kind='tool', status='ok'`；`timeout` / `error` → `kind='tool', status='error'`；`blocked` / `circuit_open`（被 P1 拦截或熔断未执行）→ `kind='system', status='unknown'`，**不计入工具与超时统计分母**。
  - `durationMs` 为 `null` 时**省略键**（不填 `0`）；无法识别记录逐条写入 `trace.warnings` 不静默丢弃；原生事件模型的有限放宽仅为新增**可选** `meta`（`runId/caseId/seq/argsHash/errorKind/circuitState/timeoutAttempts` 全 optional、Zod strict）与 `Trace.runId`，不改任何原有字段。
- **T2：两条启发式诊断规则**（加在 `src/core/analysis.ts` 的 `getFindings`，自动出现在 Insights 面板）
  - **重复调用**（阈值 `REPEATED_CALL_THRESHOLD = 4`，时间窗口 `REPEATED_CALL_WINDOW_MS = 60_000`）：同参（`name` + `meta.argsHash`）在任意 60 秒时间窗内出现 ≥4 次报 1 条 `warning`（`argsHash` 缺失不视为同参；同一 key 重叠窗口合并为 1 条；相隔数小时的同参调用不会拼接误报），文案注明“观测非因果结论”。当我们的重复调用 finding 完全覆盖上游 `Identical tool calls observed` 的 `eventIds` 时移除后者，避免重复卡片；非 pi trace 行为不变。
  - **诊断工具累计超时次数阈值规则**（超时 ≥2 次触发，同时展示超时百分比；非纯比率阈值；常量 `TIMEOUT_MIN_COUNT = 2`）：只统计 `kind='tool'` 且 `name ∈ {log_parse, log_anomaly}` 的事件，其中 `meta.errorKind === 'timeout'` ≥2 次报 1 条 `warning` 并给出百分比（P1 block / `circuit_open` 已映射为 `system` 不进分母/分子；`1/1` 不触发、`2/100` 触发）。

## 真实数据验证摘要（合成案例 trace，非 benchmark）

与主项目 P4 批次及受控故障探针联动验证（详见 `docs/refactor-log.md` 末尾记录）：

- **T1 真实批量导入**：主项目 P4 `full` 与 `p7_off` 两批共 18 条真实模型运行 trace（共 141 条终态事件：123 tool + 18 system），18/18 自动识别为 `pi` 导入、`warnings=0`，事件数与源行数一致，18 个文件 sha256 与上游公开 manifest 全对；18 条 P1 `blocked` 记录全部映射为 `system/unknown` 且省略 `durationMs`。
- **T2 零误报与正向检出**：18 条正常排障 trace 上两条新规则**触发 0 次**；用两次真实故障注入探针验证正向能力：
  - 模型真实执行 5 次同参 `log_search` → 触发 1 条重复调用 finding（5 个 `eventIds`），超时规则 0 触发。
  - 单次 HTTP 超时 20ms 故障注入下模型真实调用 3 次 `log_parse` 全部 `timeout` → 触发 1 条超时 finding（`3 of 3 ... 100.0%`），同参 3 次因 `3 < 4` 阈值**不触发**重复规则。
- **边界声明**：探针仅用于验证规则检出能力，未做重试/熔断 A/B，不声称策略带来准确率提升；Compare 与现有导出策略对含 `meta` 的真实 trace 验证兼容。
- **仓库内样例说明**：`examples/pi-repeat-probe.jsonl`（5 事件）与 `examples/pi-timeout-probe.jsonl`（3 事件）是合成案例输入上由真实模型运行产生的 pi 终态 trace 小样（非 benchmark，不含密钥/caseToken），已随仓库提交并由 `npm test` 直接解析断言；`examples/pi.jsonl` 是手工合成样例；`examples/pi-real-smoke.jsonl` 是早期按 15 字段形状手工合成的 smoke 样例，并非真实模型跑出。

## Compare 的范围说明

Compare 的 `Elapsed` 指标是首工具开始到末工具结束的**工具区间跨度**；15 字段终态事件不含模型端到端墙钟与 token usage，因此它**不等于**评测 `results.jsonl` 的 `latencyMs` 与 `inputTokens`。需要对比端到端耗时与 token 时请看评测 `results.jsonl`。Compare 的逐事件字段比较现包含 `meta.argsHash` / `meta.errorKind` / `meta.circuitState` / `meta.timeoutAttempts`；Search 与 Timeline Metadata 面板也能查看/搜索 `meta` 字段。

## 本地运行与检查

```sh
npm ci
npm run dev      # 打开 Vite 本地地址后导入 pi 终态 JSONL（单文件单 runId）
npm run check    # lint + vitest + e2e 类型检查 + build
npm test         # 单元测试
```

<details>
<summary><b>上游原始 README（点击展开，原样保留自 <a href="https://github.com/FankChen/tracecrate">FankChen/tracecrate</a>）</b></summary>

### TraceCrate — Your agent ran. Read what happened.

**A privacy-first, client-side AI trace workbench. Inspect the sequence, question the patterns, share deliberately.**

[![CI](https://github.com/FankChen/tracecrate/actions/workflows/ci.yml/badge.svg)](https://github.com/FankChen/tracecrate/actions/workflows/ci.yml)
[![Pages](https://github.com/FankChen/tracecrate/actions/workflows/pages.yml/badge.svg)](https://github.com/FankChen/tracecrate/actions/workflows/pages.yml)
[![Release v0.2.0](https://img.shields.io/badge/release-v0.2.0-blue)](https://github.com/FankChen/tracecrate/releases/tag/v0.2.0)

[简体中文](README.zh-CN.md) · [V0.2 research & design](docs/v0.2-design.md) · [Format guide](docs/formats.md) · [Privacy](docs/privacy.md) · [Contributing](CONTRIBUTING.md)

![V0.2 synthetic demo screenshot: focused timeline controls, recorded metrics and selected tool event on the live site.](docs/screenshots/tracecrate-v0.2-desktop.png)

*Actual V0.2 live-site screenshot from [Pages 34747767675](https://github.com/FankChen/tracecrate/actions/runs/34747767675), visually reviewed; 1440 × 2104 full page. All events and values are synthetic demo data, not benchmark results.*

TraceCrate turns files you choose into a searchable timeline, recorded metrics, heuristic diagnostics, and side-by-side comparisons. No backend, no telemetry, no accounts, no API keys. It reads traces; it does not run agents or execute recorded commands.

**[Open the live demo](https://fankchen.github.io/tracecrate/)** · **[v0.2.0 release & downloads](https://github.com/FankChen/tracecrate/releases/tag/v0.2.0)** · **[Contribute](CONTRIBUTING.md)** · [Source on GitHub](https://github.com/FankChen/tracecrate). Explore synthetic runs without installing anything, or run locally below.

#### Try the story in 30 seconds

Open the [hosted demo](https://fankchen.github.io/tracecrate/) and follow the walkthrough below. Local use requires **Node.js ≥22.12 (24 recommended)** and npm:

```sh
git clone https://github.com/FankChen/tracecrate.git
cd tracecrate
npm ci
npm run dev
```

For local use, open the address printed by Vite. Installation time is separate from the 30-second walkthrough:

1. **0–10s:** The two synthetic pagination runs load automatically. Open a tool event in **Timeline**; search or filter by event kind.
2. **10–20s:** Open **Insights**, then **Compare** to inspect recorded differences. “Baseline” and “optimized” are manufactured demo labels, not measured improvements.
3. **20–30s:** Choose **Export report → Structure only → Show redacted preview**, then download JSON or a standalone HTML report. Review the full download before sharing.

No Claude/Codex installation or agent commands are necessary. For your own data, use **Choose files** or drop a supported file. Claude session files are private: explicitly select only files you are authorized to inspect; TraceCrate never scans agent directories. Never contribute actual histories as fixtures.

#### What you can do

- **Focus on the recorded evidence:** literal search across text/IDs/models, combined kind/status/minimum-duration filters, stable longest-first or recorded ordering, tool inputs/outputs and metadata; 100 events per page.
- **Read evidence, not invented certainty:** reported tokens, explicit errors, elapsed time when present; missing values stay unknown. No cost estimates.
- **Spot patterns:** explicit tool errors, long tool durations, large outputs, and identical name/input repetitions. Heuristics do not establish causes or intent.
- **Compare two sessions:** recorded metric differences (B − A), tool-call counts and event-by-event kind/name alignment, changed field labels, tools-only/differences-only filters and links to either original event. Repeated names can align ambiguously; descriptive, not a controlled benchmark.
- **Share with a deliberate boundary:** strict structure-only by default, now with optional timing/token removal; best-effort pattern redaction remains separate. HTML has no scripts or external assets; native JSON can be reimported. Removed values stay unknown, not zero.
- **Keep the workflow local:** file reading/parsing in Web Workers, sessions in memory, ordinal import progress, independent cancellation and a 30-second per-file deadline. Cancel discards the pending batch but keeps existing sessions; Clear removes them. Reload restores demos; downloaded files remain on disk.

##### V0.2 walkthrough

1. In **Timeline**, select **Reported error** or set **Min duration (ms)**, then choose **Longest first**. Missing duration is excluded when a minimum is set—even zero.
2. In **Compare**, scroll to **Event-by-event comparison**. Inspect changed fields or choose **Tools only**; an event button opens the original session and correct timeline page.
3. In **Export report → Structure only**, optionally select **Omit timing metadata** and/or **Omit token usage**, preview, then inspect the full download. Switching to patterns clears minimization because free text may contain the same metadata.

See the [design decisions and official references](docs/v0.2-design.md), [V0.2 release notes](docs/releases/v0.2.0.md) and [keyboard walkthrough](docs/keyboard.md).

#### Format support — subsets, not universal ingestion

| Format | Supported input | Important boundary |
| --- | --- | --- |
| Claude Code | Normal message JSONL; text, tool calls/results, selected system/result records | Partial streaming deltas ignored; private transcript variants can differ |
| Codex | Rollout JSONL with `session_meta`, `turn_context`, `response_item`, selected `event_msg` | Not arbitrary `codex exec --json` events; reasoning/deltas not imported |
| OTLP JSON | `resourceSpans → scopeSpans → spans`, nested structured attributes, current/legacy cache-write keys | No protobuf, collector endpoint, full OTLP, or MCP transcript support |
| TraceCrate native | One validated `schemaVersion: 1` JSON report | Bounded schema; unknown fields stripped; JSON exports are sharing transforms, not raw backups |

See [formats, synthetic examples, and public upstream references](docs/formats.md). `Usage.input` **includes** `cacheRead` and `cacheWrite`; those are subcounts, not additions. Total reported tokens = input + output.

**Limits:** 20 MiB UTF-8 per file, 20,000 input records and normalized events, nesting depth 60; up to 5 files per selection and 10 sessions in memory (including demos). Imports have a 30-second per-file deadline; background timer throttling can delay enforcement. Web Workers required; whole-file parsing, not streaming. Sequence alignment permits 2,000 selected events per side, 400 edits and a 200 ms budget, with explicit failure rather than partial output. Analysis, comparison and exports still use the UI thread. Detail/preview rendering is capped at 50,000 characters, not the full download. See [architecture](docs/architecture.md).

#### Privacy is a boundary, not a guarantee

The app has no trace-upload or telemetry path. That does **not** make every environment or export safe. Browser extensions, a compromised browser/device, and modified hosted code can read data. A static host still receives ordinary request metadata, such as IP address and user agent.

**Structure-only removes arbitrary free text**, original identifiers/names, inputs, outputs, and model names using a strict allowlist. Token usage and timing remain by default and can now be omitted; event order, counts, remapped relationships and statuses still remain and can be sensitive. **Pattern redaction preserves text and can miss secrets.** Neither mode guarantees anonymization; inspect every field of the full download. Clearing memory is not secure erasure. Read [privacy and export details](docs/privacy.md) and [security reporting](SECURITY.md).

#### Development & publication status

`npm run check` runs lint, unit tests, browser-test typechecking and the production build. `npm run test:e2e` invokes Playwright; browser binaries must be installed separately. `npm run package:release` packages an already-tested build with licenses and SHA-256 checksums. See [contribution checks](CONTRIBUTING.md).

**V0.2 released · 2026-09-13:** [v0.2.0](https://github.com/FankChen/tracecrate/releases/tag/v0.2.0) targets `dc5d92daabe84378d994f09637db317f36b21024`. Its [release validation job](https://github.com/FankChen/tracecrate/actions/runs/34748718079) passed **225 unit tests and all 64 browser tests**, lint, application/browser TypeScript, build, coverage and dependency audit. Core/adapters line coverage is 97.51% (not UI coverage). Publication was recovered from an HTTP 500 using the unchanged validated artifact; the overall workflow remains marked failed, not passed. Both public downloads were independently verified against SHA-256 and the original artifact. [Pages 34747767675](https://github.com/FankChen/tracecrate/actions/runs/34747767675) separately verified the hosted app at `a95b96c1459b7454f88e5efb4d76af780ed1c661`, with the same application assets: offline import, filters/comparison, exports and zero runtime network/console errors. See [full provenance and recovery details](docs/verification.md).

**Historical first release · 2026-09-10:** [v0.1.0](https://github.com/FankChen/tracecrate/releases/tag/v0.1.0) was created at `52d9ae9b73f815c264a3eb39f5fc3eedc5cb9715`; its 107 unit / 36 browser tests and 96.58% core/adapters line coverage are historical, not substituted for V0.2 checks.

**Verification limits:** Chromium desktop and Pixel 7 emulation run in GitHub Actions; local browser downloads remain blocked. This is not physical-device, Firefox/WebKit or screen-reader certification. Launch posts and the interaction video are **not published**. See [verification history](docs/verification.md).

- [CI workflow](.github/workflows/ci.yml) — Node 24, checks, Chromium E2E.
- [Manual Pages workflow](.github/workflows/pages.yml) — default branch only; enable Pages → GitHub Actions, then dispatch manually. [Publication checklist](docs/release.md).
- [Manual Release workflow](.github/workflows/release.yml) — default branch only; reruns checks/audit/browser tests, packages the tested static site and publishes a new version without replacing existing tags.
- [Open contribution tasks and roadmap](docs/roadmap.md) · [Organic launch plan and draft copy](docs/launch-plan.md) · [Changelog](CHANGELOG.md).

Original TraceCrate project; not affiliated with or endorsed by Anthropic, OpenAI, or OpenTelemetry. [MIT license](LICENSE), copyright 2026 TraceCrate contributors.

</details>
