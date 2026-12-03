# 诺瓦 Nova · 学生日程助理

> 当前实现：`nova@1.1.0` · 文档核对日期：2026-11-30

诺瓦把"我想考过 XX"变成每天做得完的任务：用自然语言说明目标、截止日与可投入时间，确定性引擎评估可行性并排出 30 分钟粒度的日程；执行时计时记录，落后时预览重排，周末生成周报复盘。

**本地优先**：无账号、无云同步，业务数据只存在你自己的设备上。排程与重排全部由确定性引擎完成——相同输入必得相同输出，每一步可解释、可复现。可选接入 LLM，负责澄清需求、建议拆解与白名单语义路由，日程块始终由引擎生成。界面为浅色黏土质感设计，当前五页均为 DOM-first；WebGL/CSS3D 模块保留，但舞台默认隐藏，吉祥物诺瓦形象正常显示。

## 功能总览

| 页面 | 能做什么 |
|---|---|
| 对话 | 自然语言新建目标、查询与下达指令；未命中关键词的说法经 LLM 语义路由到白名单指令；未配置 LLM 时自动降级为四步表单；摘要卡提供「现在 / 下一个」锚点，一键开始不离开本页；问候语正向展示连续记录天数，首次打开会标注示例计划 |
| 今日 | 计时执行（超过预估会轻提示，可继续或收尾；刷新后自动恢复计时）、记录完成度、补录与暂缓；时间带「现在」指针随当前时间更新；落后时说"帮我重排" |
| 计划 | 查看整周安排，拖动改期、锁定关键任务 |
| 数据 | 周报与归因分析，看清时间花在哪里 |
| 我的 | 画像与来源总览（目标 / 时段 / 时区逐项可溯源、可编辑）、执行校准（近 30 天估时偏差、完成度、偏差归因、重排撤销与中断风险，只读建议）、记忆候选与管理（证据查看、采纳/拒绝/纠正/删除/过期）、每周可用时段、通知策略（打开应用时轻提醒，不后台推送，可逐项关闭）、CSV 导出、JSON 备份/恢复、显示与动效偏好 |

可行性以利用率 R 评估：≥1.2 充裕、≥0.9 合理、≥0.7 偏紧，低于 0.7 需先校准目标或时间。重排按"顺延→压缩→替代→放弃"四级预览，确认后生效且可撤销；锁定项不参与重排，放弃需再次确认。

## 快速开始

**方式一：零依赖体验**

双击 `index.html` 即可在浏览器中使用，排程、记录、撤销、备份全部离线可用。

**方式二：完整服务**（推荐，需 Node.js 22+）

```bash
npm start    # 零第三方依赖，无需 npm install
# 访问 http://127.0.0.1:8787/
```

**可选：接入 LLM**

通过环境变量注入 OpenAI 兼容服务商的三要素 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，并在「我的 → 数据与隐私」主动开启云模型处理后，即可启用对话式澄清、拆解建议与语义路由（关键词未命中时把自然语言映射到受限白名单指令，指令外一律回落，LLM 不产生任何未经确认的写入）。云模型默认关闭；未开启、缺任一项或调用失败时自动降级为表单与关键词流程，其余功能不受影响。项目不自动读取 `.env` 文件，变量模板见 [.env.example](.env.example)。

## 数据与隐私

- **数据在本机**：业务主数据存于浏览器本地；服务端仅提供健康检查、鉴权与计算能力，默认只监听 `127.0.0.1`。支持 IndexedDB 时以其原子 CAS 镜像协调多标签页写入，再镜像到 `localStorage`；数据无云端副本，清理浏览器数据或换设备前，请先在「我的」导出 JSON 备份。
- **云模型同意**：`zx.privacy.cloudLlm` 默认关闭。开启后只发送澄清文本、需求画像、最近 6 轮路由上下文、聚合执行近况与已采纳记忆；不发送业务主数据、执行正文、token 或旧队列。关闭后后续 LLM 请求在联网前拒绝。
- **记忆边界**：候选只从近 30 天非补录执行记录本地生成，必须主动采纳才会进入后续建议；拒绝、删除或过期后停用。完整 JSON 备份包含记忆，旧备份缺少 `memory` 时按空列表兼容。
- **脱敏追踪**：`zx.agentTrace` 在本机保留最近 100 条流程元数据，包括请求 ID、工具、阶段、状态、计划/规则/引擎版本、草案 ID 与耗时；不记录提示词、用户正文、任务标题或 token。
- **密钥安全**：LLM API Key 只在服务端进程内使用，不下发前端、不入库；`.env` 已被 `.gitignore` 忽略。不要把密钥写进代码或提交到仓库。
- **生产环境**：`NODE_ENV=production` 时必须配置 ≥32 字节随机串 `NOVA_AUTH_SECRET`，否则服务拒绝启动。
- **不要直接公网暴露**：本项目按本机自用设计。如需局域网/公网访问，请参考 [deploy/nginx.conf.example](deploy/nginx.conf.example) 通过反向代理收紧边界，并按需配置 `NOVA_ALLOWED_ORIGINS`、`NOVA_TRUST_PROXY` 等环境变量。

## 开发

### 常用命令

| 命令 | 用途 |
|---|---|
| `npm start` | 先重建引擎产物，再启动服务；默认访问 `http://127.0.0.1:8787/` |
| `npm run dev` | 监听服务源码变化；不会预构建引擎，改过 `shared/engine/` 时先执行 `npm run build:engine` |
| `npm test` | 先重建引擎，再运行引擎、HTTP、前端 VM 与资产门禁测试 |
| `npm run check:engine` | 只读校验 `assets/js/rhythm.build.js` 与源码同步 |
| `npm run build:engine` | 单独重建浏览器引擎产物 |
| `npm run audit` | 检查 CSS 括号、token、硬编码色、选择器与死类候选 |
| `npm run audit:calibration -- --file <备份.json>` | 只读分析本地导出的执行校准建议；默认不输出任务标题、会话 ID 或计划版本原值 |
| `npm run bench:replan` | 运行 8–500 任务的确定性重排基准 |
| `npm run bench:placement` | 运行 100/500 任务的落点模型查询基准 |

其他生成与维护入口：

- 形象素材：`node scripts/build-mascot-v4.js`；Three.js vendor：先 `npm pack three@0.152.2` 并解包，再执行 `node scripts/build-vendor-three.mjs <解包目录>`。两者都不在 `npm scripts` 中，产物禁止手改。
- 旧数据迁移：`node scripts/overlay-migration.js --help`；服务端历史数据盘点、备份与显式回收：`node scripts/server-data-admin.js --help`。涉及真实存储的删除、回收或恢复须单独授权，详见 [docs/HANDOFF.md](docs/HANDOFF.md)。

### 文档导航

| 文档 | 何时阅读 |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 当前架构、数据边界、引擎、API、配置与命令 |
| [docs/HANDOFF.md](docs/HANDOFF.md) | 前后端接口、共享引擎、持久化、迁移与部署契约 |
| [docs/FRONTEND-CONTRACT.md](docs/FRONTEND-CONTRACT.md) | 前端模块、存储键、交互与验收协议 |
| [docs/DESIGN.md](docs/DESIGN.md) · [design-gallery.html](docs/design-gallery.html) | 设计 token、组件状态与活组件库 |
| [docs/IP-DESIGN.md](docs/IP-DESIGN.md) | 诺瓦 v4 形象、配色与接入规范 |
| [docs/PRD-NOVA-AGENT-EVOLUTION.md](docs/PRD-NOVA-AGENT-EVOLUTION.md) | Agent 化演进、已实施能力与待决策项 |
| [.agents/skills/summer-checkin-ui-skill/SKILL.md](.agents/skills/summer-checkin-ui-skill/SKILL.md) | UI 审计与样式改动工作流；外部设计参考不覆盖 Nova 契约 |

[MIT 许可证](LICENSE)
