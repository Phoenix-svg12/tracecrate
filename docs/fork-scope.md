# fork 改造范围（Fork Scope）

TC_UPSTREAM_BASE_SHA: 534da067199b519725ed1387db8d23d3b4dca78b

## T1：pi 事件 adapter
- 目标：直接消费 pi 原始导出的 JSONL（不另造中间格式），归一化到原生 schema，可在 Timeline 展示
- 修改范围：新增 adapter 与注册；若需改格式识别白名单/Worker 分支，须先经用户确认并回写本文件后单独 docs: 提交
- 验收标准：
  - 按原生 schema 类型表达未知（见 docs/pi-event-contract.md 映射规则），禁止填 0 或硬塞字符串 unknown
  - 输入工具记录数 == 输出工具事件数，skipped 逐条列原因
  - 必须写「字段落点映射表」（含 seq、timeoutAttempts）到 docs/pi-event-contract.md，单测断言真实输出对象在这些路径有值
  - 按 runId 分组，同案例多次重复不合并
- 契约来源：用户在 prompt 贴入后存为仓库内只读副本 docs/pi-event-contract.md

## T2：诊断规则
- 已选定规则：（实施前由用户确认并回写，只允许以下 1–3 项子集：重复调用 / 超时率 / 熔断次数）
- 验收标准：仅对上面「已选定规则」列出的项按对应口径验收；未选定项属于本期非目标，不算延期或缺陷。
  口径参考：重复调用限同一 runId 并按 seq 排序；超时率主口径为最终超时失败率（分母只算诊断 HTTP 工具）；熔断按 seq 排序且按实例分组统计状态转变次数

## 非目标 / 延期
（降级或跳过项移到这里，写明原因与日期；独立审查以本文件为准）
