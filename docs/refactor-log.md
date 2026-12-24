# 二次开发改造日志

## T1：pi 事件 adapter（2026-12-24）

### 1. 改了什么

- `src/adapters/pi.adapter.ts`（新增）：自注册 `id='pi'` adapter，消费 pi 工具终态事件 JSONL；一文件一 `runId`，多 `runId` 抛错；字段归一化、状态映射、跳过记录逐条 warn。
- `src/core/types.ts`（修改）：`TraceEvent` 新增可选 `meta?: EventMeta`；`Trace` 新增可选 `runId?: string`。
- `src/core/helpers.ts`（修改）：新增 Zod `eventMetaSchema`（strict object、子字段全部 optional），`traceSchema` 声明 `meta` 与 trace `runId`。
- `src/core/import.test.ts`（修改）：自动发现 adapter 列表断言加入 `'pi'`。
- `src/core/pi-adapter.test.ts`（新增）：12 条测试覆盖映射路径、null/0 duration、状态映射、多 runId 拒绝、逐条 skipped、detect 互斥、strict meta、Compare/导出兼容。
- `examples/pi.jsonl`（新增）：合成样例（单 `runId=run-demo-001`，含 4 次同参调用、2 次诊断工具超时、1 次 P1 block、1 次本地熔断拒绝）。
- `docs/pi-event-contract.md`（新增）：契约副本、字段落点映射表、状态映射、检测/跳过的口径与不变量。
- `docs/formats.md`（修改）：新增 pi 格式小节。
- `artifacts/raw/t1-verify.txt`、`artifacts/raw/t1-targeted.txt`（新增）：完整命令输出。

核心映射片段（`src/adapters/pi.adapter.ts`）：

```ts
let kind: EventKind = 'tool';
let nativeStatus: EventStatus = status === 'ok' ? 'ok' : 'error';
let content = '';
if (status === 'blocked' || status === 'circuit_open') {
  kind = 'system';
  nativeStatus = 'unknown';
  const prefix = status === 'blocked' ? 'P1 blocked' : 'Local circuit open';
  content = `${prefix}: ${toolName}${argsSummary ? ` - ${argsSummary}` : ''}`;
}
const meta: EventMeta = {
  runId, caseId: recordCaseId, seq, argsHash, errorKind, circuitState, timeoutAttempts,
};
builder.add({
  id: eventId, kind, name: toolName, content, input: argsSummary, timestamp: startTs,
  ...(durationMs === null ? {} : { durationMs }), status: nativeStatus, meta,
});
```

### 2. 为什么这么改

- **原问题**：仓库只支持 Claude Code / Codex / OTLP / 原生 JSON，无法直接消费主项目 pi 导出的工具终态事件；原生 schema 也没有承载 `runId/seq/argsHash/errorKind/circuitState/timeoutAttempts` 的路径。
- **采用的方案**：新增自注册 adapter（`import.meta.glob` 自动发现，不改 dispatcher / Worker / UI）；按用户批准给 `TraceEvent` 增加可选 `meta`、给 `Trace` 增加可选 `runId`，Zod strict object 校验；`blocked`/`circuit_open` 映射为 `kind='system'` 以排除工具统计；`durationMs` 为 null 时省略键；记录级异常逐条写 indexed warning。
- **替代方案及代价**：
  - 把额外字段编码进 `input`/`content` 字符串：不改事件模型，但规则需要解析字符串、字段语义与校验丢失，且与用户指定的 `event.meta.*` 读取口径不符。
  - 改 dispatcher/Worker 让一文件产出多 trace：可支持多 runId 合并输入，但用户明确 pi 一文件一 runId，且改核心分发链路超出 T1 最小范围。
- **本方案牺牲**：`sessionId`、`toolCallId`、`evidenceRefs` 仅做输入校验不落盘（未获准进入 `meta`）；`meta` 不参与现有 Compare 字段比较；UI 现有 `useTraceImport` 仍会为 session 生成 `import-<uuid>`（未修改范围外文件），`trace.runId` 与 adapter/parseTrace 输出的 `trace.id` 保留 runId。
- **对 export-policy 的影响**：未削弱脱敏策略。structure 模式维持严格 allowlist，新增的可选 `meta` 与 trace `runId` 被排除在导出结果外；patterns 模式由既有递归 `scrubValue` 一并处理 `meta` 内的字符串（含 `argsHash` 等），并保留原有密钥/路径脱敏；两种模式导出结果均可重新导入。

### 3. 过程中遇到的问题

- **问题 1（环境）**：首次 `npx vitest` 拉取了错误的 vitest 4 且提示 `@vitejs/plugin-react` 不存在。定位：仓库没有 `node_modules`；根因：依赖未安装，`npx` 退回远端包；解决：执行 `npm ci`（按已有 `package-lock.json`，Node v25.9.0 触发 vitest 5 的 EBADENGINE 警告但可运行）；下次：动工前先确认 `node_modules` 是否存在。
- **问题 2（测试）**：`oxlint`/`tsc -b` 报 `pi-adapter.test.ts` 重复 key `eventId`。定位：`record({ seq: 3, eventId: 'missing-event-id', eventId: undefined })` 同一字面量重复属性；根因：手写对象字面量覆盖写法错误；解决：改为 `record({ seq: 3, eventId: undefined })`；下次：构造缺字段样本时直接在 helper 参数里覆盖单个 key。
- **问题 3（测试）**：检测互斥测试失败，断言 `claude.detect(Claude record)` 为 false 实际为 true。定位：测试把“Claude 应识别自己的记录”写反；根因：测试期望写错而非 adapter 问题；解决：改为期望 true，并保留 pi.detect 对 Claude 记录为 false 的断言；下次：互斥测试分别断言“本格式命中”和“其它格式不命中”。

### 4. 验证结果

- 针对性测试：`npx vitest run src/core/pi-adapter.test.ts src/core/import.test.ts` → 2 files passed, 74 tests passed（完整输出 `artifacts/raw/t1-targeted.txt`）。
- 聚合检查：`npm run check` → `oxlint` 0 warnings/0 errors；`vitest run` 9 files / 237 tests passed；`tsc -p tsconfig.e2e.json` 通过；`tsc -b && vite build` 通过（`dist/index.html`、CSS/JS 产物生成）。完整输出 `artifacts/raw/t1-verify.txt`。
- 逐项验收：
  - `detect` 窄且互斥（非空、每条含 runId/seq/toolCallId/toolName、无 schemaVersion）：测试覆盖，且不误捕 Claude/Codex/原生/OTLP。
  - `durationMs: null` 省略键、`0` 保留：测试覆盖。
  - 状态映射（ok/error/timeout 为 tool；blocked/circuit_open 为 system+unknown 且 content 写原因）：测试覆盖。
  - 字段落点真实输出断言（`trace.runId/id/name/source`、`event.meta.*`、timestamp/input/durationMs/status）：测试覆盖。
  - 输入记录与输出事件计数：合法样例 9 条输入 → 7 tool + 2 system；非法记录逐条 indexed warning，事件数 == 输入数 - skipped 数；非对象 JSONL 行走 decode warning。
  - 多 runId 报错不合并：测试覆盖。
  - 现有测试更新列表断言后全过；Compare 对含 meta trace 正常执行；structure/patterns 导出后均可重新导入：测试覆盖。
- 改造前后对比：未做对比（无旧版 pi 导入能力，未做基准/性能测量）。

### 5. 遗留与下一步

- 已知限制：`sessionId` / `toolCallId` / `evidenceRefs` 不持久化（仅校验）；UI session id 由既有 `useTraceImport` 随机生成，`trace.runId` 保存原始 runId；真实 pi 导出 trace 尚未到位，T1 先用契约合成样例验证，待 P3b 真实文件产出后补一次端到端导入验证。
- 下一步：实现 T2 选定规则（① 重复调用、② 最终超时失败率），测试样本由本 T1 adapter 的 `parse` 实际产出；③ 熔断触发次数不在本期范围。

### 6. 后续修正

- 2026-12-24（commit 待本次 fix 提交）：真实 P3b trace 验证发现契约偏差并修复。
  - 实测：直接 `parseTrace` 导入只读真实文件 `E:\Phoenix\AgentProject\pi\artifacts\raw\p3b\smoke-p3b.raw-trace.jsonl` 报 `No supported events found`；pi adapter 被 detect 命中但 5 条记录全部 skipped。
  - 定位与根因：真实记录每行恰好 15 个字段（`seq / runId / caseId / sessionId / toolCallId / toolName / argsHash / argsSummary / startTs / durationMs / status / errorKind / circuitState / timeoutAttempts / evidenceRefs`），**没有 `eventId`**；`pi.adapter.ts` 此前把 `eventId` 当必填校验，导致全部 skip。
  - 修复：移除 `eventId` 必填校验与重复 eventId 逻辑；原生 `TraceEvent.id` 改为 `${runId}:${seq}`（同一 runId 内 seq 严格递增保证唯一；重复 `${runId}:${seq}` 仍逐条 skip 并写警告）；同步移除 `examples/pi.jsonl` 与测试中的 `eventId` 字段并更新 id 断言；新增合成样例 `examples/pi-real-smoke.jsonl`（5 条 15 字段：4 tool + 1 system，第 5 条 `bash` `blocked` 且 `durationMs: null`）作为永久回归；更新 `docs/pi-event-contract.md` 与 `docs/formats.md`（字段表以 15 个真实字段为准，映射 `runId + seq → events[].id = ${runId}:${seq}`）。
  - 真实文件只读验证结果：parse 成功产出 5 条事件（4 条 `kind='tool'` + 1 条 `kind='system'`）；第 5 条 `bash` 无 `durationMs` 键，`meta.errorKind='none'`、`meta.circuitState='closed'`、`meta.argsHash` 非空、`meta.seq=5`；`trace.warnings` 为 0；`getFindings(trace)` 正常执行不报错，输出 `[real-pi-smoke] findings=0: (none)`。测试通过条件读取真实路径（文件存在才运行，其他机器自动 skip），永久 CI 回归依赖 `examples/pi-real-smoke.jsonl`。
  - 验证命令：`npx vitest run src/core/` → 10 files / 246 tests passed；`npm run check` 全过 exit 0（lint 0 warnings/0 errors、243→246 tests、tsc e2e、`tsc -b && vite build` 通过）；完整输出 `artifacts/raw/real-trace-verify.txt`（已 gitignore，不进 git）。
  - 过程问题：真实测试最初直接 `import 'node:fs'`，`tsc -b` 因 `tsconfig.app.json` 的 `types` 仅含 `vite/client` 报 TS2591；未修改 tsconfig，改用无 Node 类型依赖的动态 `import('node:' + 'fs')` 只读加载器，条件运行/跳过，`npm run check` 通过。

## T2：pi 诊断规则（2026-12-24）

### 1. 改了什么

- `src/core/analysis.ts`（修改）：
  - 顶部新增带注释常量 `REPEATED_CALL_THRESHOLD = 4`、`TIMEOUT_MIN_COUNT = 2` 与诊断 HTTP 工具集合 `{'log_parse', 'log_anomaly'}`。
  - `getFindings()` 新增 2 条规则：同 run 内按 `meta.seq` 升序、`${name}::${argsHash}` 分组的重复调用（≥4 触发 1 条 warning）；诊断 HTTP 工具的最终超时失败率（`kind='tool'` 且工具名在集合内，分子为 `meta.errorKind === 'timeout'`，≥2 触发 1 条 warning）。
- `src/core/pi-diagnostics.test.ts`（新增）：6 条测试；所有样本通过 T1 adapter 的 `parseTrace` 从契约 JSONL 或 `examples/pi.jsonl` 实际产出。
- `docs/refactor-log.md`（修改）：追加本条六块记录。
- `artifacts/raw/t2-verify.txt`（本地生成，`.gitignore` 已忽略，不进 git）：完整命令输出。

新增规则核心片段（`src/core/analysis.ts`）：

```ts
export const REPEATED_CALL_THRESHOLD = 4;
export const TIMEOUT_MIN_COUNT = 2;
const DIAGNOSTIC_HTTP_TOOLS = new Set(['log_parse', 'log_anomaly']);
// ...
const diagnostic = trace.events.filter((event) =>
  event.kind === 'tool' && DIAGNOSTIC_HTTP_TOOLS.has(event.name));
const timeouts = diagnostic.filter((event) => event.meta?.errorKind === 'timeout');
if (timeouts.length >= TIMEOUT_MIN_COUNT) {
  const total = diagnostic.length;
  const rate = total > 0 ? (timeouts.length / total) * 100 : 0;
  findings.push({
    id: `diagnostic-timeout-${findings.length + 1}`, severity: 'warning',
    title: 'Diagnostic HTTP tool timeouts observed',
    description: `${timeouts.length} of ${total} diagnostic HTTP tool calls ended with errorKind=timeout (final timeout failure rate ${rate.toFixed(1)}%; threshold ${TIMEOUT_MIN_COUNT} timeouts). This observation does not establish a root cause.`,
    eventIds: timeouts.map((event) => event.id),
  });
}
```

### 2. 为什么这么改

- **原问题**：已有启发式规则只看通用错误/耗时/相同 input 文本，无法表达 pi 的排查语义：同一 run 内按 `argsHash` 判定的同参重复调用，以及诊断类 HTTP 工具的最终超时失败率。
- **采用的方案**：严格按 `docs/fork-scope.md` 只实现已选定的 2 条规则；重复调用仅对 `kind='tool'` 且 `meta.argsHash` 非空的记录按 `meta.seq` 排序分组，`>=4` 触发 1 条 warning；超时率只对 `kind='tool'` 且工具名为 `log_parse`/`log_anomaly` 的事件统计，`meta.errorKind === 'timeout'` 数量 `>=2` 触发 1 条 warning，并在 description 写明分子/分母/百分比。阈值放 `analysis.ts` 顶部常量并注释。
- **替代方案及代价**：
  - 复用现有 `identical-input` 规则：无需新增代码，但按完整 input 文本比较，无法利用稳定 `argsHash`，也不限 `runId`/`seq` 口径，且阈值和展示口径与验收不一致。
  - 实现全部 3 条规则（含熔断转变次数）：超出本期选定范围，增加熔断器分组与状态转变统计复杂度、测试面扩大。
- **本方案牺牲**：不实现熔断触发次数规则（列入非目标）；重复调用只统计带 `meta.argsHash` 的事件（缺少 argsHash 不视为同参证据，避免误报并保持既有测试语义）；超时率以次数阈值触发而非仅按比例报警；未新增配置文件。

### 3. 过程中遇到的问题

- **问题**：`tsc -b` 报 `src/core/analysis.ts(140,36): error TS2552: Cannot find name 'TraceEvent'`；此时 vitest 已先跑通，只有最后的 build 暴露问题。定位：新增 `Map<string, TraceEvent[]>` 时未在类型导入中加入 `TraceEvent`；根因：编辑 import 时遗漏新增类型；解决：改为 `import type { Finding, Trace, TraceEvent, TraceStats, Usage }` 后重跑；下次：新增类型标注前先核对 import 列表，并确保最终执行包含 `tsc -b` 的完整 `npm run check`。
- **既有测试误触发检查**：`analysis.test.ts` 中 `requires three EXACT name/input matches` 在追加第 5 条事件后有 4 条同名事件但无 `meta`。新增重复规则要求 `meta.argsHash` 为非空字符串才参与分组，因此不会把缺失 argsHash 的事件归入匿名 key，原测试未被误触发，未修改或删除任何原有测试。
- **口径注意点**：`blocked`/`circuit_open` 由 T1 adapter 映射为 `kind='system'`；超时规则按 `kind='tool'` 过滤，即使这两类记录携带 `errorKind='timeout'` 也不进入分母/分子，测试已显式覆盖。

### 4. 验证结果

- `npx vitest run src/core/` → 10 files passed, 243 tests passed（完整输出 `artifacts/raw/t2-verify.txt`）。
- `npm run check` → `oxlint` 0 warnings/0 errors；`vitest run` 10 files / 243 tests passed；`tsc -p tsconfig.e2e.json` 通过；`tsc -b && vite build` 通过（`✓ built in 387ms`）。完整输出 `artifacts/raw/t2-verify.txt`。
- 新增 `src/core/pi-diagnostics.test.ts` 6 条测试逐项覆盖：
  - 重复调用 <4 不触发（全部返回空 findings）。
  - ≥4 触发且仅 1 条 warning，`eventIds` 按 `meta.seq` 升序（输入乱序 4/1/3/2 仍输出 1/2/3/4）。
  - 4 次 `hash-a` + 3 次 `hash-b` 只对 `hash-a` 触发 1 条，不同 `argsHash` 不串。
  - 2 次诊断工具最终超时触发 1 条 warning；`blocked`/`circuit_open`（即使带 `errorKind='timeout'`）与非诊断工具 `bash` 不计入，description 为 `2 of 3`、`66.7%`；含 `durationMs: null` 记录不报错。
  - 仅 1 次真实超时 + blocked/circuit_open 不触发。
  - `examples/pi.jsonl` 经 T1 adapter 实际解析后：重复调用命中 `pi-evt-1..4`，超时命中 `pi-evt-5..6`（`2 of 7`、`28.6%`）。
- 既有 `src/core/analysis.test.ts` 13 条测试未改动且全过。
- 改造前后对比：未做对比（未跑真实故障注入 trace 的检出率/误报率统计；合成样例仅验证规则触发与不触发）。

### 5. 遗留与下一步

- 已知限制：阈值为固定常量（`REPEATED_CALL_THRESHOLD=4`、`TIMEOUT_MIN_COUNT=2`），未提供配置文件；重复调用仅统计含 `meta.argsHash` 的事件；真实 pi 故障注入 trace 与对照 runId 尚未到位，规则能力验证（检出率/误报率）与改造收益证明留待真实数据后分别表述。
- 下一步：待 pi 侧 P3b 真实导出 trace 产出后，用真实文件做端到端导入验证与 T2 规则对照验证，并追加「后续修正」。

### 6. 后续修正

- 2026-12-24（commit 待本次 fix 提交）：同步 T1 契约修正，`src/core/pi-diagnostics.test.ts` 中真实/synthetic 样本断言由旧 `pi-evt-N` 改为 `${runId}:${seq}`（`run-demo-001:1..4`、`run-demo-001:5..6`）及 `run-rules:N`；规则逻辑与阈值未变，6 条测试全过。真实 P3b smoke trace 上 `getFindings` 触发 0 条（无 ≥4 同参重复、无 ≥2 诊断超时），属于样本本身无对应故障信号，并非规则异常。
