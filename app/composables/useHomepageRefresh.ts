import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";

interface HomepageRefreshOptions {
  enabled: boolean;
  sources: Record<string, () => Promise<unknown>>;
  intervalMs?: number;
  minIntervalMs?: number;
}

/** One coordinated refresh loop for the homepage and its flash summary. */
export function useHomepageRefresh(options: HomepageRefreshOptions) {
  const intervalMs = options.intervalMs ?? 60_000;
  const minIntervalMs = options.minIntervalMs ?? 5_000;
  const names = Object.keys(options.sources);
  const sources = reactive(Object.fromEntries(names.map((name) => [name, { loaded: false, error: false }])));
  const pending = ref(options.enabled);
  const attempted = ref(false);
  let disposed = false;
  let lastStartedAt = -Infinity;
  let inFlight: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearTimer() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    clearTimer();
    if (!options.enabled || disposed || document.visibilityState === "hidden") return;
    timer = setTimeout(() => { void refresh(); }, intervalMs);
  }

  function refresh(): Promise<void> {
    if (!options.enabled || disposed) return Promise.resolve();
    if (inFlight) return inFlight;
    if (Date.now() - lastStartedAt < minIntervalMs) {
      schedule();
      return Promise.resolve();
    }
    clearTimer();
    lastStartedAt = Date.now();
    pending.value = true;
    inFlight = (async () => {
      const results = await Promise.allSettled(names.map((name) => Promise.resolve().then(options.sources[name]!)));
      if (disposed) return;
      results.forEach((result, index) => {
        const source = sources[names[index]!]!;
        source.error = result.status === "rejected";
        if (result.status === "fulfilled") source.loaded = true;
      });
      attempted.value = true;
    })().finally(() => {
      pending.value = false;
      inFlight = undefined;
      schedule();
    });
    return inFlight;
  }

  const statusMessage = computed(() => {
    if (!options.enabled) return "";
    const failed = Object.values(sources).filter((source) => source.error);
    if (failed.some((source) => !source.loaded)) return "部分快讯暂时无法加载";
    if (failed.length) return "快讯暂时无法刷新";
    if (!attempted.value) return "正在加载快讯…";
    return "";
  });
  const canShowEmpty = computed(() => !options.enabled || (attempted.value && Object.values(sources).every((source) => source.loaded && !source.error)));

  function onVisibilityChange() {
    clearTimer();
    if (document.visibilityState !== "hidden") void refresh();
  }

  onMounted(() => {
    if (!options.enabled) return;
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onVisibilityChange);
    if (document.visibilityState !== "hidden") void refresh();
  });
  onBeforeUnmount(() => {
    disposed = true;
    clearTimer();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("focus", onVisibilityChange);
  });

  return { refresh, pending, sources, statusMessage, canShowEmpty };
}
