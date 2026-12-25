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
