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

## P4 真实 trace 补充验证（T1/T2 端到端）（2026-12-25）

> 数据声明：本轮输入全部是**合成故障案例**（`case-01` / `case-02` / `case-big`）的模型运行 trace，非真实生产隐私数据、非生产 benchmark；A 组为 pi P4 Golden Corpus 产物，B 组为明确标注的 fault-injection capability probes。本轮无运行时代码改动。

### 1. 改了什么

- 运行时代码：无改动（`src/` 未修改）。
- `src/core/__p4_local_verify.test.ts`（临时测试，跑完已删除，不提交）：经真实 `parseTrace` 导入管道（自动 detect → `pi` 注册 adapter）验证 18 个 P4 trace 的导入保真与 T2 零误报、2 个故障探针 trace 的 T2 正向触发与阈值边界，以及 Compare/导出兼容；结果同时导出到 `pi 仓库 artifacts/raw/t2-probes/tc-verification-result.json`。
- `docs/refactor-log.md`（修改）：追加本六块记录。
- `pi 仓库 artifacts/raw/t2-probes/`（pi 仓库 gitignored，未进入任何仓库提交）：探针脚本 `run-t2-probe.mjs`；两次运行目录 `probe-repeat-a1/`、`probe-timeout-a1/`（各自含 `raw-trace.jsonl`、`runtime-config.json`、`summary.json` 等）；结果 `tc-verification-result.json`。
- 本地 `artifacts/raw/p4-verify-targeted.txt`、`artifacts/raw/p4-verify-check.txt`、`artifacts/raw/p4-verify-test.txt`（tracecrate gitignored，不进 git）：完整命令输出。

关键验证片段（临时 vitest 经 T1 adapter 实际解析后断言，非手造对象）：

```ts
const rawRecords = readRaw(tracePath);
expect(detectId(rawRecords)).toBe('pi');
const trace = parseTrace(text, basename(tracePath));
expect(trace.source).toBe('pi');
expect(trace.runId).toBe(run.runId);
expect(trace.id).toBe(run.runId);
expect(trace.name).toBe(`${run.caseId} / ${run.runId}`);
expect(trace.warnings).toEqual([]);
expect(trace.events).toHaveLength(rawRecords.length);
// ...
const findings = getFindings(trace);
expect(findings.filter((f) => f.title === 'Repeated tool calls observed')).toHaveLength(0);
expect(findings.filter((f) => f.title === 'Diagnostic HTTP tool timeouts observed')).toHaveLength(0);
```

### 2. 为什么这么改

- **原问题**：T1/T2 此前只用契约合成样例和单条 P3b smoke trace 验证，缺少（1）pi P4 Golden Corpus 18 条真实模型运行 trace 的端到端导入保真与 T2 零误报证据；（2）真实模型执行 trace 上 T2 两条规则的正向触发证据（自然排障 trace 中无 timeout、无 ≥4 同参重复）。
- **采用的方案**：只做补充验证，不改运行时。先用 manifest 的 `traceSha256` 逐文件核对 18 个 P4 trace 未篡改；再用真实 `parseTrace` + `import.meta.glob` 自动注册链路逐文件解析并核对字段落点、事件数、id、`durationMs` 省略与 `warnings`；对 18 条 trace 调用 `getFindings` 统计 T2 两条规则误报；随后在 pi 仓库 gitignored 目录下写探针脚本，复用 `run-p7-smoke.mjs` 的密钥注入、诊断服务启停与 Git Bash 调用方式，真实运行 2 次受控故障注入（重复同参 `log_search`、20ms 超时 `log_parse`），产生真实 15 字段终态 trace，再用同一 T1 adapter 解析并验证 T2 规则；最后抽查真实 trace 的 Compare 与导出。
- **替代方案及代价**：
  - 只扩展合成样例：无需真实运行，但无法证明规则在真实模型执行 trace 上可用，也无法覆盖 18 条真实 Golden Corpus 文件。
  - 手写 JSONL 触发规则：最省事，但违反「规则单测样本必须由 T1 adapter 实际 parse 产出」口径，也不能证明真实 pi 运行会产出匹配字段。
  - 将临时测试留在仓库并引用本机绝对路径：可长期跑，但超出 `docs/fork-scope.md` 批准文件范围、依赖外部真实 trace 与机器路径，且会引入非合成 fixture 风险。
- **本方案牺牲**：临时测试不提交，仓库内永久回归仍依赖已有合成样例；B 组只是 2 个明确标注的 capability probes，不是大样本统计；Compare/导出只抽查 1 对真实 trace，未对 18 条逐一导出；A 组为 2 个配置 × 3 个合成案例 × 3 次重复，不代表生产分布。
- **口径声明**：探针 2 的 `P3_RETRY_ENABLED=false` / `P3_CIRCUIT_BREAKER_ENABLED=false` 与 `maxRetries=0` **仅用于故障注入以验证规则检出能力**，未做重试/熔断策略 A/B，**不声称 P3 策略改进，也不声称 T2 带来准确率提升**。T2 本轮结论为：规则检出能力在真实模型 trace 上得到验证；18 条无异常特征的真实 trace 零误报。

### 3. 过程中遇到的问题

- **问题 1（数据口径）**：预统计与实测不一致。现象：预统计为 `full` 67 条 ok + 9 条 blocked（推得 76 条）、`p7_off` 65 条 ok + 9 条 blocked（74 条）；脚本逐行实测为 `full` 共 67 条（**58 ok + 9 blocked**）、`p7_off` 共 74 条（65 ok + 9 blocked），合计 141 条。定位：按 manifest 逐个读取原始文件逐行解析，并核对 18 个文件 sha256 与 manifest `traceSha256` 18/18 一致（manifest `gitSha=2c0795dc5fcbfc6371f05c0d773bf548b7180de4`），确认文件未篡改。根因：预统计把 `full` 的总条数误写成 ok 条数（67 = 58 + 9）。解决：断言按实测数字 67/58/9、74/65/9、总 141 写入，不动运行时逻辑。下次避免：计数断言直接由脚本读取原始记录和 manifest 校验结果生成，不直接采信人工预统计。
- **问题 2（临时测试笔误）**：临时 vitest 首次运行 2 条 B 组用例报 ENOENT。现象：A 组与 Compare/导出通过，B 组 `readRaw` 打开路径时报错，路径内容竟是整段 JSONL 文本。定位：失败栈在 `readRaw` → `fs.readFileSync`；`readRaw` 接收路径参数，但 B 组调用时传入了已读取的 `text`。根因：临时测试辅助函数调用笔误，与 adapter/规则无关。解决：改为传入 `PROBE_PATHS.*` 路径；重跑 5/5 passed。下次避免：读取类辅助函数在调用处明确区分 path/text，并先跑 targeted test 再导出结果。
- **问题 3（环境，非本仓库污染）**：pi 工作区并行改动。现象：开工前 `git -C pi status --short` 显示 `M docs/refactor-log.md`、`M tools/eval/README.md`、`?? artifacts/`；探针跑完后变为干净（并行提交完成）。定位/确认：本任务只写 `artifacts/raw/t2-probes/`，`git check-ignore -v` 显示该目录命中 `.gitignore:65:artifacts/raw/`；未触碰 pi 任何 tracked 文件。

### 4. 验证结果

- 临时测试：`npx vitest run src/core/__p4_local_verify.test.ts` → 1 file / 5 tests passed，exit 0（完整输出 `artifacts/raw/p4-verify-targeted.txt`；测试文件随后删除，不提交）。
- **A 组 18/18 manifest 登记 trace**（sha256 18/18 匹配 manifest，manifest `gitSha=2c0795dc5fcbfc6371f05c0d773bf548b7180de4`）：
  - 导入：18/18 经真实 `parseTrace` 自动识别为 `pi` adapter，`trace.warnings` 全为 0；每文件事件数 == 源 JSONL 行数；事件合计 141（`full` 67 = 58 ok + 9 blocked；`p7_off` 74 = 65 ok + 9 blocked）；`id = ${runId}:${seq}` 文件内唯一；`trace.runId === trace.id === 源 runId`，`trace.name === caseId + " / " + runId`。
  - 映射：123 条 `kind='tool'` / 18 条 `kind='system'`；18 条 blocked 全部映射 `kind='system'`、`status='unknown'`；18 条源 `durationMs=null` 记录全部省略 `durationMs` 键（`'durationMs' in event === false`，0 条填 0）；18 条 blocked 的 `meta` 7 字段与源记录逐项相等；源记录 `status=timeout` 0 条、`errorKind=timeout` 0 条。
  - T2 负样本：18 个 trace 上 `Repeated tool calls observed` 0 条、`Diagnostic HTTP tool timeouts observed` 0 条（零误报）；上游原生规则 `Identical tool calls observed` 2 条（`full case-01-r1`、`p7_off case-big-r1`），已记录但不视为失败。
- **B 组 2 个真实 pi 故障注入探针**（各运行 1 次即达标，无重跑、无参数调整）：
  - 探针 1 `probe-repeat-a1`（`pi artifacts/raw/t2-probes/probe-repeat-a1/raw-trace.jsonl`，sha256 `7d313ef83383d8f8ad84d496c4cc9136f1d52dcf969eb1ac7db0a0b91385129d`）：
    - 参数：`timeoutMs=3000, maxRetries=1`，`P7_ENABLED=false`，`P3_RETRY_ENABLED=true, P3_CIRCUIT_BREAKER_ENABLED=true`；exitStatus 0，latency 12466 ms。
    - 构成：5 条 `log_search` `status=ok`，全部同一 `argsHash=506a96304c1c11d957b2147165c54ac814ebe1d00e5fbfa3d593212bb171be2b`（5 次同参重复）；`parseTrace` 后 5 events、warnings 0。
    - 规则：`getFindings` 恰 1 条 `Repeated tool calls observed`（severity `warning`，eventIds `probe-repeat-a1:1..5` 共 5 个，均可对应到 `meta.argsHash` 相同的事件）；`Diagnostic HTTP tool timeouts observed` 0 条（诊断工具事件数 0，交叉负对照成立）。description 原文：`5 calls to log_search share the same argsHash (threshold 4). This observation does not establish retries, intent, or a root cause.`（另有上游 `Identical tool calls observed` 1 条，不视为失败）。
  - 探针 2 `probe-timeout-a1`（`pi artifacts/raw/t2-probes/probe-timeout-a1/raw-trace.jsonl`，sha256 `1825d4556ff6f7fae0bc2dc8b98a3c0d4804a38baf590cef1eb01fe607ab7eb1`）：
    - 参数：`timeoutMs=20, maxRetries=0`，`circuit={failureThreshold:3,failureWindowMs:60000,openMs:30000}`，`P7_ENABLED=true`，`P3_RETRY_ENABLED=false, P3_CIRCUIT_BREAKER_ENABLED=false`；exitStatus 0，latency 3631 ms。
    - 构成：3 条 `log_parse` `status=timeout, errorKind=timeout, timeoutAttempts=1, circuitState=closed`（durationMs 27/29/29 ms），全部同一 `argsHash=e279d820d43539bfd359e86cf7a44d75b1f81208d1ccecd93568e29728a69048`；`parseTrace` 后 3 events、warnings 0。
    - 规则：`getFindings` 恰 1 条 `Diagnostic HTTP tool timeouts observed`（severity `warning`，eventIds `probe-timeout-a1:1..3` 共 3 个，恰等于全部 `meta.errorKind === 'timeout'` 事件 id；description 与源实测一致：`3 of 3 diagnostic HTTP tool calls ended with errorKind=timeout (final timeout failure rate 100.0%; threshold 2 timeouts). This observation does not establish a root cause.`）；`Repeated tool calls observed` 0 条（同参组 3 < 阈值 4，验证阈值边界 3 不触发、5 触发）；超时率分母严格等于 `kind='tool'` 且 `name ∈ {log_parse, log_anomaly}` 的事件数 3，`kind='system'` 事件 0 条，不计入（另有上游 `Tool reported an error` 3 条 + `Identical tool calls observed` 1 条，不视为失败）。
  - 隐私：两次探针均 `secretsAbsent=true`（caseToken 与 API key 不出现在 stdout/stderr/trace/audit/service log）；trace 为 15 字段终态记录，源字段列表无 `caseToken`。
- **Compare 与导出兼容**（真实 trace `p4-golden-full-case-big-r0` 8 events vs `p4-golden-p7-off-case-big-r0` 13 events）：
  - Compare：`compareEvents` all 16 rows（unchanged 1 / changed 4 / added 8 / removed 3），tools 15 rows（unchanged 0 / changed 4 / added 8 / removed 3），`unavailable` 无，不抛错，含 `meta` 事件正常参与。
  - 导出：structure 8 events（`meta` 不保留、`trace.runId` 不保留，JSON 1814 chars，可重新导入 8 events）；patterns JSON 4891 chars，不含 `caseToken`，可重新导入 8 events，`meta` 与 `argsHash` 保留；HTML 导出 8038 chars 含 TraceCrate 品牌。源记录字段恰为 15 个终态字段，无 `caseToken`。
- 完整检查（临时文件删除后）：
  - `npm run check` → exit 0：`oxlint` 0 warnings / 0 errors；`vitest run` 10 files / 246 tests passed；`tsc -p tsconfig.e2e.json` 通过；`tsc -b && vite build` 通过。完整输出 `artifacts/raw/p4-verify-check.txt`。
  - `npm test` → exit 0：10 files / 246 tests passed（与基线 246 一致）。完整输出 `artifacts/raw/p4-verify-test.txt`。
- 改造前后对比：未做对比（无运行时改动；未做重试/熔断 A/B，不声称 P3 策略改进或 T2 准确率提升；T2 结论限定为真实模型 trace 检出能力验证 + 18 条无异常特征真实 trace 零误报）。

### 5. 遗留与下一步

- 已知限制：A 组为 2 配置 × 3 合成案例 × 3 次重复的 18 条 Golden Corpus trace；B 组为 2 个合成 `case-01` 上的受控 fault-injection capability probe，非 held-out 数据集、非生产 benchmark，不代表生产误报率/检出率统计。
- 明确未做：无运行时代码改动、未调整阈值或规则、未新增/提交真实 trace fixture（临时 vitest 已删除）；未实现熔断触发次数规则（本期非目标）；未做 P3 重试/熔断策略 A/B；Compare/导出只抽查 1 对真实 trace，未对全部 18 条逐一导出。
- 下一步：如需扩大证据面，可在不引入真实隐私数据的前提下扩充合成/脱敏 trace 集与多 case Compare 抽查；当前 T1/T2 验收范围内的补充验证已闭环。

### 6. 后续修正

- （暂无）
