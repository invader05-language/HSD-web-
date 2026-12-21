import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export async function requireFreePort(port) {
  const server = net.createServer();
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error(`本机端口 ${port} 已占用，请先关闭旧启动器或占用程序`);
    throw error;
  } finally {
    if (server.listening) await new Promise((done) => server.close(done));
  }
}

export function requestJson(origin, path, tlsOptions) {
  const transport = new URL(origin).protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.get(new URL(path, origin), { ...tlsOptions, agent: false, timeout: 3000 }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error(`SSH 入口检查失败（HTTP ${response.statusCode}）`));
      }
      let body = '';
      response.setEncoding('utf8');
      response.on('error', reject);
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 16384) request.destroy(new Error('环境检查响应过大'));
      });
      response.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { reject(new Error('SSH 入口未返回有效的环境检查数据')); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('SSH 入口检查超时')));
    request.on('error', reject);
  });
}

export async function startTunnel({ sshAlias, tunnelPort, remotePort }, verify) {
  await requireFreePort(tunnelPort);
  const child = spawn('ssh', [
    '-NT', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ConnectTimeout=7', '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-L', `127.0.0.1:${tunnelPort}:127.0.0.1:${remotePort}`, sshAlias,
  ], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  let stopped;
  const closed = new Promise((resolve) => {
    child.once('error', (error) => { stopped = error; resolve(); });
    child.once('exit', (code) => { stopped = new Error(`SSH 通道已退出（${code ?? 'signal'}）`); resolve(); });
  });
  const stop = () => {
    if (!stopped) child.kill();
    return closed;
  };
  try {
    let status;
    for (let i = 0; i < 40; i += 1) {
      if (stopped) throw stopped;
      try { status = await verify(); break; } catch (error) {
        // Refused before the local SSH listener is bound is the expected startup race.
        if (error.code !== 'ECONNREFUSED' || i === 39) throw error;
        await Promise.race([delay(250), closed]);
      }
    }
    if (stopped) throw stopped;
    return { status, stop, closed };
  } catch (error) {
    await stop();
    if (error.code === 'ENOENT') throw new Error('找不到 OpenSSH 客户端，请安装后重试');
    throw new Error(`${sshAlias} 私有通道启动失败。请核对公钥授权、服务器指纹和入口状态（${error.message}）`);
  }
}
