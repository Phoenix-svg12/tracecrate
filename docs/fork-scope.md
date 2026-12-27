# fork 改造范围（Fork Scope）

TC_UPSTREAM_BASE_SHA: 534da067199b519725ed1387db8d23d3b4dca78b

## T1：pi 事件 adapter
- 已选定规则/范围：实现 pi adapter（id=`pi`），直接消费 pi 原始工具终态事件 JSONL（一文件一 runId，含多 runId 报错），归一化到原生 schema。
- 批准修改文件范围：
  - `src/adapters/pi.adapter.ts`（新增）
  - `src/core/types.ts` 与 `src/core/helpers.ts`（仅新增可选 `meta` 与 `runId` 字段及 Zod 声明，不改现有字段）
  - `src/core/import.test.ts`（仅更新硬编码 adapter id 列表断言，加入 `'pi'`）
  - `src/core/pi-adapter.test.ts`（新增测试）
  - `examples/pi.jsonl`（新增合成样例）
  - `docs/pi-event-contract.md`（契约副本 + 字段落点映射表 + 归一化规则）
  - `docs/formats.md`（补一节 pi 格式说明，可选）
  - `docs/refactor-log.md`（追加变更日志）
  - 范围外：不改 `src/App.tsx`、`src/core/import.ts`、`import.worker.ts` 文案与分发逻辑（仅新增 adapter 自注册即可自动发现）。
- 验收标准：
  - `detect` 窄且互斥（要求记录含 runId/seq/toolCallId/toolName 且无 schemaVersion）
  - 缺失/null 的 durationMs 省略键，不填 0；status 与 kind 按 AGENTS.md 映射（blocked/circuit_open → kind='system'）
  - `docs/pi-event-contract.md` 含完整字段落点映射表；单测断言真实输出对象在映射路径有值
  - 输入工具记录数 == 输出工具事件数（skipped 非对象/无法识别记录逐条写入 trace.warnings）
  - 现有测试更新列表断言后全过，Compare/导出兼容

## T2：诊断规则
- 已选定规则：① 重复调用 ② 最终超时失败率（共 2 条；③ 熔断触发次数为未选定，属本期非目标）
- 批准修改文件范围：`src/core/analysis.ts`（仅在 getFindings 增加规则与顶部阈值常量）、`src/core/analysis.test.ts` 或新增规则测试文件（样本由 T1 adapter parse 实际产出）、`docs/refactor-log.md`。
- 验收标准（仅对已选定的 2 条验收）：
  - 重复调用：kind='tool' 按 seq 排序，按 name+argsHash 计数 ≥4 触发 1 条 warning，eventIds 齐全；单测验证 <4 不触发、≥4 触发 1 条、跨 key 不串
  - 超时率：只统计 kind='tool' 且 name ∈ {log_parse, log_anomaly}，分子为 meta.errorKind === 'timeout'，超时次数 ≥2 触发 1 条 warning，eventIds 齐全；验证 P1 block（kind='system'）不计入分母

## 交付与顺序
- 先实现 T1，验收测试通过后单独 commit（feat: 新增 pi 事件 adapter）；再实现 T2，通过后单独 commit（feat: 新增重复调用与超时率诊断规则）。
- T1 先用契约构造的小样例与 `examples/pi.jsonl` 测试；待 pi 侧 P3b 真实导出 trace 产出后，再用真实文件做一次端到端导入验证并记入变更日志。

## 非目标 / 延期
- ③ 熔断触发次数规则（未选定，本期非目标）
- UI 支持格式说明文案、支持格式下拉（不存在下拉，不新增）
- 修改 Compare 支持聚合批次（只按现有单条 trace Compare 使用）
- P1-off 危险基线（由 pi 侧延期，与本仓库无关）

## 补充验证与文档说明（用户批准后追加）
- P4 批次真实 trace 与故障注入探针的 T1/T2 端到端补充验证：不修改运行时代码；验证脚本为临时测试文件，跑完删除且不提交外部 trace fixture；仅将验证结果与边界记录追加至 `docs/refactor-log.md`（已单独 `docs:` commit 落盘）。
- 根 `README.md` 顶部二次开发说明：批准仅在 `README.md` 顶部追加二次开发声明、T1/T2 改动范围与上游入口链接（保留上游原始 README 内容），作为独立 `docs:` commit。

## 第三轮审查修复与 UI/Compare/样本范围批准（2026-12-26）

用户批准本次范围变更；仍不改 15 字段输入契约、不改 `src/core/types.ts` / `src/core/helpers.ts` 的 meta 7 子字段与 Zod schema，不改上游现有 4 个 adapter。

- 代码范围：
  - `src/adapters/pi.adapter.ts`：错误/超时事件可读 content、重复 `toolCallId` 跳过告警、混合 `caseId` 告警。
  - `src/core/analysis.ts`（仅 `getFindings` 与顶部常量，不改上游规则对非 pi trace 的行为）：去除与上游 `identical-input` 的重复卡片；重复调用加 60s 滑动时间窗口并合并重叠窗口；超时规则命名口径澄清为累计次数阈值。
  - `src/core/compare.ts`（仅把 `meta.argsHash` / `meta.errorKind` / `meta.circuitState` / `meta.timeoutAttempts` 纳入字段比较）。
  - `src/core/query.ts`（仅搜索字段纳入 `meta`）。
  - `src/components/Timeline.tsx`（仅 Metadata 展示加入 `meta` 字段）。
  - `src/components/EventComparison.tsx`（仅 `fieldLabels` 补 meta 标签，不改布局结构）。
- 测试范围：`src/core/pi-adapter.test.ts`、`src/core/pi-diagnostics.test.ts`、`src/core/compare.test.ts`、`src/core/query.test.ts`（追加用例），以及新增 `tests/pi.spec.ts`（Playwright）；不改无关既有测试。
- 样例与依赖范围：
  - `examples/pi-repeat-probe.jsonl`、`examples/pi-timeout-probe.jsonl`：合成案例输入上的真实模型运行产生的 pi 终态 trace 小样（非 benchmark，无密钥/token）。
  - `examples/pi-real-smoke.jsonl`：内容不改，仅在文档中明确标注为早期手工合成的 smoke 样例。
  - `package.json`、`package-lock.json`：仅允许非破坏性 `npm audit fix` 安全补丁更新，禁止大版本强制升级（不加 `--force`）。
- 文档范围：`docs/fork-scope.md`（本节）、`docs/pi-event-contract.md`、`docs/formats.md`、`docs/refactor-log.md`、`README.md`。
- 非目标：不实现第 3 条规则（熔断触发次数）；不修改 `src/App.tsx`、`src/core/import.ts` 支持格式说明文案；不硬编码本机 Chrome 路径到提交的 `playwright.config.ts`。
- 命名口径：超时规则在文档与 README 中统一称为“**诊断工具累计超时次数阈值规则**（超时 ≥2 次触发，同时展示超时百分比；非纯比率阈值）”；原始 T2 描述中的“最终超时失败率”仅作历史名称，代码 title `Diagnostic HTTP tool timeouts observed` 与 `TIMEOUT_MIN_COUNT = 2` 阈值逻辑不变。

## Fork CI 与 README 界面截图补充范围（用户批准）
- 批准移除 `.github/workflows/` 下继承自上游的 `ci.yml`、`pages.yml`、`release.yml`（防 fork 触发 Pages 部署与 release 发布），新增 `.github/workflows/fork-ci.yml` 并在 `README.md` 补 CI 徽章。
- 批准新增由合成案例探针样例截取的界面说明图 `docs/screenshots/pi-timeout-timeline.png` 与 `docs/screenshots/pi-timeout-insights.png`（不含任何真实隐私数据）并在 `README.md` 引用、同步分支说明与变更日志。

## 第四轮：中英文双语 UI（默认中文）范围批准（2026-12-27）
用户批准本次范围变更，明确放开此前“不改 `src/App.tsx`”的限制（仅限 i18n 与语言切换相关改动）。

- 新增文件范围：
  - `src/i18n/`（`zh.ts`、`en.ts`、`index.tsx` 或等价结构）
  - `src/core/i18n.test.ts`、`tests/i18n.spec.ts`
- 批准修改文件范围：
  - `src/main.tsx`、`src/App.tsx`（本次明确放开，仅 i18n 文案与语言切换控件）、`index.html`
  - `src/components/Timeline.tsx`、`Insights.tsx`、`Compare.tsx`、`EventComparison.tsx`、`ExportDialog.tsx`、`useTraceImport.ts`、`format.ts`（仅必要处）
  - `src/core/analysis.ts`（仅 `getFindings` 增加可选 `locale` 参数与规则去重改为按 finding id 前缀，默认英文输出不变）
  - `src/App.css` 或 `src/components/workbench-v2.css`（仅语言切换按钮样式，不改布局结构）
  - `playwright.config.ts`（仅在 `use` 中加 `locale: 'en-US'`，不写死 Chrome 路径）
  - `docs/refactor-log.md`、`README.md`
- 验收要点：
  - 语言判定优先级：`?lang=zh|en`（合法值生效并写 localStorage）> localStorage `tracecrate-lang` > `navigator.language`（`zh*` → 中文，`en*` → 英文，其它/空 → 中文）；默认中文；首次渲染同步确定语言避免闪烁。
  - 顶部栏最右侧提供紧凑切换按钮（中文界面显示 `EN`，英文界面显示 `中文`，带本地化 aria-label/title，可键盘聚焦）；切换立即重渲染、写 localStorage、同步 `document.documentElement.lang` 与 `document.title`，不丢失当前 tab/会话/筛选/分页状态。
  - 英文文案与当前界面逐字一致（现有 Playwright 英文断言不变）；`playwright.config.ts` 设置 `locale: 'en-US'`；新增 vitest 字典/解析测试与 Playwright i18n 测试；`npm run check` exit 0。
  - `src/core/analysis.ts` 的 `getFindings(trace, locale?)` 默认 `'en'` 输出与现有一致，`'zh'` 输出中文标题/描述且 `eventIds` 一致；去重按 `repeated-call-` / `identical-input-` id 前缀。
  - 更新 `docs/refactor-log.md` 六块记录与 `README.md` 顶部说明。
- 非目标：
  - 不翻译 trace 数据本身（事件 `name` / `content` / `input` / `output`、`model`、`source`、`trace.warnings` 原文）。
  - 不改 15 字段 pi 契约与 adapter；不新增第三方 i18n 依赖；不新增任何网络请求（字体、翻译服务一律禁止）。
  - 不改导出 HTML/JSON 报告的内容结构与脱敏策略（导出报告不双语）。

## 中文界面实测截图范围批准（2026-12-27）
用户要求将 trace 展示效果的中文界面截图推送到 GitHub。

- 批准新增由合成案例探针样例 `examples/pi-timeout-probe.jsonl` 实机截取的中文界面说明图：
  - `docs/screenshots/pi-timeout-timeline-zh.png`
  - `docs/screenshots/pi-timeout-insights-zh.png`
- 批准修改 `README.md` 截图区引用中文界面截图、`docs/refactor-log.md` 记录本轮截图补充。
- 非目标：不改运行时代码 / 测试 / 依赖，不新增真实隐私 trace；截图只含合成样例数据与界面文案。

