# ECS 个人记忆与知识库发布

应用继续使用现有 Fastify、PostgreSQL 和 OSS。个人记忆按账号开启，语义检索独立控制。发布前使用 [ECS 原生部署手册](ecs-native-minimal.md) 的 Linux 发布包流程。

## 发布顺序

1. 确认线上 PostgreSQL 大版本、数据卷、镜像架构和容器限额。用当前实例的 `pg_dump -Fc` 生成私有备份，计算校验值，并在独立的同大版本 PostgreSQL 中用 `pg_restore --exit-on-error --single-transaction` 恢复。核对业务表行数和迁移记录。
2. 安装与当前 PostgreSQL 大版本和基础发行版匹配的 pgvector。先在恢复实例执行 `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`，验证 `public.<=>` 可运行，再在短维护窗口内切换生产容器。保留原镜像、容器配置和数据卷挂载。应用 SQL 迁移可在使用标准 PostgreSQL 的环境运行，向量查询在扩展可用后开启。
3. 上传并校验发布包，停止旧应用、迁移、切换软链接并启动。核对应用 readiness、登录页、DB 连接和迁移记录。发布包构建可通过 `PNPM_REGISTRY` 选择可达的 npm registry，依赖仍按锁文件校验。
4. 在运行时环境设置 `PERSONAL_MEMORY_ENABLED=true`。教师可使用富文本编辑和发布。学生从「个人设置」自愿开启记忆，新生成的学习摘要进入记忆任务。上线初期先用授权测试账号验证关闭、删除和作答证据失效。
5. 使用专用运行时密钥设置 `KNOWLEDGE_EMBEDDING_API_KEY`。先用合成数学主题验证 1024 维响应，再设置 `KNOWLEDGE_SEMANTIC_ENABLED=true` 并重启应用。可通过 `KNOWLEDGE_EMBEDDING_URL`、`KNOWLEDGE_EMBEDDING_MODEL` 和 `KNOWLEDGE_EMBEDDING_DIMENSIONS` 显式固定已验证的配置。
6. 小批回填当前已发布知识点。首批建议 20 条，观察业务队列后再继续。重新执行可补齐已失败或暂停期间跳过的任务。

```sh
runuser -u xy-tutor -- /usr/local/bin/node --env-file=/opt/xy-tutor/.env \
  /opt/xy-tutor/current/backend/dist/server/apps/server/src/ops/backfill-knowledge.js 20
```

## 验收与回滚

- 建立发布前后的应用 RSS、PG 内存、系统可用内存和 Swap 基线。用合成知识库测精确检索 P95，并验证中文短术语、同义表达、撤回、供应商超时和无语义结果。云端搜索超时预算为 550 ms，关键词查询直接兜底。
- 从 `jobs` 观察 `learning.personal-memory`、`knowledge.embedding`、`learning.assess` 和 `learning.mistake-sync` 的状态与等待时间。在补建期间检查判题和错题同步。初始向量上限为每个模型配置 5,000 个切片。
- 出现资源压力或供应商故障时，置 `KNOWLEDGE_SEMANTIC_ENABLED=false` 后重启。关闭 `PERSONAL_MEMORY_ENABLED` 可暂停个人记忆生成及注入。两项开关互相独立。
- 应用回滚可将 `/opt/xy-tutor/current` 原子切回上一发布目录，再启动并验证 readiness。保留已迁移数据。涉及 PostgreSQL 容器回滚时先关闭应用语义分支，使用演练过的原配置恢复。回滚到备份会回退备份后的数据写入，需要按实际差异评估。

## 2026-11-29 发布记录

- 应用版本为 `20261128T160013Z`，上一版本为 `20261128T085228Z`。生产 readiness 返回 HTTP 200，三条迁移已应用。
- PostgreSQL 继续使用 16.15、原数据卷和 320 MiB 容器限额。pgvector 扩展为 0.8.2。在隔离容器恢复发布前备份，核对知识点、学生、学习任务和迁移记录数量。备份保存在服务器的 `/opt/xy-tutor/backups/knowledge-memory-20261128T155757Z`。
- 隔离容器对 4,995 个 1024 维合成向量执行 20 次精确检索，P95 为 87.64 ms。该数据是数据库侧的短时基线。云端时延与并发判题下的延迟留待语义检索灰度验证。
- 发布时数据库约占 40 MiB，应用 cgroup 约占 72 MiB，主机可用内存 614 MiB，Swap 使用为零。个人记忆功能入口已开放，每个学生自行启用。首版用已核验事实和明确的讲解偏好整理记忆，L2 场景及 L3 画像在读取时根据有效证据生成。
