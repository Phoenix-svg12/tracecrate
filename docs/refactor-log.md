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

- 暂无。
