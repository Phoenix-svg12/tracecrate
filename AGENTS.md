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
本仓库承担其排查过程的可观测与回归对比。

- **T1**：新增适配器，**直接消费 pi 原始导出的 JSONL**（不再另造中间格式），
  归一化到原生 `schemaVersion: 1` JSON。
  事件契约由用户在 prompt 贴入，贴入后保存为仓库内只读副本 `docs/pi-event-contract.md`（随代码提交）
  供后续审查读取——不要跨仓库读 pi 的 contracts.md。
  字段包括：`eventId / runId / caseId / sessionId / toolCallId / toolName / argsHash / argsSummary / startTs / durationMs / status / errorKind / circuitState / timeoutAttempts / seq / evidenceRefs`。
  缺失或 `durationMs` 为 null 时按勘察到的**原生 schema 类型**表达未知（如字段缺省 / undefined，或原生字面量），
  **禁止填 0**。
  必须写「**字段落点映射表**」到 `docs/pi-event-contract.md`（每个 pi 字段在原生 JSON 的确切路径，如 `metadata.runId`，**含 `seq` 与 `timeoutAttempts`**），
  单测断言归一化后的**真实输出对象**在这些路径有值。
  验收含：输入工具记录数 == 输出工具事件数（skipped 逐条列原因）。
  **`runId` 是 trace 主键，`caseId` 只是属性标签**；同案例重复多次是多个 runId，不得合并。
  不得用每次 HTTP 请求新生成的 request id 当串联键。
- **T2**：新增排查专用诊断规则（重复调用 / 诊断超时率 / 熔断触发次数，
  任选至少 1 条并按对应口径验收，或明确实现全部 3 条）。统计口径：
  - **仅对 `docs/fork-scope.md`「已选定规则」列出的项验收；未选定项为本期非目标，不算延期或缺陷。**
  - 重复调用：**限同一 runId 内**比较，按**单调递增 seq（完成顺序）**排序，用 argsHash 判同参，窗口阈值写进配置
  - 超时率：主口径为**最终超时失败率**（终态 status=timeout 且属诊断类 HTTP 工具）/ 诊断 HTTP 工具调用数，
    分母**不含**本地 circuit_open 与 P1 block（它们根本没发 HTTP）
  - 熔断次数：**先按映射后的 seq 升序排序**（与重复调用一致）并**按所属熔断器/服务实例分组**，再统计 `circuitState` **从 closed/half_open 变为 open 的转变次数**，
    不是把 open 期间每个被拒调用各计一次
  对照数据用主项目**指定对照 runId**（单因子消融）与**专门的故障注入 trace**，
  不是笼统的"两轮数据"。**规则能力验证**（正常 vs 故障，算检出率/误报率）与
  **改造收益证明**（同故障场景同注入、只切一个开关）必须分开表述。
  注意：重试/熔断策略若无独立 flag，切其它开关不能声称证明熔断变好。

## 工程约束

1. 只修改当前任务列出的文件（范围见 `docs/fork-scope.md`）。需要改动范围外文件时先说明原因并等确认；
   用户批准的范围变更或 T2 选定规则后，**先更新 docs/fork-scope.md 并单独 docs: commit 再改代码**。
2. 新增格式必须走 adapter 模式：参照现有 adapter 写法与命名约定并注册。
   **不改核心事件模型、不改视图布局与交互框架**；
   **允许在既有规则/展示扩展点新增诊断规则与展示项**（T2 需要在 Insights 呈现）。
   若新增格式需要改格式识别白名单、文件选择器选项或 Worker 分支，
   **先报告范围变更并等用户确认**，不要写完 adapter 才发现前端导不进来。
3. **规则按落点映射表的原生路径读取字段**（如 `metadata.argsHash`，不要假设顶层 `event.argsHash`），
    类型安全访问；**规则单测样本必须由 T1 adapter 实际产出（或调用其映射函数生成）**，
    禁止手写顶层理想化对象。阈值必须可解释，
   说明为什么定这个值，不要留魔数。
4. 优先复用现有依赖与代码风格，不擅自引入新框架或新依赖。
5. 不实现「非目标」中列出的功能，不顺手增加自认为合理的能力。
6. 不允许通过关闭类型检查、跳过测试、注释掉断言来绕过问题。
7. 关键路径必须有自动化测试：新增 adapter 的字段归一化、新增诊断规则的触发与不误报。
   测试文件位置与命名**遵循仓库现有约定**（先勘察确认，不要凭本文假设）。
8. 演示数据必须是合成数据并明确标注，不使用真实隐私 trace，不声称是 benchmark 结果。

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
