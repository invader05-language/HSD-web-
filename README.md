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

维护者确认远端入口已开通并为你签发访问证书后，将 `.env.example` 复制为 `.env`。将个人证书和私钥放在 `.hsd-dev/staging/client.pem` 与 `.hsd-dev/staging/client-key.pem`，生产授权使用 `.hsd-dev/production/` 下的同名文件。私钥由本人保管。

可运行 `pwsh -File scripts/hsd-dev/Request-ClientCertificate.ps1 -Environment staging -DeveloperId your-name` 在本机生成证书申请。将输出的 `client.csr.pem` 提交给维护者，把签发结果保存为原目录中的 `client.pem`。

只保留一行 `HSD_API_URL`。共享测试采用 `https://api-test.huawei-hsd.com`，获准访问现网数据时切到 `https://api-prod.huawei-hsd.com`。改完运行 `pnpm dev`。测试页面位于 `https://localhost:3443`，生产页面位于 `https://127.0.0.1:3543`。看到浏览器证书信任提示时，核对本机生成的开发证书并按系统流程确认。macOS 或 Linux 可用系统信任的本机开发证书，将证书和私钥分别放在 `.hsd-dev/localhost.pem` 和 `.hsd-dev/localhost-key.pem`，证书须覆盖 localhost 和 127.0.0.1。

生产入口仅提供审核过的读取与会话接口。常规开发联调使用共享测试。看到证书缺失、入口无法解析或授权失败时，核对维护者给出的开通状态与证书目录。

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
