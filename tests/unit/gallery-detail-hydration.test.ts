import vue from "@vitejs/plugin-vue";
import { resolve } from "node:path";
import { createPinia, setActivePinia } from "pinia";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { computed, createSSRApp, defineComponent, h, nextTick, ref, Suspense, watch, type App, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import { createViteServer, type Vite } from "vitest/node";
import GalleryPage from "../../app/pages/gallery/[slug].vue";

type Payload = Record<string, unknown>;
let vite: Vite.ViteDevServer;
const mounted: App[] = [];
const media = { kind: "image", role: "cover", title: "", caption: "", aspect: "landscape", sortOrder: 0, url: "/cover" };
const gallery = { slug: "existing-album", title: "已有专题", category: "visual_creation", year: "2026", description: "公开介绍", available: true, cover: media, details: [{ ...media, role: "detail" }] };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function globals(payload: Payload, fetcher: typeof fetch) {
  const head = vi.fn();
  vi.stubGlobal("computed", computed);
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("useHead", head);
  vi.stubGlobal("useRoute", () => ({ params: { slug: gallery.slug }, query: {} }));
  vi.stubGlobal("useCookie", () => ref([]));
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { apiBase: "https://api.example.test", useMockApi: false } }));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("createError", (error: Record<string, unknown>) => Object.assign(new Error(String(error.statusMessage)), error));
  vi.stubGlobal("useAsyncData", async (key: string, handler: () => Promise<unknown>) => {
    if (!(key in payload)) payload[key] = await handler();
    return { data: ref(payload[key]) };
  });
  return head;
}

function appFor(component: Component, errors?: unknown[]) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const app = createSSRApp(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(component) }) }));
  app.config.errorHandler = (error) => { if (errors) errors.push(error); else throw error; };
  app.use(pinia);
  app.component("NuxtLink", defineComponent({ props: ["to"], setup: (props, { slots }) => () => h("a", { href: props.to }, slots.default?.()) }));
  app.component("EmptyState", defineComponent({ props: ["title", "description"], template: "<div><h2>{{ title }}</h2><p>{{ description }}</p><slot name='action' /></div>" }));
  app.component("GalleryMediaFrame", defineComponent({ props: ["item", "featured", "interactive"], template: "<div class='test-media' />" }));
  app.component("GalleryLightbox", defineComponent({ template: "<div />" }));
  return app;
}

async function render(body: unknown, status = 200) {
  const payload: Payload = {};
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response(body, status));
  const head = globals(payload, fetcher);
  const module = await vite.ssrLoadModule("/app/pages/gallery/[slug].vue");
  const errors: unknown[] = [];
  const html = await renderToString(appFor(module.default, errors));
  if (errors.length) throw errors[0];
  const title = head.mock.calls.at(-1)?.[0]().title;
  return { html, title, payload: JSON.parse(JSON.stringify(payload)) as Payload, fetcher };
}

async function hydrate(html: string, payload: Payload) {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected hydration fetch"));
  const head = globals(payload, fetcher);
  document.body.innerHTML = `<div id="app">${html}</div>`;
  const app = appFor(GalleryPage);
  mounted.push(app);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  app.mount(document.querySelector("#app")!);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
  const messages = [...warn.mock.calls, ...error.mock.calls].flat().map(String).join(" ");
  expect(messages).not.toMatch(/hydration|mismatch/i);
  expect(fetcher).not.toHaveBeenCalled();
  const title = head.mock.calls.at(-1)?.[0]().title;
  return { text: document.body.textContent, title };
}

describe("gallery detail SSR and hydration", () => {
  beforeAll(async () => {
    vite = await createViteServer({ configFile: false, appType: "custom", define: { "import.meta.server": "true", "import.meta.client": "false" }, server: { middlewareMode: true }, plugins: [vue()], resolve: { alias: { "~": resolve(process.cwd(), "app") } } });
  });
  afterEach(() => { mounted.splice(0).forEach((app) => app.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });
  afterAll(async () => { await vite?.close(); });

  it("renders existing no-alt media and restores success without a second request", async () => {
    const server = await render(gallery);
    expect(server.html).toContain(gallery.title);
    expect(server.html).toContain("test-media");
    expect(server.title).toBe(`${gallery.title}｜媒体画廊`);
    expect(server.fetcher).toHaveBeenCalledTimes(1);
    const client = await hydrate(server.html, server.payload);
    expect(client.text).toContain(gallery.title);
    expect(client.title).toBe(server.title);
  });

  it.each([
    { body: { ...gallery, cover: { ...media, alt: 123 } }, status: 200 },
    { body: { code: "UNAVAILABLE", message: "Service unavailable" }, status: 503 },
  ])("keeps load failures distinct from not-found through hydration ($status)", async ({ body, status }) => {
    const server = await render(body, status);
    expect(server.html).toContain("专题加载失败");
    expect(server.html).not.toContain("媒体专题不存在");
    expect(server.html).not.toContain("undefined");
    expect(server.title).toBe("专题加载失败｜媒体画廊");
    const client = await hydrate(server.html, server.payload);
    expect(client.text).toContain("专题加载失败");
    expect(client.text).not.toContain("媒体专题不存在");
    expect(client.title).toBe(server.title);
  });

  it("preserves a genuine HTTP 404 as not-found", async () => {
    await expect(render({ code: "GALLERY_NOT_FOUND", message: "媒体专题不存在" }, 404)).rejects.toMatchObject({ statusCode: 404 });
  });
});
