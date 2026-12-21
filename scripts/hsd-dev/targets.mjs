import { parseEnv } from 'node:util';

export const targets = Object.freeze({
  'https://localhost:3443': Object.freeze({
    environment: 'staging', publicOrigin: 'https://localhost:3443', storageOrigin: 'https://localhost:3444',
    sshAlias: 'hsd-test', tunnelPort: 23101, remotePort: 23101, protocol: 'http',
  }),
  'https://127.0.0.1:3543': Object.freeze({
    environment: 'production', publicOrigin: 'https://127.0.0.1:3543',
    sshAlias: 'hsd-prod-readonly', tunnelPort: 23102, remotePort: 23102, protocol: 'https',
  }),
});

export function selectTarget(contents, env, approvedTargets = targets) {
  const assignments = contents.match(/^\s*(?:export[ \t]+)?HSD_API_URL[ \t]*=/gm) ?? [];
  const local = parseEnv(contents);
  const value = local.HSD_API_URL;
  if (assignments.length !== 1 || !value || (env.HSD_API_URL !== undefined && env.HSD_API_URL !== value)) {
    throw new Error('请在 .env 中保留一条 HSD_API_URL，并检查系统环境变量是否冲突');
  }
  const origin = value.replace(/\/$/, '');
  const target = Object.hasOwn(approvedTargets, origin) ? approvedTargets[origin] : null;
  if (!target) throw new Error('HSD_API_URL 必须为交接文档中的测试或生产 HTTPS origin');
  for (const source of [local, env]) {
    if (source.NUXT_PUBLIC_API_BASE || source.NUXT_PUBLIC_USE_MOCK_API === 'true' ||
        source.HSD_E2E_TEST_ONLY === 'true' || source.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
      throw new Error('请移除冲突的旧 API、Mock、E2E 或 TLS 环境设置');
    }
  }
  return { ...target, origin };
}

export async function verifyTarget(request, target) {
  const status = await request('/__hsd/environment');
  const allowed = target.environment === 'production' ? ['read-only'] : ['test'];
  if (status.environment !== target.environment || !allowed.includes(status.access) ||
      typeof status.version !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(status.version)) {
    throw new Error('入口返回的环境、版本或权限与当前配置不匹配');
  }
  await verifyReadiness(request);
  return status;
}

export async function verifyReadiness(request) {
  const readiness = await request('/api/v1/health/ready');
  if (readiness.status !== 'ready' || readiness.database !== 'up') {
    throw new Error('目标 API 未确认数据库就绪');
  }
}
