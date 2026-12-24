import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent } from "vue";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { useHomepageRefresh } from "../../app/composables/useHomepageRefresh";

describe("homepage refresh coordination", () => {
  let wrapper: VueWrapper | undefined;
  let visibility = "visible";
  let state: ReturnType<typeof useHomepageRefresh>;
  function start(sources: Record<string, () => Promise<unknown>>, enabled = true) {
    wrapper = mount(defineComponent({ setup() { state = useHomepageRefresh({ sources, enabled }); return () => null; } }));
  }
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility as DocumentVisibilityState);
  });
  afterEach(() => { wrapper?.unmount(); wrapper = undefined; vi.restoreAllMocks(); vi.useRealTimers(); });

  it("distinguishes loading, initial partial failure, stale refresh failure and recovery", async () => {
    const portal = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
    const activities = vi.fn().mockResolvedValue({});
    start({ portal, activities });
    expect(state.statusMessage.value).toBe("正在加载快讯…");
    expect(state.canShowEmpty.value).toBe(false);
    await flushPromises();
    expect(state.statusMessage.value).toBe("部分快讯暂时无法加载");
    expect(state.sources.activities?.loaded).toBe(true);
    expect(state.canShowEmpty.value).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.statusMessage.value).toBe("");
    expect(state.canShowEmpty.value).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.statusMessage.value).toBe("快讯暂时无法刷新");
    expect(state.sources.portal?.loaded).toBe(true);
    expect(state.canShowEmpty.value).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.statusMessage.value).toBe("");
  });

  it("prevents overlapping requests and merges focus/visibility events", async () => {
    let release!: () => void;
    const portal = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    start({ portal });
    await flushPromises();
    const first = state.refresh();
    expect(state.refresh()).toBe(first);
    await vi.advanceTimersByTimeAsync(120_000);
    window.dispatchEvent(new Event("focus"));
    expect(portal).toHaveBeenCalledTimes(1);
    release();
    await flushPromises();
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(portal).toHaveBeenCalledTimes(2);
    release();
    await flushPromises();
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(portal).toHaveBeenCalledTimes(2);
  });

  it("pauses hidden tabs, refreshes on return, and removes timers and listeners on unmount", async () => {
    const load = vi.fn(async () => {});
    start({ portal: load });
    await flushPromises();
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(load).toHaveBeenCalledTimes(1);
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(load).toHaveBeenCalledTimes(2);
    wrapper?.unmount(); wrapper = undefined;
    await vi.advanceTimersByTimeAsync(120_000);
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(load).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not restart a timer after unmounting during a request, and mock mode makes no requests", async () => {
    let release!: () => void;
    start({ portal: () => new Promise<void>((resolve) => { release = resolve; }) });
    await flushPromises();
    wrapper?.unmount(); wrapper = undefined;
    release();
    await flushPromises();
    expect(vi.getTimerCount()).toBe(0);
    const load = vi.fn(async () => {});
    start({ portal: load }, false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(load).not.toHaveBeenCalled();
    expect(state.canShowEmpty.value).toBe(true);
  });
});
