# Development Rules

本仓库是 [FankChen/tracecrate](https://github.com/FankChen/tracecrate) 的二次开发 fork。
以下规则对在本仓库工作的所有 AI 代理生效，每条都可验证。

**优先级**：当前检出的真实源码 > 上游原生规则 > 本文。
本文提到的目录名、脚本名、格式清单均为示意；与实际仓库不符时以源码为准，
先报告差异、等用户确认后用独立 `docs:` commit 修正本文，再动手实现。
本仓库的改造验收范围见 `docs/fork-scope.md`（随 setup 提交）。

## 项目事实（不要凭印象描述）

- 定位：本地优先、纯客户端的 AI Agent trace 工作台。**只解析 trace，不运行 Agent**，
  无后端、无账号、无 API key、无遥测。
- 技术栈：TypeScript + **React**（`src/App.tsx`）+ Vite + Web Workers。**不是 Vue**，
  改动 UI 必须用 React，不要引入 Vue。
- 支持的输入格式是子集，不是全量：Claude Code 消息 JSONL、Codex rollout JSONL、
  OTLP JSON、TraceCrate 原生 `schemaVersion: 1` JSON。
- 关键目录：
  - `src/adapters/` — 各格式适配器（`claude.adapter.ts` / `codex.adapter.ts` / `otlp.adapter.ts` / `native.adapter.ts`）
  - `src/core/types.ts` — 统一事件模型
  - `src/core/registry.ts` — 适配器注册
  - `src/core/analysis.ts` — 启发式诊断规则
  - `src/core/compare.ts` — 双运行对比
  - `src/core/export.ts` / `export-policy.ts` — 导出与脱敏策略
  - `docs/formats.md` / `docs/architecture.md` / `docs/privacy.md` — 权威说明，改前先读

## 本次二次开发的范围

配套主项目：基于 pi 的**线上故障根因排查 Agent（Incident Triage）**。
本仓库承担其排查过程的可观测与回归对比。验收范围以 `docs/fork-scope.md` 为准。

- **T1**：新增 `src/adapters/pi.adapter.ts`（自注册，id=`pi`），**直接消费 pi 原始导出的工具终态事件 JSONL**（不另造中间格式），
  归一化到原生 `schemaVersion: 1` JSON。一个输入文件只含一个 `runId`（含多个不同 runId 直接报错，不合并）。
  事件契约由用户贴入并保存为 `docs/pi-event-contract.md`（含字段落点映射表），不跨仓库读 pi 的文件。
  - 字段：`seq / eventId / runId / caseId / sessionId / toolCallId / toolName / argsHash / argsSummary / startTs / durationMs / status / errorKind / circuitState / timeoutAttempts / evidenceRefs`。
  - 落点：原生 `TraceEvent` 新增的可选 `meta` 对象承载自定义字段（`runId/caseId/seq/argsHash/errorKind/circuitState/timeoutAttempts`），`Trace` 新增可选 `runId`；`trace.id = runId`，`trace.name = caseId + " / " + runId`。
  - 时间：`startTs`（epoch 毫秒）→ `timestamp`；`durationMs` 为 null 时**省略 `durationMs` 键**（禁止填 0）。
  - 原生 `status`（`ok|error|unknown`）映射：pi `ok` → `ok`；pi `blocked` / `circuit_open` → `unknown` 且 **kind 设为 `system`**（不进工具统计）；其余（`timeout`/`error`）→ `error`、`kind='tool'`。其余正常工具记录 `kind='tool'`。
  - `kind` 为 `'system'` 的记录 `content` 写明原因（P1 block / circuit_open）；非对象或无法识别的记录 skipped 并在 `trace.warnings` 逐条写原因，禁止静默丢弃。
  - `detect` 必须窄且互斥：要求记录为非空数组、每项含 `runId`(string)、`seq`(number)、`toolCallId`(string)、`toolName`(string)，且不含 `schemaVersion`（避免误捕其他格式或被 Claude/Codex 抢先——后两者的 detect 不匹配这些字段）。
- **T2**：**已选定 2 条规则 = ① 重复调用 + ② 最终超时失败率**（③ 熔断触发次数为本期非目标，不实现）。规则加在 `src/core/analysis.ts` 的 `getFindings`，Insights 自动展示。

## 工程约束

1. 只修改当前任务列出的文件（以 `docs/fork-scope.md` 批准范围为准）。范围外改动先说明原因并等确认；
   用户批准的范围变更先回写 `docs/fork-scope.md` 并单独 `docs:` commit 再写代码。
2. **事件模型有限放宽（已获用户批准）**：允许给 `TraceEvent` 新增可选 `meta` 对象字段（Zod strict object、子字段全 optional：
   `runId?: string`、`caseId?: string`、`seq?: number`、`argsHash?: string`、`errorKind?: string`、`circuitState?: string`、`timeoutAttempts?: number`）
   和 `Trace` 新增可选 `runId?: string`，在 `src/core/types.ts` 与 `src/core/helpers.ts` 同步声明。
   **不改任何现有字段名、类型或语义，不改现有 4 个 adapter**；除此外不改其他核心逻辑，不改视图布局与交互框架。
   完成后必须验证：现有测试（更新硬编码 adapter 列表断言后）全过、Compare 函数对含 meta 的 trace 正常执行、导出兼容。
3. 诊断规则加在 `src/core/analysis.ts` 的 `getFindings`，阈值写为顶部带注释的常量，口径写死：
   - **重复调用**：取 `kind === 'tool'` 的事件按 `meta.seq`（缺失则按原下标）升序排序，按 `${name}::${argsHash}` 分组计数；
     同一 key 出现 **≥ 4 次**触发 1 条 `warning` finding，`eventIds` 含这些事件的 id；常量 `REPEATED_CALL_THRESHOLD = 4`（注释：同参连续多次通常 ≤2 次，≥4 提示原地打转）。
   - **最终超时失败率**：只统计 `kind === 'tool'` 且 `name ∈ {'log_parse', 'log_anomaly'}` 的事件；
     分母为该集合大小，分子为其中 `meta?.errorKind === 'timeout'` 的数量；**超时次数 ≥ 2** 触发 1 条 `warning` finding，`eventIds` 为超时事件 id；
     常量 `TIMEOUT_MIN_COUNT = 2`。title/description 用英文并写明观测数值（风格与原项目一致，注明 observation 非因果结论），`eventIds` 非空。
   - **规则单测样本必须由 T1 adapter 的 parse 实际产出（或调用其转换函数生成）**，禁止手写理想化对象。
4. 优先复用现有依赖与代码风格，不擅自引入新框架或新依赖；不改 `src/App.tsx` 与 `src/core/import.ts` 的支持格式说明文案（列入非目标）。
5. 不实现非目标功能，不顺手增加自认为合理的能力。
6. 不允许关闭类型检查、跳过测试或注释断言绕过问题。
7. 演示与测试样例全部合成（放 `examples/pi.jsonl` 等），明确标注合成数据，不用真实隐私 trace、不声称 benchmark。

## 安全与隐私约束

9. 不得引入任何上传、遥测、外部网络请求路径。本项目是本地优先工具。
10. 密钥、token、`.env` 不得写入代码、日志或提交到仓库。
11. 不削弱现有脱敏策略。导出相关的改动必须同时说明对 `export-policy` 的影响。
12. 不把真实会话历史作为测试 fixture 提交。

## 交付约束

13. 一个改造点对应一个 git commit。只 stage 本次改动的具体路径，
    禁止 `git add -A` / `git add .`。提交前跑 `git status` 确认范围。
14. commit message 格式：`type: 做了什么（为什么）`，type 取 feat / fix / docs / test / chore
    （chore 用于 setup 与配置类改动）。不使用 emoji。
15. 完成任务前必须执行并贴出**实际输出**：
    - 仓库的聚合检查命令与单测命令，**具体名称以勘察到的 package.json 与上游约定为准**
      （不要硬编码 `npm run check` 的组成）
    - `git diff` 摘要，说明改了哪些文件、有无意外改动
    - dev server 一律后台启动 + 记 PID + 用完清理，不要前台阻塞卡住会话
16. 汇报必须包含：修改了哪些文件、实际执行的命令与输出、验收条件逐条核对、剩余风险。
    **禁止输出「应该可以通过」「代码看起来没问题」这类未验证结论。**
17. 禁止执行：`git reset --hard`、`git checkout .`、`git clean -fd`、`git stash`、
    `git commit --no-verify`、`git push --force`。
18. 未经用户要求不主动提交。
19. **变更日志强制要求**：一个改造点（T1 / T2）完成并验证通过时，或一个独立改动合并时，
    必须向 `docs/refactor-log.md` 追加一条六块记录。
    小修小补追加到对应记录的「后续修正」。日志写结论与关键摘要，
    **完整命令输出存 `artifacts/` 并给路径**，不要全文堆进日志。六块为：
    1. **改了什么**：文件清单（新增/修改）+ 每个文件做了什么 + 关键实现片段（10–20 行）
    2. **为什么这么改**：原问题（具体缺口）、采用的方案、至少一个替代方案及其代价、
       本方案牺牲了什么
    3. **过程中遇到的问题**：现象 → 定位过程 → 根因 → 解决办法 → 下次如何提前避免。
       **首次实现即通过是允许的**：如实写明并给出额外验证的边界即可，
       **不得为填满栏目编造问题**。
    4. **验证结果**：实际命令与真实输出（截取需标明）、逐项测试结果、
       改造前后对比（没做就写"未做对比"，禁止编造数字）
    5. **遗留与下一步**：已知限制、明确未做的部分、下一步
    6. **后续修正**：同任务小修补追加于此，注明日期与 commit
    历史条目只追加不覆盖。
20. 同一种错误出现两次时，先记入 refactor-log 并提出规则建议，
    **经用户确认后单独提交 AGENTS 更新**，不要在功能任务里自作主张改本文档。
21. **降级必须同步规格**：跳过或降级某项时，除写日志外，必须把对应验收条件从
    `docs/fork-scope.md` 移入「非目标/延期」并写明原因。
22. **不要自行修改 .gitignore**：临时 trace 目录由用户在 setup 阶段忽略（.tmp-traces/）；
    若发现目录未被忽略，停下来说明并等用户处理。若用户选了 T2 实现哪几条规则，回写 fork-scope.md。

## 表述准确性

23. 描述本项目时不得声称它「运行 Agent」「执行 Agent」「全链路评测 Agent」。
    它只解析 trace 做对比分析。
24. 如果外部 Agent 的事件导出尚未打通，如实说明这是遗留依赖，
    对外表述降级为「基于结构化 trace / 日志做对比分析」，不要假装已打通。

## 非目标（明确不做）

- 不做后端服务、不做账号体系、不做云端同步
- 不做多租户、不做支付
- 不引入向量数据库
- 不重写 UI 框架、不做花哨界面
- 不追求测试覆盖率数字，只保证关键路径有测试
- 不做发布 / CI / 打包流程改造

## 冲突处理

若用户指令与本文档规则冲突，先说明冲突点并请求明确确认，再执行。
