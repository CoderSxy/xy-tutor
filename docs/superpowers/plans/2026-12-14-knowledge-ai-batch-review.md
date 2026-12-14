# 知识点 AI 批量审核实现计划

> 逐项实施。每项先写失败测试，确认失败原因，实现后运行回归并独立提交。

**目标**

管理员能对新上传和历史知识点批量执行 AI 审核，检查修复差异并集中确认发布。审核任务可以暂停、继续和终止。

**架构**

在现有知识库与后台队列上增加审核批次、条目任务和不可变审核事件。AI 结论绑定被审核的内容版本。自动修复创建独立修复稿，经重审后仍由管理员决定是否发布。

**技术栈**

React、Fastify、Zod、PostgreSQL／Drizzle、现有模型网关和 JobRunner、Vitest、Playwright。

**需求基线**

本文件「业务规则」为本次已确认方案的实现基线。知识库发布边界沿用 [知识点设计规格](../specs/2026-11-10-knowledge-points-design.md)。

## 业务规则

- **人工决定发布。** 保留现有人工状态「待确认、已发布、已丢弃、已撤回」。AI 状态独立显示。管理员可以发布 AI 未通过或未审的条目，人工决定和当时的 AI 结论都进审计。学生与检索只读取人工发布的有效版本。
- **AI 状态跟随内容。** 条目显示未审、排队中、审核中、通过、未通过、需人工核对、修复待重审、结果已过期或执行失败。审核记录关联条目和具体内容版本。模型超时或响应无效属于执行失败，经有限重试后可重新发起。
- **自动修复一次。** 批审中初审未通过且所有问题均可安全修复时，生成独立修复稿并自动重审一次。缺少题干条件、选项、图形或可靠来源时转人工。单条「AI 重审」只更新当前版本的审核结论。管理员可查看修复差异，采纳后通过现有人工发布流程生效。
- **输入与审核标准。** 使用系统默认模型，记录实际模型 ID 和审核规则版本。审核标题与正文一致性、资料依据、公式、配图依赖、截断和乱码。条目含题时检查题干、选项及可核验答案。普通知识点检查定义、适用条件和示例。原资料作为待核对数据，缺少可读原文或配图时明确标记证据不足。
- **批次管理。** 上传时可勾选「解析完成后自动 AI 批审」，默认关闭。解析后可以审核整批或所选。历史列表允许跨页选中已审和未审条目，手动跨批次选择一次最多 100 条，整批审核覆盖数据库中的全部待审条目。提交后固定条目及版本。批次记录可查看逐条过程和处理进度。
- **资源与恢复。** 初期同一部署只跑 1 个知识点批审切片，每个切片最多 4 条，并按输入大小继续切小。每次模型调用设 60 秒超时，队列最多尝试 3 次。每个切片结束后释放 worker，避免长期占用判分和错题同步队列。
- **暂停与终止。** 暂停请求让当前切片收尾，后续切片进入等待。继续从剩余步骤恢复。终止后保留已提交记录，停止派发，丢弃在途返回。进程重启、任务重试和重复点击都不得重复生成日志或修复稿。

## 文件与接口

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 契约 | 新增 `packages/contracts/src/knowledge-review.ts`，扩展 `packages/contracts/src/knowledge-base.ts` | 批次状态、逐条结论、日志、筛选和分页 |
| 数据 | 新增 `packages/db/migrations/0038_knowledge_ai_review.sql`，登记迁移 journal，新增 `packages/db/src/schema/knowledge-review.ts` | 批次、审核目标、事件和待采纳修复稿 |
| 审核服务 | 新增 `apps/server/src/modules/knowledge-base/ai-review.ts` | 创建批次、查询历史、审核版本检查、修复稿采纳 |
| 执行与接入 | 新增 `apps/server/src/jobs/knowledge-review-job.ts`，修改 `apps/server/src/jobs/knowledge-parse-job.ts`、`apps/server/src/app.ts` | 分片执行、解析后入队、启动注册 |
| API | 扩展 `apps/server/src/modules/knowledge-base/routes.ts` 和 `service.ts` | 管理员授权、列表筛选、人工发布审计 |
| Web | 更新 `apps/web/src/routes/admin/Knowledge.tsx`、`KnowledgeReview.tsx`、`apps/web/src/features/knowledge-base/api.ts` 和 `apps/web/src/App.tsx`，新增 `apps/web/src/routes/admin/KnowledgeReviewRuns.tsx` | 批审入口、历史跨页多选、审核记录和任务控制 |

## Task 1 · 内容版本与人工优先

- [ ] 在 `tests/integration/knowledge-ai-review.test.ts` 编写失败测试。断言旧条目初始为未审，审核中编辑草稿后旧结果被标为过期，AI 未通过条目经人工确认仍能正常发布，且学生只读取新发布版本。
- [ ] 运行 `pnpm test:integration tests/integration/knowledge-ai-review.test.ts`，确认因缺少审核契约或持久化实现失败。
- [ ] 追加迁移和 DTO。建立审核批次、审核目标、审核事件和修复稿。已发布条目以 `current_version_id` 加内容摘要识别，历史空指针和待审核条目用内容摘要识别。摘要覆盖标题、总结、正文及审核引用的来源版本。审核目标保存提交时快照。AI 投影只展示仍匹配当前内容的结果，同一版本多次审核取最新有效完成事件。
- [ ] 扩展原发布事务，把当前内容版本、操作人、对应 AI 审核事件和可选人工备注写进审计。保持原角色权限、发布版本指针与索引流程。明确丢弃或撤回后的审核结果只进入历史。
- [ ] 运行本项集成测试与 `pnpm test:integration tests/integration/knowledge-base-review.test.ts tests/integration/knowledge-search.test.ts`，通过后提交 `feat: persist versioned knowledge review decisions`。

## Task 2 · AI 审核、定向修复和单条重审

- [ ] 在 `tests/unit/knowledge-ai-review.test.ts` 固定模型输出场景，在集成测试覆盖完整序列。断言可修题生成一份修复稿和一次重审事件，缺图或缺条件转人工，执行失败能与内容不通过区分。并发编辑后返回的修复稿不可采纳。
- [ ] 先运行单元与集成用例确认失败，再实现模型适配。给模型输入条目 ID、目标快照和可核对来源，使用 Zod 校验模型输出中条目 ID 与每条结论的一一对应。公式、乱码和文本边界先跑本地规则。超时、缺条目和格式错误按执行失败处理。
- [ ] 建立规则白名单。自动修复可调整确定的格式、清理明显噪声或依据原文恢复内容。答案或题意可能受影响时要求人工核对。修复事件保存前后快照、问题清单、模型和规则版本。重审通过只更新修复稿结论。
- [ ] 加入 `POST /api/admin/knowledge/items/:id/ai-review`，以单条批次入队且关闭自动修复。加入 `GET /api/admin/knowledge/items/:id/ai-reviews` 和 `POST /api/admin/knowledge/ai-repairs/:id/adopt`。采纳时校验来源版本，已发布条目创建现有类型的待审核修订稿，待审核原稿在采纳后才更新。
- [ ] 运行新增单元与集成测试，确认再次点击或重试只留下预期事件，通过后提交 `feat: review and repair knowledge drafts with AI`。

## Task 3 · 批次控制和解析后触发

- [ ] 新增 `tests/integration/knowledge-ai-review-jobs.test.ts`。断言暂停只允许当前切片收尾，终止后在途返回无法写入结果，任务重启后从未完成步骤接续。同一解析运行重试仅产生一个自动批次。
- [ ] 先运行本项集成用例确认失败。实现 `POST /api/admin/knowledge/ai-reviews`，输入接受 `{ batchId }` 或 `{ itemIds }`。一次事务创建批次和目标，写入提交幂等键。整批从数据库查当前待审核条目，避免漏掉列表分页后的项目。历史重审按显式选中的条目提交，各自应用最多 100 条的输入校验。
- [ ] 增加 `GET /api/admin/knowledge/ai-reviews`、`GET /api/admin/knowledge/ai-reviews/:id` 和 `POST /api/admin/knowledge/ai-reviews/:id/actions`。动作限 `pause`、`resume`、`cancel`。批次返回排队、运行、暂停中、已暂停、已完成、已终止或失败，以及通过、未通过、需人工、过期、执行失败的数量。
- [ ] 注册 `knowledge.ai-review` 切片任务。写结果前检查任务租约、批次代次和目标版本。任务事件按目标、代次、阶段去重。暂停时保留当前切片提交资格，终止时立即撤销资格。保存每个目标的下一步后再入队，继续和崩溃恢复均以数据库进度为准。租约耗尽时投影执行失败，防止页面一直显示运行中。
- [ ] 扩展上传契约 `autoAiReview?: boolean`。把该选择存到本次解析运行，解析成功后与解析结果一起创建审核任务，用解析运行 ID 去重。自动批审跳过空批次。为人工发起和自动触发复用同一批次执行路径。
- [ ] 运行本项集成测试和 `pnpm test:integration tests/integration/jobs.test.ts tests/integration/knowledge-parse-job.test.ts`，通过后提交 `feat: make knowledge review batches resumable`。

## Task 4 · 管理端入口和发布体验

- [ ] 新增 `tests/e2e/admin-knowledge-ai-review.spec.ts`。覆盖上传后自动批审、历史列表跨页选择、单条重审、点开错误详情、查看修复差异、暂停继续、终止以及人工发布 AI 未通过项。
- [ ] 运行 `pnpm test:e2e tests/e2e/admin-knowledge-ai-review.spec.ts`，确认对应按钮或结果尚未实现。
- [ ] 上传表单加入自动批审选项。批次审核页提供「AI 批量审核」「审核所选」「选择 AI 通过项」。历史列表扩展人工状态、AI 状态、批次筛选和分页接口。用稳定 ID 维护跨页勾选，提交前展示已选数量。结果已过期及执行失败的条目不进入「选择 AI 通过项」。
- [ ] 新增 `/admin/knowledge/review-runs`，与审核页互相链接。详情按活动状态轮询，已结束批次停止轮询。双状态徽章支持悬停、键盘聚焦和触屏点击。审核明细展示判定依据、修复前后对比和后续人工决定。
- [ ] 运行本项与既有 `pnpm test:e2e tests/e2e/admin-knowledge.spec.ts`。通过后提交 `feat: add admin knowledge review controls`。

## Task 5 · 验收与发布准备

- [ ] 使用不含学生数据的合成资料验证完整场景。包含正常知识点、多道题混合导入、公式乱码、缺图、重复发起、重审前内容改写和默认模型失败。核对日志与页面计数一致，学生检索始终维持人工发布边界。
- [ ] 运行 `pnpm typecheck && pnpm lint && pnpm test:unit && pnpm build`，再执行本计划列出的集成与端到端用例。记录耗时、失败数和恢复结果。
- [ ] 在接近 ECS 的资源限制下串行处理样本批次，同时提交正常判分与错题同步，验证任务切片能让出 worker。部署前核对实际迁移序号和备份，需上线时按 [ECS 发布手册](../../runbooks/ecs-native-minimal.md) 执行并验证回滚。

## 回归审查重点

| 风险 | 验收归属 |
| --- | --- |
| 审核进行中管理员修改、发布或撤回，旧结果不能覆盖新内容 | Task 1、2 |
| 缺少原图或模型返回不完整，正确区分需人工与执行失败 | Task 2 |
| 暂停、终止和 worker 重启交错，计数及日志保持一致 | Task 3 |
| 多页选择中途换筛选，批审目标与页面确认数量一致 | Task 4 |
| 批审占用模型或后台 worker，判分与错题同步仍能继续 | Task 5 |
