import https from 'node:https';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createGateway } from './gateway.mjs';
import { selectTarget, verifyTarget } from './targets.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const local = (relative) => fileURLToPath(new URL(relative, new URL('../../', import.meta.url)));
const workspace = '.hsd-dev';

function remoteRequest(target, identity, path) {
  return new Promise((resolve, reject) => {
    const request = https.get(new URL(path, target.origin), { ...identity, agent: false, timeout: 6000 }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error(`入口检查失败（HTTP ${response.statusCode}）。请核对个人证书与环境授权。`));
      }
      let body = '';
      response.setEncoding('utf8');
      response.on('error', reject);
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 16384) request.destroy(new Error('环境检查响应过大'));
      });
      response.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { reject(new Error('入口未返回有效的环境检查数据')); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('入口检查超时')));
    request.on('error', reject);
  });
}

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
    };
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`缺少个人访问证书。请按交接指引配置 ${directory}`);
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
  const identity = await clientIdentity(target.environment);
  const status = await verifyTarget((path) => remoteRequest(target, identity, path), target);
  const tls = await localTls();
  const instance = randomUUID();
  const webPort = 3300;
  const gateway = createGateway({
    publicOrigin: target.publicOrigin,
    webTarget: `http://127.0.0.1:${webPort}`,
    apiTarget: target.origin,
    approvedOrigin: target.origin,
    clientIdentity: identity,
    instance,
    ...(target.storageOrigin ? { storage: { enabled: true, publicOrigin: target.storageOrigin, target: target.origin } } : {}),
  }, tls);
  await gateway.listen();

  const child = spawn(process.execPath, [
    local('node_modules/nuxt/bin/nuxt.mjs'), 'dev', '--host', '127.0.0.1', '--port', String(webPort),
  ], {
    cwd: root, stdio: 'inherit', env: {
      ...process.env,
      NODE_EXTRA_CA_CERTS: tls.certPath,
      NUXT_PUBLIC_API_BASE: target.publicOrigin,
      HSD_MANAGED_DEV: JSON.stringify({ ...status, instance, storageOrigin: target.storageOrigin ?? '' }),
    },
  });
  const stop = () => {
    child.kill();
    return gateway.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.info(`[HSD] ${status.environment} · ${status.access} · ${status.version} · ${target.publicOrigin}`);
  void openPageWhenReady(child, webPort, target.publicOrigin);
  try {
    process.exitCode = (await new Promise((resolve, reject) => {
      child.once('exit', resolve);
      child.once('error', reject);
    })) ?? 0;
  } finally {
    await gateway.close();
  }
}

main().catch((error) => {
  console.error(`[HSD] ${error.message}`);
  process.exitCode = 1;
});
