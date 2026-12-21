// Browser writes from an older document must not enter a new dev process.
export default defineNuxtPlugin(() => {
  if (!import.meta.dev) return;
  const config = useRuntimeConfig().public.hsdManagedDev;
  if (!config?.instance) return;
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const address = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const apiWrite = address.origin === window.location.origin && address.pathname.startsWith('/api/v1/');
    const testUpload = address.origin === config.storageOrigin && address.pathname.startsWith('/hsd-staging/');
    if ((!apiWrite && !testUpload) || ['GET', 'HEAD', 'OPTIONS'].includes(method)) return original(input, init);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('X-HSD-Dev-Instance', config.instance);
    return original(input, { ...init, headers });
  };
});
