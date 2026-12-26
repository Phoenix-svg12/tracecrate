# pi 事件契约与归一化映射

本文件是主项目「基于 pi 的线上故障根因排查 Agent（Incident Triage）」导出事件的只读契约副本，
也是 T1 adapter（`src/adapters/pi.adapter.ts`）与 T2 诊断规则的唯一字段依据。
契约版本说明：当前为 v1（2026-12-24）；若后续 pi 侧字段调整，以本文件回写同步为准。

## 1. 输入契约

pi 导出的 JSONL 每行一个**工具终态事件** JSON；**一个文件只含一个 `runId`**（pi 按 `run-<runId>.jsonl` 导出）。
记录不包含 `schemaVersion` 字段（原生 TraceCrate 报告才带 `schemaVersion: 1`，adapter 据此互斥）。
字段表以真实 15 个字段为准（**没有 `eventId`**；此前契约片段多写了该字段，2026-12-24 按 pi 侧真实契约移除）。

| 字段 | 类型 | 约束 / 说明 |
| --- | --- | --- |
| `seq` | `number` | 单 `runId` 内严格递增整数，从 1 开始（完成顺序） |
| `runId` | `string` | **trace 主键**；同案例重复多次是不同的 `runId`，不得合并 |
| `caseId` | `string` | 案例属性标签（如 `"case-01"`），不是主键 |
| `sessionId` | `string` | 会话标识 |
| `toolCallId` | `string` | 工具调用 ID |
| `toolName` | `string` | 工具名（如 `read` / `grep` / `bash` / `log_parse` / `log_anomaly`） |
| `argsHash` | `string` | 规范化参数稳定哈希；同参比较依据 |
| `argsSummary` | `string` | 脱敏参数摘要 |
| `startTs` | `number` | Unix epoch 毫秒 |
| `durationMs` | `number \| null` | 调用耗时；`null` 表示未知 |
| `status` | `"ok" \| "error" \| "blocked" \| "timeout" \| "circuit_open"` | 终态；没有 `uncertain` |
| `errorKind` | `"conn_refused" \| "timeout" \| "invalid_json" \| "contract" \| "auth" \| "param" \| "none"` | 错误类别 |
| `circuitState` | `"closed" \| "half_open" \| "open"` | 熔断器状态 |
| `timeoutAttempts` | `number` | 必填；无超时为 `0`（不是未知占位） |
| `evidenceRefs` | `unknown[]` | 证据引用数组 |

## 2. 字段落点映射表（pi → 原生 `schemaVersion: 1`）

原生 `TraceEvent` 在 v1 上新增可选 `meta` 对象（Zod strict object，子字段全部 optional）；
原生 `Trace` 新增可选 `runId`。现有字段名、类型与语义不变。

| pi 字段 | 原生 JSON 确切路径 | 说明 |
| --- | --- | --- |
| `runId` | `trace.runId`、`trace.id`、`events[].meta.runId` | `trace.id = runId`；`runId` 是 trace 主键 |
| `runId` + `seq` | `events[].id` | 原生事件 ID 为 `${runId}:${seq}`（同一 runId 内 seq 严格递增保证唯一；输入无 `eventId` 字段） |
| `caseId` | `trace.name` 的 `caseId` 部分、`events[].meta.caseId` | `trace.name = "${caseId} / ${runId}"`；只是属性标签 |
| `toolName` | `events[].name` | 工具名 |
| `argsHash` | `events[].meta.argsHash` | T2 重复调用按 `${name}::${argsHash}` 判同参 |
| `argsSummary` | `events[].input` | 参数摘要；system 事件同时写入 `content` 原因 |
| `startTs` | `events[].timestamp` | epoch 毫秒数值原样保留 |
| `durationMs` | `events[].durationMs` | 为 `null` 时**省略该键**，不填 `0`；记录到 `0` 时保留 `0` |
| `status` | `events[].status`、`events[].kind`、`events[].content` | 见下方状态映射表 |
| `errorKind` | `events[].meta.errorKind` | 原始枚举字符串；T2 诊断工具累计超时次数阈值规则读取 `meta.errorKind === 'timeout'` |
| `circuitState` | `events[].meta.circuitState` | 原始枚举字符串 |
| `timeoutAttempts` | `events[].meta.timeoutAttempts` | 原始数值；无超时为 `0` |
| `seq` | `events[].meta.seq` | 原始整数值；T2 按 `meta.seq` 升序排序 |
| `sessionId` | 不落盘（仅校验） | 原生 schema 无对应字段；未获准加入 `meta`，不用于串联 |
| `toolCallId` | 不落盘（仅校验） | 原生事件 ID 由 `${runId}:${seq}` 承担；未获准加入 `meta` |
| `evidenceRefs` | 不落盘（仅校验为数组） | 按用户决定不进 `meta`，不占校验复杂度 |

其它固定路径：`trace.schemaVersion = 1`、`trace.source = "pi"`、`trace.warnings` 含 skipped 原因。

## 3. status / kind / content 映射

| pi `status` | 原生 `events[].kind` | 原生 `events[].status` | `content` |
| --- | --- | --- | --- |
| `"ok"` | `"tool"` | `"ok"` | `""`（摘要放在 `input`；若 `errorKind !== "none"` 则写 `<toolName> failed: errorKind=..., circuitState=..., timeoutAttempts=...`） |
| `"error"` | `"tool"` | `"error"` | `<toolName> failed: errorKind=<errorKind>, circuitState=<circuitState>, timeoutAttempts=<n>` |
| `"timeout"` | `"tool"` | `"error"` | `timeout: <toolName> (errorKind=<errorKind>, circuitState=<circuitState>, timeoutAttempts=<n>)` |
| `"blocked"` | `"system"` | `"unknown"` | `P1 blocked: <toolName>[ - <argsSummary>] (circuitState=<circuitState>)` |
| `"circuit_open"` | `"system"` | `"unknown"` | `Local circuit open: <toolName>[ - <argsSummary>] (circuitState=<circuitState>)` |

`blocked` / `circuit_open` 记录**未真正发出 HTTP 调用**，映射为 `kind: "system"` 以排除在工具统计之外。

## 4. 检测、跳过与错误处理

- `detect` 必须窄且互斥：记录数组非空、不含 `schemaVersion`，且**每条记录**都满足
  `typeof runId === 'string'`、`typeof seq === 'number'`、`typeof toolCallId === 'string'`、`typeof toolName === 'string'`。
- 含 2 个及以上不同 `runId` 的文件直接抛错（`pi import contains records from multiple runIds. Export one run per file.`），不合并。
- `detect` 命中后，字段缺失、类型/枚举不合法或重复 `${runId}:${seq}` 事件 ID 的记录逐条 skipped，并写入
  `trace.warnings`：`Record <1-based index> skipped: <reason>.`（不输出原始内容）。
  非对象 JSONL 行由公共 `decode()` 以 `Skipped non-object JSONL line N.` 记录。
- 同一 `toolCallId` 出现在两条不同 `seq` 记录中时，第二条记录逐条 skipped 并写
  `Record <1-based index> skipped: duplicate toolCallId for tool call.`（一次调用只允许一条终态记录）。
- 单条 trace 混入多个不同 `caseId` 时，仍接受记录并以首个通过校验的 `caseId` 命名 `trace.name`，
  但会调用 `builder.warn("Mixed caseId values in single run trace: expected one caseId per run.")` 提示；
  `TraceBuilder.warn` 对完全相同文案去重，因此同一条 trace 至多记录一条该告警（不会静默忽略）。
- 若过滤后没有任何事件，`parseTrace` 抛错 `No supported events found...`。
- 计数不变量：每条通过校验的输入记录恰好产出 1 条原生事件（`tool` 或 `system`）；
  `status` 为 `ok` / `error` / `timeout` 的记录数 == `kind: "tool"` 事件数，
  `blocked` / `circuit_open` 记录数 == `kind: "system"` 事件数。未保留的记录数 == skipped 逐条警告数。

## 5. 合成样例

`examples/pi.jsonl` 是**合成数据**（单 runId `run-demo-001`、`case-01`），用于 adapter 与诊断规则单测；
不是真实故障 trace，也不代表任何性能或基准结论。样例包含 4 次同参 `log_parse`、2 次诊断工具超时、
1 次 P1 block 与 1 次本地熔断拒绝，便于覆盖 T1 映射与 T2 规则口径。

`examples/pi-real-smoke.jsonl` 也是**早期手工合成**的 smoke 样例（不是真实模型跑出），按 P3b 真实 trace 的
15 字段形状构造（无 `eventId`）：5 条记录（4 条 `status=ok` 的 tool + 1 条 `bash` `blocked` system 事件，
第 5 条 `durationMs: null`），用于永久回归字段形状；它不包含、不复制 P3b 真实 trace 的内容。

`examples/pi-repeat-probe.jsonl`（5 条 `log_search` 同参 `status=ok`）与
`examples/pi-timeout-probe.jsonl`（3 条 `log_parse` 同参 `status=timeout, errorKind=timeout`）是
**合成案例输入上由真实模型运行产生的 pi 终态 trace 小样（非 benchmark）**，15 字段契约，无 API Key/caseToken；
随仓库提交后由 `npm test` 经 pi adapter 直接解析并断言 T2 两条规则的检出与上游重复卡片去重。
