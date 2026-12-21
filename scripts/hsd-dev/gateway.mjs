import http from 'node:http';
import https from 'node:https';

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);
const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

function origin(value, label) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !LOOPBACK.has(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${label} must be an HTTPS localhost origin without a path`);
  }
  return url;
}

function target(value, label, approvedOrigin) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || !(LOOPBACK.has(url.hostname) || (approvedOrigin === url.origin && url.protocol === 'https:')) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${label} must point to a loopback HTTP(S) upstream without a path or credentials`);
  }
  return url;
}

export function validateConfig(input) {
  const config = { ...input, listenHost: input.listenHost ?? '127.0.0.1', upstreamTimeoutMs: input.upstreamTimeoutMs ?? 120000 };
  if (!['127.0.0.1', '::1'].includes(config.listenHost)) throw new Error('listenHost must be 127.0.0.1 or ::1');
  if (!Number.isInteger(config.upstreamTimeoutMs) || config.upstreamTimeoutMs < 100) throw new Error('Invalid upstreamTimeoutMs');
  config.origin = origin(config.publicOrigin, 'publicOrigin');
  config.port ??= Number(config.origin.port || 443);
  config.webTarget = target(config.webTarget, 'webTarget');
  config.apiTarget = target(config.apiTarget, 'apiTarget', config.approvedOrigin);
  if (config.storage?.enabled) {
    config.storage = { ...config.storage, origin: origin(config.storage.publicOrigin, 'storage.publicOrigin'), target: target(config.storage.target, 'storage.target', config.approvedOrigin) };
    config.storage.port ??= Number(config.storage.origin.port || 443);
  }
  for (const port of [config.port, ...(config.storage?.enabled ? [config.storage.port] : [])]) {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid listener port');
  }
  if (config.port !== 0 && config.port !== Number(config.origin.port || 443)) throw new Error('publicOrigin port must match port');
  if (config.storage?.enabled && config.storage.port !== 0 && config.storage.port !== Number(config.storage.origin.port || 443)) throw new Error('storage.publicOrigin port must match storage.port');
  if (config.storage?.enabled && (config.storage.origin.origin === config.origin.origin || (config.port && config.port === config.storage.port))) throw new Error('Storage needs a separate listener');
  return config;
}

function cleanHeaders(headers) {
  const result = { ...headers };
  const nominated = String(result.connection ?? '').toLowerCase().split(',').map((name) => name.trim());
  for (const name of [...HOP_HEADERS, ...nominated]) delete result[name];
  return result;
}

function sendError(response, status, code) {
  if (response.headersSent) return response.destroy();
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ code }));
}

function rejectSocket(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function rawResponseHead(response, headers) {
  let text = `HTTP/1.1 ${response.statusCode ?? 502} ${response.statusMessage ?? 'Bad Gateway'}\r\n`;
  for (const [name, values] of Object.entries(headers)) {
    if (values === undefined) continue;
    for (const value of Array.isArray(values) ? values : [values]) text += `${name}: ${value}\r\n`;
  }
  return `${text}\r\n`;
}

export function createGateway(input, tls, logger = console) {
  const config = validateConfig(input);
  const sockets = new Set();
  const upstreamRequests = new Set();
  const servers = [];

  function permitted(request, listenerOrigin) {
    if (request.headers.host?.toLowerCase() !== listenerOrigin.host.toLowerCase()) return [421, 'Misdirected Request'];
    if (!request.url?.startsWith('/') || request.url.startsWith('//')) return [400, 'Bad Request'];
    // Navigation and CLI requests may omit Origin. A supplied Origin is never replaced.
    if (request.headers.origin !== undefined && request.headers.origin !== config.origin.origin) return [403, 'Forbidden'];
    return undefined;
  }

  function requestHeaders(request, listenerOrigin, isStorage, upgrade = false) {
    const headers = cleanHeaders(request.headers);
    for (const name of Object.keys(headers)) if (name.startsWith('x-forwarded-') || name === 'forwarded') delete headers[name];
    headers.host = listenerOrigin.host;
    headers['x-forwarded-host'] = listenerOrigin.host;
    headers['x-forwarded-proto'] = 'https';
    headers['x-forwarded-port'] = listenerOrigin.port || '443';
    headers['x-forwarded-for'] = request.socket.remoteAddress;
    // Cookies have no port boundary. Do not leak application cookies to storage.
    delete headers.authorization;
    delete headers['x-hsd-dev-instance'];
    for (const name of Object.keys(headers)) if (name.startsWith('x-hsd-dev-')) delete headers[name];
    if (isStorage) {
      delete headers.cookie;
      delete headers['x-csrf-token'];
    }
    if (upgrade) { headers.connection = 'Upgrade'; headers.upgrade = request.headers.upgrade; }
    return headers;
  }

  function upstreamRequest(request, upstream, headers) {
    const transport = upstream.protocol === 'https:' ? https : http;
    const remote = upstream.origin === config.approvedOrigin;
    const outgoing = transport.request({
      ...(remote ? config.clientIdentity : {}),
      // The outer HTTPS request must select the configured virtual host.
      ...(remote ? { headers: { ...headers, host: upstream.host } } : {}),
      hostname: upstream.hostname.replace(/^\[|\]$/g, ''), port: upstream.port,
      method: request.method, path: request.url, ...(remote ? {} : { headers }), agent: false,
    });
    upstreamRequests.add(outgoing);
    outgoing.once('close', () => upstreamRequests.delete(outgoing));
    outgoing.setTimeout(config.upstreamTimeoutMs, () => outgoing.destroy(Object.assign(new Error('Upstream timeout'), { code: 'ETIMEDOUT' })));
    return outgoing;
  }

  function storageCors(headers) {
    for (const name of Object.keys(headers)) if (name.startsWith('access-control-')) delete headers[name];
    headers['access-control-allow-origin'] = config.origin.origin;
    headers['access-control-allow-credentials'] = 'true';
    headers['access-control-expose-headers'] = 'ETag, x-amz-request-id, x-amz-id-2, x-amz-version-id, x-amz-checksum-sha256';
    const vary = String(headers.vary ?? '').split(',').map((name) => name.trim()).filter(Boolean);
    if (!vary.some((name) => name.toLowerCase() === 'origin')) vary.push('Origin');
    headers.vary = vary.join(', ');
    return headers;
  }

  function makeServer(listenerOrigin, isStorage) {
    const server = https.createServer({ ...tls, minVersion: 'TLSv1.2' }, (request, response) => {
      const denied = permitted(request, listenerOrigin);
      if (denied) { request.resume(); return sendError(response, denied[0], denied[1].replaceAll(' ', '_').toUpperCase()); }
      if (isStorage) {
        for (const [name, value] of Object.entries(storageCors({}))) response.setHeader(name, value);
        if (request.method === 'OPTIONS') {
          request.resume();
          const method = request.headers['access-control-request-method'];
          const requestedHeaders = String(request.headers['access-control-request-headers'] ?? '').toLowerCase().split(',').map((name) => name.trim()).filter(Boolean);
          if (request.headers.origin !== config.origin.origin || !['PUT', 'GET', 'HEAD'].includes(method) || requestedHeaders.some((name) => !/^(?:content-type|content-md5|authorization|range|if-match|if-none-match|x-hsd-dev-instance|x-amz-[a-z0-9-]+)$/.test(name))) return sendError(response, 403, 'STORAGE_PREFLIGHT_REJECTED');
          response.writeHead(204, {
            'access-control-allow-methods': 'PUT, GET, HEAD, OPTIONS',
            'access-control-allow-headers': requestedHeaders.join(', '),
            'access-control-max-age': '600', 'cache-control': 'no-store',
          });
          return response.end();
        }
        if (!['PUT', 'GET', 'HEAD'].includes(request.method)) { request.resume(); return sendError(response, 405, 'STORAGE_METHOD_NOT_ALLOWED'); }
      }
      const pathname = request.url.split('?', 1)[0];
      const apiRequest = /^\/api(?:\/|$)/.test(pathname);
      if ((apiRequest || isStorage) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
        if (request.headers.origin !== config.origin.origin ||
            request.headers['x-hsd-dev-instance'] !== config.instance) {
          request.resume();
          return sendError(response, 403, 'DEV_RELOAD_REQUIRED');
        }
      }
      if (isStorage && (request.method !== 'PUT' || !pathname.startsWith('/hsd-staging/'))) {
        request.resume();
        return sendError(response, 403, 'DEV_STORAGE_ROUTE_DENIED');
      }
      const upstream = isStorage ? config.storage.target : /^\/api(?:\/|$)/.test(pathname) ? config.apiTarget : config.webTarget;
      const outgoing = upstreamRequest(request, upstream, requestHeaders(request, listenerOrigin, isStorage));
      outgoing.on('response', (upstreamResponse) => {
        const headers = cleanHeaders(upstreamResponse.headers);
        if (upstream.origin === config.approvedOrigin) {
          headers['cache-control'] = 'no-store';
          if (headers.location) {
            let location;
            try { location = new URL(headers.location, upstream.origin); } catch {}
            if (!location || location.origin !== upstream.origin) {
              upstreamResponse.resume();
              return sendError(response, 502, 'DEV_UPSTREAM_REDIRECT_REJECTED');
            }
            headers.location = location.pathname + location.search + location.hash;
          }
        }
        if (isStorage) { delete headers['set-cookie']; storageCors(headers); }
        response.writeHead(upstreamResponse.statusCode ?? 502, headers);
        upstreamResponse.on('error', () => response.destroy());
        upstreamResponse.pipe(response);
      });
      outgoing.on('error', (error) => {
        logger.error?.(`Upstream ${isStorage ? 'storage' : upstream === config.apiTarget ? 'api' : 'web'} failure: ${error.code ?? 'ERROR'}`);
        sendError(response, 502, 'LOCAL_UPSTREAM_UNAVAILABLE');
      });
      request.on('aborted', () => outgoing.destroy());
      response.on('close', () => { if (!response.writableFinished) outgoing.destroy(); });
      request.pipe(outgoing);
    });
    server.requestTimeout = 300000;
    server.headersTimeout = 60000;
    server.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
    server.on('clientError', (_error, socket) => { if (socket.writable) rejectSocket(socket, 400, 'Bad Request'); });
    server.on('upgrade', (request, socket, head) => {
      socket.on('error', () => socket.destroy());
      const denied = permitted(request, listenerOrigin);
      if (denied) return rejectSocket(socket, ...denied);
      if (isStorage || /^\/api(?:[/?]|$)/.test(request.url)) return rejectSocket(socket, 404, 'Not Found');
      const outgoing = upstreamRequest(request, config.webTarget, requestHeaders(request, listenerOrigin, false, true));
      let upgraded;
      outgoing.on('upgrade', (upstreamResponse, upstreamSocket, upstreamHead) => {
        upgraded = upstreamSocket;
        sockets.add(upstreamSocket);
        upstreamSocket.once('close', () => sockets.delete(upstreamSocket));
        outgoing.setTimeout(0);
        socket.setTimeout(0);
        upstreamSocket.setTimeout(0);
        socket.write(rawResponseHead(upstreamResponse, upstreamResponse.headers));
        if (upstreamHead.length) socket.write(upstreamHead);
        if (head.length) upstreamSocket.write(head);
        upstreamSocket.on('error', () => socket.destroy());
        socket.once('close', () => upstreamSocket.destroy());
        upstreamSocket.once('close', () => socket.destroy());
        upstreamSocket.pipe(socket);
        socket.pipe(upstreamSocket);
      });
      outgoing.on('response', (upstreamResponse) => {
        const headers = { ...cleanHeaders(upstreamResponse.headers), connection: 'close' };
        socket.write(rawResponseHead(upstreamResponse, headers));
        upstreamResponse.on('error', () => socket.destroy());
        upstreamResponse.pipe(socket);
      });
      outgoing.on('error', (error) => {
        logger.error?.(`Upstream websocket failure: ${error.code ?? 'ERROR'}`);
        if (!socket.destroyed) rejectSocket(socket, 502, 'Bad Gateway');
      });
      socket.once('close', () => { if (!upgraded) outgoing.destroy(); });
      outgoing.end();
    });
    servers.push(server);
    return server;
  }

  const app = makeServer(config.origin, false);
  const storage = config.storage?.enabled ? makeServer(config.storage.origin, true) : undefined;
  return {
    app, storage,
    async listen() {
      try {
        for (const [server, port] of [[app, config.port], ...(storage ? [[storage, config.storage.port]] : [])]) {
          await new Promise((accept, reject) => {
            server.once('error', reject);
            server.listen(port, config.listenHost, () => { server.off('error', reject); accept(); });
          });
        }
      } catch (error) { await this.close(); throw error; }
      logger.info?.(`App/API: ${config.origin.origin}`);
      if (storage) logger.info?.(`Storage: ${config.storage.origin.origin}`);
    },
    async close() {
      for (const request of upstreamRequests) request.destroy();
      for (const socket of sockets) socket.destroy();
      await Promise.all(servers.filter((server) => server.listening).map((server) => new Promise((done) => server.close(done))));
    },
  };
}
