# 白云 HSD 开发者部落 Web

白云 HSD 开发者部落的 Nuxt 4 前端。它提供公开门户、成员空间和管理端页面，并通过浏览器 HTTP API 与部署中的真实服务集成。

## 前端范围

- Nuxt 4、Vue 3、TypeScript、Pinia 和 Tailwind CSS 前端应用。
- 公开门户、项目、活动、画廊、成员名录、成员空间和管理端 UI。
- 浏览器端 API 网关、OpenAPI 快照及其生成的 TypeScript 类型。
- Vitest 单元测试和 Playwright 浏览器测试。

本仓库不包含服务端源代码、数据库、对象数据、运维脚本或运行手册。

## 运行环境

要求 Node.js `>=22.19.0 <23` 与 pnpm `10.33.0`。

```bash
pnpm install
pnpm run dev
```

生产构建与预览：

```bash
pnpm run build
pnpm run preview
```

发布构建需要兼容已打开的旧页面时，必须在构建前将 `HSD_PREVIOUS_RELEASE_PUBLIC` 设置为已核验的上一发布版本 `.output/public` 的绝对路径（真实目录）：

```bash
HSD_PREVIOUS_RELEASE_PUBLIC=/absolute/path/to/verified-release/frontend/.output/public pnpm run build
```

Nuxt 会在 Nitro 生成静态资源清单前保留旧版本的哈希资源，包括 `1009fa88.js` 和 `assessment.5e8f789a.css` 这类裸哈希或带名称前缀的文件；HTML、`latest.json` 和构建元数据均被排除，同名哈希文件内容冲突会中止构建。构建结束后单独复制文件不能代替这一步，因为文件可能存在于磁盘却未注册到服务端清单，HTTP 请求仍返回 404。普通开发和无旧版本的 CI 构建可省略此变量。

发布切换前，确认旧版本清单中的不可变哈希资源路径均已注册到候选服务端清单，并通过候选 HTTP 服务逐项请求旧 JS 和 CSS：状态必须为 200、`Content-Type` 必须分别为 JavaScript 和 `text/css`、响应内容的 SHA-256 必须与已核验的源文件一致。切换后再次执行相同检查。

## 真实 API 接入

将 `.env.example` 复制为 `.env`，保留一行 `HSD_API_URL=https://localhost:3443`。把个人 SSH 公钥交给维护者，配置维护者提供的 `hsd-test` 别名和已核验的服务器主机指纹。执行 `pnpm dev` 后打开 `https://localhost:3443`，用分配的测试账号登录。启动器会自动连接共享测试 API 和上传服务。

Windows 首次启动会引导生成并信任本机 HTTPS 证书。macOS 或 Linux 可使用已受信的本机开发证书，分别放在 `.hsd-dev/localhost.pem` 和 `.hsd-dev/localhost-key.pem`，证书须覆盖 localhost 和 127.0.0.1。

生产只读入口开通并授权后，配置独立的 `hsd-prod-readonly` SSH 别名，并将个人客户端证书、私钥和服务器 CA 公共证书分别放到 `.hsd-dev/production/client.pem`、`.hsd-dev/production/client-key.pem` 和 `.hsd-dev/production/server-ca.pem`。然后只将 `HSD_API_URL` 改为 `https://127.0.0.1:3543`，重启 `pnpm dev`。生产阶段仅提供审核过的读取与会话接口。生产入口开通状态由维护者确认。

独立本地后端和原受限 SSH 接入仍可使用原生 Nuxt 启动命令。将 API 根地址设置为 `NUXT_PUBLIC_API_BASE`。

```powershell
$env:NUXT_PUBLIC_API_BASE = "http://127.0.0.1:3001"
pnpm dev:nuxt
```

OpenAPI 类型由 `packages/api-client/openapi.snapshot.json` 生成：

```bash
pnpm --filter @hsd/api-client generate
```

## 测试

```bash
pnpm run test:unit
pnpm run typecheck
pnpm run build
pnpm run test:e2e
```

`pnpm run test:e2e` is the default CI Mock suite (95 supported regression tests); it does not load real-stack files or require credentials. A small set of legacy fixture scenarios that assert pre-API-migration labels/counts is available through `pnpm run test:e2e:extended` while those fixtures are being refreshed. Run the real-stack suite separately when its API, browser origin, and test identities are available.

真实环境冒烟测试不会使用 Mock 身份。启动前端候选版本于允许的浏览器来源后，提供真实测试身份（不要将值写入仓库）：

```powershell
$env:HSD_REAL_E2E_BASE_URL = "http://127.0.0.1:3000"
$env:NUXT_PUBLIC_API_BASE = "http://127.0.0.1:3001"
$env:HSD_E2E_OWNER_ACCOUNT = "<owner-account>"
$env:HSD_E2E_OWNER_PASSWORD = "<owner-password>"
$env:HSD_E2E_ADMIN_ACCOUNT = "<admin-account>"
$env:HSD_E2E_ADMIN_PASSWORD = "<admin-password>"
pnpm run test:e2e:real
```

`pnpm run test:e2e:real` explicitly runs `real-stack-smoke.spec.ts` and `baize-project-real-data.spec.ts`. It validates real authentication, permission boundaries, portal, project/activity/gallery/member data, media reads, client hydration, and browser navigation.
