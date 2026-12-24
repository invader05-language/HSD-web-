# 画廊最小范围修复与验收记录

日期：2026-12-24。依据用户批准的最小范围方案实施。

## 修复结果

修复了画廊响应省略 `alt` 时被前端契约拒绝的问题。既有专题无需重新上传，更新后的前端可兼容当前共享测试后端。

| 本轮文件 | 修改 |
| --- | --- |
| 后端 `src/galleries/dto/gallery-response.dto.ts` | 公开画廊媒体的 `alt` 改为可选字符串，提供时仍要求字符串类型 |
| 后端 `docs/contracts/openapi.snapshot.json` | 从构建后的 DTO 重新导出契约 |
| 前端 `packages/api-client/openapi.snapshot.json`、`packages/api-client/src/generated.ts` | 同步契约并重新生成类型及响应校验器 |
| 前端 `packages/api-client/src/client.ts` | 画廊完整列表和分页列表共用生成的响应校验，保留分页及分类参数 |
| 前端 `app/services/content/api-content.gateway.ts` | 画廊分页走客户端完整校验路径 |
| 前端 `app/pages/gallery/[slug].vue` | 分开呈现加载失败和专题不存在；修复空标题；服务端渲染结果同时保存成功数据与错误，供浏览器接管 |
| 前端 `tests/unit/gallery-public-contract.test.ts` | 覆盖省略、空字符串、普通字符串 alt，数字 alt 和其他非法字段，列表/分页/详情、HTTP 异常及空列表 |
| 前端 `tests/unit/gallery-detail-hydration.test.ts` | 覆盖实际页面的成功、契约错误、服务不可用、真实 404；检查成功和非 404 错误接管时无重复请求及渲染不一致 |

已有的首页快讯功能修改继续保留。本轮没有新增首页自动选取画廊规则，没有修改首页项目、资源、主视觉，也没有修改数据库结构、素材数据或共享服务器配置。

## 验证

- 6 个相关测试文件、76 项测试通过。
- 前端 `pnpm typecheck` 通过，后端 `pnpm build` 通过，使用项目要求的 Node 22。
- OpenAPI 导出及客户端生成成功。受本机已有 Prisma 运行时问题影响，OpenAPI 导出使用 Node 26 完成；不代表已在项目支持运行时完成后端运行验收。
- 前后端 OpenAPI 快照 SHA256 一致：`0BCE25495A1B8A034709A3DDFAF281E60C7454C9B110BE1528792A2074F6DF5C`。
- 两个仓库的 `git diff --check` 通过。

真实只读联调连接 `staging / test / f466ebc`：

| 检查 | 结果 |
| --- | --- |
| 后端就绪接口 | HTTP 200 |
| 画廊完整列表、分页列表、专题详情 | HTTP 200，均通过更新后的契约校验 |
| 当前真实专题 | “小梁大红肠”，slug `11111`，封面仍省略 alt，验证了旧响应兼容 |
| 浏览器 `/gallery` | HTTP 200，能显示专题 |
| 浏览器 `/gallery/11111` | HTTP 200，标题正确，无契约错误、错误的不存在提示或页面脚本异常 |
| 真实封面与详情图片 | 2 张均成功加载，浏览器确认图片实际解码尺寸大于 0 |
| 浏览器访问不存在的专题 | HTTP 404，保留原有不存在语义 |
| 公开首页门户配置 | `publishedAt: null`，`entries: []` |

没有使用管理员账号进行选取、保存或发布操作，也没有执行依赖数据库的后端发布流程测试。本记录不等同于后台写入流程和全站功能均验收通过。

## 首页仍需完成的配置

当前首页不显示该专题的直接原因依然是首页门户未发布画廊引用。最小范围修复保留现有运营规则：

1. 在后台首页配置中选择该专题作为画廊推荐。
2. 核对整份门户草稿后发布，因为发布会包含草稿中的其他修改。
3. 检查公开门户出现 `slot=gallery` 的专题，再验收首页画廊和 HSD 快讯。快讯仍按已有规则统一排序，最多显示 3 条。

本轮未代为发布门户配置。后端 DTO 修改尚未部署到服务器；当前测试前端已可兼容服务器现有响应。生产官网要生效，仍需由既有发布流程部署前端及相应后端版本。

本地真实联调证据保存在被 Git 忽略的 `.hsd-dev/gallery-minimal-verification.mjs` 和 `.hsd-dev/gallery-minimal-verification.json`。
