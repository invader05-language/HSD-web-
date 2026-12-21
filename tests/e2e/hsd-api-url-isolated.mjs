import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import https from 'node:https';
import http from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { createGateway } from '../../scripts/hsd-dev/gateway.mjs';
import { selectTarget, verifyTarget } from '../../scripts/hsd-dev/targets.mjs';

const [certFile, keyFile, output] = process.argv.slice(2);
if (!output) throw new Error('Pass the isolated dev certificate, key and screenshot directory');
const tls = { cert: await readFile(certFile), key: await readFile(keyFile) };
const serverSockets = new Set();
const listen = async (server) => {
  server.on('connection', (socket) => {
    serverSockets.add(socket);
    socket.on('close', () => serverSockets.delete(socket));
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  return server.address().port;
};
const results = [];
const publicReads = [];
const useNuxt = process.env.HSD_ISOLATED_NUXT === '1';
const content = '<!doctype html><meta charset="utf-8"><title>HSD 隔离验收</title><main><h1>HSD 双环境接入验证</h1><p id="status"></p><p>此页使用隔离上游样本。</p></main>';
const web = http.createServer((_req, reply) => reply.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(content));
const webPort = await listen(web);
const isolatedEnv = (environment) => {
  const upstream = https.createServer(tls, (req, reply) => {
    reply.setHeader('Content-Type', 'application/json');
    if (req.url === '/__hsd/environment') return reply.end(JSON.stringify({ environment, version: 'isolated', access: environment === 'staging' ? 'test' : 'read-only' }));
    if (req.url === '/api/v1/health/ready') return reply.end('{"status":"ready","database":"up"}');
    if (req.url.startsWith('/api/v1/public/')) {
      publicReads.push(environment);
      return reply.end('{"items":[]}');
    }
    if (req.url === '/api/v1/auth/login' && req.method === 'POST') {
      reply.setHeader('Set-Cookie', [`hsd_session=${environment}; Secure; HttpOnly; SameSite=Lax; Path=/`, `hsd_csrf=${environment}; Secure; SameSite=Lax; Path=/`]);
    }
    if (req.url.startsWith('/hsd-staging/') && req.method === 'PUT') {
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers['x-hsd-dev-instance'], undefined);
      reply.setHeader('ETag', '"isolated-upload"');
    }
    return reply.end(JSON.stringify({ environment, cookie: req.headers.cookie ?? '', host: req.headers.host }));
  });
  return upstream;
};
const test = isolatedEnv('staging');
const prod = isolatedEnv('production');
const testPort = await listen(test);
const prodPort = await listen(prod);
const cert = new X509Certificate(tls.cert);
const fingerprint = createHash('sha256').update(cert.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
let browser;
let gateway;
let nuxt;
try {
  browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${fingerprint}`] });
  await mkdir(output, { recursive: true });
  const page = await browser.newPage();
  for (const [step, env, upstreamPort] of [['a', 'test', testPort], ['b', 'prod', prodPort], ['c', 'test', testPort]]) {
    const selected = env === 'test' ? 'https://localhost:3443' : 'https://127.0.0.1:3543';
    const target = selectTarget(`HSD_API_URL=${selected}`, {});
    const isolatedOrigin = `https://127.0.0.1:${upstreamPort}`;
    const read = async (path) => new Promise((done, fail) => {
      const request = https.get(isolatedOrigin + path, { ca: tls.cert }, (response) => {
        let data = '';
        response.on('data', (chunk) => { data += chunk; });
        response.on('end', () => done(JSON.parse(data)));
        response.on('error', fail);
      });
      request.on('error', fail);
    });
    const meta = await verifyTarget(read, target);
    if (gateway) await gateway.close();
    gateway = createGateway({
      publicOrigin: target.publicOrigin, approvedOrigin: isolatedOrigin, apiTarget: isolatedOrigin,
      webTarget: `http://127.0.0.1:${useNuxt ? 3300 : webPort}`, clientIdentity: { ca: tls.cert }, instance: step,
      ...(target.storageOrigin ? { storage: { enabled: true, publicOrigin: target.storageOrigin, target: isolatedOrigin } } : {}),
    }, tls, {});
    await gateway.listen();
    if (useNuxt) {
      nuxt = spawn(process.execPath, ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--host', '127.0.0.1', '--port', '3300'], {
        stdio: ['ignore', 'inherit', 'inherit'], env: {
          ...process.env, NODE_EXTRA_CA_CERTS: certFile, NUXT_PUBLIC_API_BASE: target.publicOrigin,
          HSD_MANAGED_DEV: JSON.stringify({ ...meta, instance: step, storageOrigin: target.storageOrigin ?? '' }),
        },
      });
      for (let attempts = 0; attempts < 40; attempts += 1) {
        if (nuxt.exitCode !== null) throw new Error('Nuxt dev exited before accepting requests');
        const ready = await fetch('http://127.0.0.1:3300/', { method: 'HEAD', signal: AbortSignal.timeout(3000) }).catch(() => null);
        if (ready?.ok) break;
        await delay(1000);
      }
    }
    await page.goto(target.publicOrigin + (useNuxt ? '/login' : ''));
    if (useNuxt) {
      const previous = publicReads.length;
      const status = await new Promise((done, fail) => {
        const request = https.get(target.publicOrigin + '/about', { ca: tls.cert }, (response) => {
          response.resume();
          response.on('end', () => done(response.statusCode));
          response.on('error', fail);
        });
        request.on('error', fail);
      });
      assert.equal(status, 200);
      assert.ok(publicReads.length > previous, 'SSR should call the configured API');
      assert.ok(publicReads.slice(previous).every((environment) => environment === meta.environment));
      await page.getByRole('status').filter({ hasText: 'isolated' }).waitFor();
      await page.waitForFunction(() => window.fetch.toString().includes('X-HSD-Dev-Instance'));
    }
    const query = await page.evaluate(async ({ step, staging, storageOrigin, useNuxt }) => {
      const initial = await (await fetch('/api/v1/auth/session')).json();
      // A native XMLHttpRequest exercises the stale-document path without the dev fetch wrapper.
      const rejected = await new Promise((done, fail) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/v1/auth/login');
        xhr.setRequestHeader('X-HSD-Dev-Instance', 'old');
        xhr.onload = () => done(xhr.status);
        xhr.onerror = fail;
        xhr.send();
      });
      const headers = useNuxt ? {} : { 'X-HSD-Dev-Instance': step };
      const login = await fetch('/api/v1/auth/login', { method: 'POST', headers });
      const session = await (await fetch('/api/v1/auth/session')).json();
      let uploaded;
      if (staging) {
        const upload = await fetch(storageOrigin + '/hsd-staging/private/isolated-object', {
          method: 'PUT', body: 'isolated', headers,
        });
        uploaded = upload.headers.get('etag');
      }
      const status = document.querySelector('#status');
      if (status) status.textContent = session.environment + ' · 登录、会话和环境隔离验证';
      return { initial, session, rejected, login: login.status, uploaded };
    }, { step, staging: env === 'test', storageOrigin: target.storageOrigin, useNuxt });
    assert.equal(query.initial.environment, meta.environment);
    assert.equal(query.initial.cookie, step === 'c' ? 'hsd_session=staging; hsd_csrf=staging' : '');
    assert.equal(query.rejected, 403);
    assert.equal(query.login, 200);
    assert.match(query.session.cookie, new RegExp(`hsd_session=${meta.environment}`));
    assert.equal(query.session.host, `127.0.0.1:${upstreamPort}`);
    if (env === 'test') assert.equal(query.uploaded, '"isolated-upload"');
    await page.screenshot({ path: resolve(output, `isolated-${step}.png`) });
    if (nuxt) {
      const ended = new Promise((done) => nuxt.once('exit', done));
      nuxt.kill();
      await ended;
      nuxt = undefined;
    }
    results.push(meta.environment);
  }
  assert.deepEqual(results, ['staging', 'production', 'staging']);
  console.log('PASS staging -> production -> staging (isolated browser transport fixtures)');
} finally {
  nuxt?.kill();
  await browser?.close();
  await gateway?.close();
  for (const socket of serverSockets) socket.destroy();
  await Promise.all([web, test, prod].map((server) => new Promise((done) => server.close(done))));
}
