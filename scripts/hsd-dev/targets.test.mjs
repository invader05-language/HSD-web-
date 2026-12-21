import assert from 'node:assert/strict';
import test from 'node:test';
import { selectTarget, verifyTarget } from './targets.mjs';

test('only the API URL changes the selected environment', () => {
  const choose = (name) => selectTarget(`HSD_API_URL=https://api-${name}.huawei-hsd.com\n`, {});
  assert.deepEqual(['test', 'prod', 'test'].map((name) => choose(name).environment), ['staging', 'production', 'staging']);
  assert.notEqual(new URL(choose('test').publicOrigin).hostname, new URL(choose('prod').publicOrigin).hostname);
});

test('invalid URLs and conflicting values fail before forwarding', () => {
  for (const value of ['', 'https://114.132.236.244', 'https://api-test.huawei-hsd.com/api/v1',
    'https://api-test.huawei-hsd.com//', 'https://api-test.huawei-hsd.com?bad=yes', 'http://api-test.huawei-hsd.com']) {
    assert.throws(() => selectTarget(`HSD_API_URL=${value}`, {}));
  }
  assert.throws(() => selectTarget('HSD_API_URL=https://api-test.huawei-hsd.com\nHSD_API_URL=https://api-prod.huawei-hsd.com', {}));
  assert.throws(() => selectTarget('HSD_API_URL=https://api-test.huawei-hsd.com', { NUXT_PUBLIC_USE_MOCK_API: 'true' }));
});

test('version, scope and readiness are required before enabling the gateway', async () => {
  const target = selectTarget('HSD_API_URL=https://api-prod.huawei-hsd.com', {});
  const healthy = { environment: 'production', access: 'read-only', version: 'isolated-a' };
  const paths = [];
  await verifyTarget(async (path) => { paths.push(path); return path.includes('ready') ? { status: 'ready', database: 'up' } : healthy; }, target);
  assert.deepEqual(paths, ['/__hsd/environment', '/api/v1/health/ready']);
  await assert.rejects(verifyTarget(async () => ({ ...healthy, environment: 'staging' }), target));
  await assert.rejects(verifyTarget(async (path) => {
    if (path.endsWith('ready')) throw new Error('offline');
    return healthy;
  }, target), /offline/);
});
