import { execFileSync, spawn } from 'node:child_process';
import { randomUUID, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createGateway } from './gateway.mjs';
import { selectTarget, verifyTarget } from './targets.mjs';
import { requestJson, requireFreePort, startTunnel } from './tunnel.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const local = (relative) => fileURLToPath(new URL(relative, new URL('../../', import.meta.url)));
const workspace = '.hsd-dev';

async function localTls() {
  const certPath = local(`${workspace}/localhost.pem`);
  let cert;
  try {
    cert = await readFile(certPath);
  } catch (error) {
    if (error.code !== 'ENOENT' || process.platform !== 'win32') throw error;
    execFileSync('pwsh', ['-NoProfile', '-File', local('scripts/hsd-dev/New-DevCertificate.ps1'), '-OutputDirectory', local(workspace), '-Trust'], { stdio: 'inherit' });
    cert = await readFile(certPath);
  }
  const parsed = new X509Certificate(cert);
  if (!parsed.checkHost('localhost') || !parsed.checkIP('127.0.0.1') || Date.parse(parsed.validTo) <= Date.now()) {
    throw new Error('本地证书已过期或缺少 localhost / 127.0.0.1，请按交接说明更新');
  }
  return { cert, certPath, key: await readFile(local(`${workspace}/localhost-key.pem`)) };
}

async function clientIdentity(environment) {
  const directory = `${workspace}/${environment}`;
  try {
    return {
      cert: await readFile(local(`${directory}/client.pem`)),
      key: await readFile(local(`${directory}/client-key.pem`)),
      ca: await readFile(local(`${directory}/server-ca.pem`)),
    };
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`生产只读入口需要生产授权及专用证书。请按交接指引配置 ${directory}`);
    throw error;
  }
}

async function openPageWhenReady(child, port, origin) {
  for (let attempt = 0; attempt < 45 && child.exitCode === null && !child.killed; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD', signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const opener = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
        if (!process.env.CI) {
          const browser = spawn(opener, [origin], { stdio: 'ignore' });
          browser.on('error', () => console.info(`[HSD] 请在浏览器打开 ${origin}`));
          browser.unref();
        }
        return;
      }
    } catch {
      // Nuxt is still starting.
    }
    await delay(1000, undefined, { ref: false });
  }
}

async function main() {
  const contents = await readFile(local('.env'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') throw new Error('请先复制 .env.example 为 .env，再设置 HSD_API_URL');
    throw error;
  });
  const target = selectTarget(contents, process.env);
  const identity = target.environment === 'production' ? await clientIdentity(target.environment) : undefined;
  const tls = await localTls();
  const upstream = `${target.protocol}://127.0.0.1:${target.tunnelPort}`;
  const instance = randomUUID();
  const webPort = 3300;
  await requireFreePort(webPort);
  const gateway = createGateway({
    publicOrigin: target.publicOrigin,
    webTarget: `http://127.0.0.1:${webPort}`,
    apiTarget: upstream,
    approvedOrigin: upstream,
    clientIdentity: identity,
    instance,
    ...(target.storageOrigin ? { storage: { enabled: true, publicOrigin: target.storageOrigin, target: upstream } } : {}),
  }, tls);
  const tunnel = await startTunnel(target, () => verifyTarget((path) => requestJson(upstream, path, identity), target));
  let child;
  let shuttingDown = false;
  const stop = async () => {
    shuttingDown = true;
    child?.kill();
    await Promise.all([gateway.close(), tunnel.stop()]);
  };
  const onSignal = () => { void stop(); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    await gateway.listen();
    if (shuttingDown) return;
    child = spawn(process.execPath, [
      local('node_modules/nuxt/bin/nuxt.mjs'), 'dev', '--host', '127.0.0.1', '--port', String(webPort),
    ], {
      cwd: root, stdio: 'inherit', env: {
        ...process.env,
        NODE_EXTRA_CA_CERTS: tls.certPath,
        NUXT_PUBLIC_API_BASE: target.publicOrigin,
        HSD_MANAGED_DEV: JSON.stringify({ ...tunnel.status, instance, storageOrigin: target.storageOrigin ?? '' }),
      },
    });
    console.info(`[HSD] ${tunnel.status.environment} · ${tunnel.status.access} · ${tunnel.status.version} · ${target.publicOrigin}`);
    void openPageWhenReady(child, webPort, target.publicOrigin);
    const childExit = new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    });
    const tunnelExit = tunnel.closed.then(() => {
      if (!shuttingDown) throw new Error('SSH 通道已断开。请重启 pnpm dev，检查网络或个人 SSH 权限');
    });
    const code = await Promise.race([childExit, tunnelExit]);
    process.exitCode = shuttingDown ? 0 : code ?? 0;
  } finally {
    await stop();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

main().catch((error) => {
  console.error(`[HSD] ${error.message}`);
  process.exitCode = 1;
});
