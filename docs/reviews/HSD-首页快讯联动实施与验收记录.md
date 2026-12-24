# HSD 首页快讯联动实施与验收记录

2026-12-24 全站公开接口复查发现：项目接口额外字段导致契约校验失败，中心页及项目错误页存在 SSR 水合不一致；服务器仍未部署本次后端修改。全量前端 1066 项单测通过不代表真实联调全部通过。最新结论见 [前后端 API 与联调检查报告](./HSD-前后端API与联调检查报告.md)。

## 交付状态

已按用户确认的《HSD-首页快讯联动检查与修改方案-待审查.md》实施本地前后端修改。

- 前端分支：`codex/dev-api-url-switch-web`，基线 `1cc3eff`。
- 后端分支：`codex/dev-api-url-switch-api`，基线 `8d61204`。
- 代码尚未提交、推送或部署到服务器。工作区原有的 `ReleaseUpdateNotice.vue` 启动修复已保留。
- 当前共享测试服务器仍运行 `f466ebc`。本地前端已验证可兼容现有接口，顶部出现“活动 · 合成测试活动”。服务器接口尚未提供真实发布时间，因此该条快讯隐藏日期。
- 三模块更新的完整场景使用浏览器拦截数据验证，没有向共享测试服务器发布、修改或删除业务数据。

## 已实现行为

1. 汇总首页“新闻与动态”“近期安排”“媒体画廊”实际显示的公开内容，并保留人工快讯。
2. 按 `entityType + sourceId` 去重；按真实发布时间降序排列，最多 3 条，时间相同时按类型及来源 ID 稳定排序。
3. 显示新闻、公告、活动、画廊、快讯标签，复用各模块的详情链接；长标题保留完整链接文本和标题提示。
4. 为通知增加独立的 `notificationAt`。缺少真实发布时间时排序靠后并隐藏日期，不把活动日期或门户配置发布时间当作新消息时间。
5. 首页打开后加载数据，前台每轮完成 60 秒后刷新；回到页面时刷新，最短间隔 5 秒；同一轮请求未结束时不重叠请求。
6. 页面隐藏时暂停轮询，离开首页时移除监听及定时器。接口失败保留上次成功内容，并区分首次加载、部分来源失败、刷新失败和成功空数据。
7. 手机宽度下保留全部候选消息可见，并补充键盘焦点样式及长标题截断。

新闻区原有内容选取规则保持现状：真实 API 模式下仍以公开活动生成新闻区。本次快讯汇总的是该模块实际显示的数据。没有新增自动快讯记录、数据库表、消息写入接口或自动发布逻辑。

## 前后端文件

前端核心文件：

- `app/utils/homepage-flash.ts`：消息聚合、时间规范化、去重、排序和标签。
- `app/composables/useHomepageRefresh.ts`：刷新调度、可见性、请求互斥和来源状态。
- `app/pages/index.vue`：聚合接线、数据刷新、状态及快讯展示。
- `app/stores/activities.ts`：保留真实 `publishedAt`，公开列表刷新成功后替换数据，失败时保留旧数据。
- `app/types/portal-content.ts`、`app/utils/homepage-updates.ts`、`app/utils/public-homepage-portal.ts`：区分消息时间、活动日程和配置时间。
- `app/assets/css/main.css`：快讯网格、长标题、窄屏和键盘焦点。
- `packages/api-client/openapi.snapshot.json`、`packages/api-client/src/generated.ts`：从后端 OpenAPI 导出并通过生成脚本更新。

后端核心文件（相邻仓库 `HSD_alliance_backend`）：

- `src/activities/activities.service.ts`、`src/activities/dto/activity-response.dto.ts`。
- `src/galleries/galleries.service.ts`、`src/galleries/dto/gallery-response.dto.ts`。
- `src/portal/portal.service.ts`、`src/portal/dto/portal-response.dto.ts`。
- `docs/contracts/openapi.snapshot.json`。

后端列表（分页和非分页）、详情及门户引用均使用活动或画廊实体的 `publishedAt`，覆盖旧快照中的过时时间；字段可选且可空，兼容旧客户端。仍从已发布修订读取标题和内容，草稿修改不会替换公开快照。此次不需要数据库结构迁移。

## 已完成验证

| 检查 | 结果 |
| --- | --- |
| 前端相关单元测试及既有回归 | 100 项通过，覆盖 8 个文件 |
| 后端服务测试 `homepage-publication-time-spec.ts` | 7 项通过，使用 Prisma 替身，不连接数据库 |
| 浏览器测试 `tests/managed/homepage-flash.spec.ts` | 4 项通过，使用本机 Edge |
| 前端 `pnpm typecheck` | 通过 |
| 后端 `pnpm build` | 通过 |
| 前端生产构建 | 通过，客户端、服务端及 Nitro 服务包均完成 |
| 前端构建产物检查 | 通过，169 个 JS 文件、919 个本地引用 |
| OpenAPI 导出与客户端生成 | 成功，新增 3 个可选时间字段契约 |
| 实际共享测试页面 | 快讯显示合成测试活动及正确详情链接，浏览器脚本异常 0 条 |
| 实际后端 readiness | HTTP 200，`status=ready`、`database=up` |
| `git diff --check` | 前后端均通过 |

前端新增测试包括聚合、同名实体保留、活动跨模块去重、未来活动日期隔离、发布时间缺失、刷新失败保留数据、可见性切换、请求互斥、卸载清理，以及旧接口/新接口的可选时间字段兼容。

浏览器测试覆盖三模块联动与人工快讯、更新及移除、未知日期隐藏、加载局部失败与重试、刷新失败保留内容、成功空响应撤下消息，以及手机宽度和键盘焦点。业务 API 均被拦截，不依赖共享环境写操作。

验证环境说明：前端测试和前后端构建使用 Node 22.19.0。该 Windows 目录下 Node 22.19.0 加载 Prisma 生成客户端出现 `Cannot find module '#main-entry-point'`，后端服务测试及 OpenAPI 导出临时使用本机已有 Node 26.13.0 执行；未修改项目 Node 版本要求或服务器运行时配置。

前端生产构建时，Windows 类型检查子进程不能正确解析当前项目路径中的括号。临时用 `subst` 将工作区映射到无括号的路径，使用同一份源码完成 `pnpm build`，结束后已移除临时映射，并恢复原路径启动测试环境。未为绕过此问题关闭类型检查。

## 尚需完成的验证与部署

已为后端既有 `activities.e2e-spec.ts`、`gallery.e2e-spec.ts`、`portal.e2e-spec.ts` 补充发布时间、草稿隔离和重新发布断言。尝试运行隔离数据库测试时，本机缺少 Docker，启动器报 `spawn docker ENOENT`，因此这些数据库集成测试未执行，不能视为通过。

维护者在具备项目要求的 Node 与 Docker 的环境补跑：

```powershell
pnpm install --frozen-lockfile
pnpm exec prisma generate
pnpm test test/activities.e2e-spec.ts test/gallery.e2e-spec.ts test/portal.e2e-spec.ts
pnpm build
```

随后按团队现有发布流程：

1. 将后端这次修改部署到共享测试服务；验证活动、画廊列表和详情、门户引用响应均携带对应实体的真实 `publishedAt`。
2. 本地首页刷新后，验收日期展示、发布排序和真实发布/下架流程。使用分配的测试账号及专用测试数据。
3. 测试验收通过后，分别提交前后端变更，由维护者按生产发布流程部署同一批代码；生产继续使用正式数据库配置。

只切换 `.env` 或只推送仓库，不会自动完成上述服务器部署。

## 复现本地浏览器测试

先按开发手册启动共享测试本地前端，再执行：

```powershell
$env:HSD_E2E_BROWSER_CHANNEL = 'msedge'
pnpm exec playwright test --config playwright.config.homepage-flash.ts
```

该配置只允许连接 `localhost` 或 `127.0.0.1`。默认本地页面地址为 `https://localhost:3443`；可通过 `HSD_HOMEPAGE_TEST_URL` 指定其他本机前端。

## 回退

前端回退本次变更即可恢复独立人工快讯展示。后端新增的是只读响应可选字段，可以保留，也可以随版本回退；没有自动生成的快讯记录需要清理，没有数据库表结构变更。
