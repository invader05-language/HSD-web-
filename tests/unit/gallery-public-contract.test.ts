import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiContentGateway } from "../../app/services/content/api-content.gateway";
import { useGalleryStore } from "../../app/stores/gallery";

const media = { kind: "image", role: "cover", title: "", caption: "", aspect: "landscape", sortOrder: 0, url: "/api/v1/public/media/cover" };
const album = { slug: "existing-album", title: "已有专题", category: "visual_creation", year: "2026", description: "公开介绍", available: true, cover: media, details: [{ ...media, role: "detail" }] };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("public gallery contract compatibility", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it.each([undefined, "", "作品说明"])("accepts optional/string alt (%s) across full list, pagination and detail", async (alt) => {
    const item = { ...album, cover: { ...media, ...(alt === undefined ? {} : { alt }) }, details: [{ ...media, role: "detail", ...(alt === undefined ? {} : { alt }) }] };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => response(String(url).includes("/existing-album") ? item : { items: [item], page: 2, pageSize: 6, total: 7 }));
    const gateway = createApiContentGateway({ apiBase: "https://api.example.test", fetcher });
    expect((await gateway.galleries.listPublic()).items[0]).toEqual(item);
    expect(await gateway.galleries.listPublic({ page: 2, pageSize: 6, category: "visual_creation" })).toMatchObject({ items: [item], total: 7 });
    expect(fetcher.mock.calls[1]?.[0]).toBe("https://api.example.test/api/v1/public/galleries?page=2&pageSize=6&category=visual_creation");
    expect(await gateway.gallery(album.slug)).toEqual(item);
    const store = useGalleryStore();
    await store.refreshPublicFromApi(gateway, { page: 2, pageSize: 6 });
    expect(store.apiError).toBeNull();
    expect(store.getPublicBySlug(album.slug)?.title).toBe(album.title);
    await store.refreshPublicDetailFromApi(gateway, album.slug);
    expect(store.apiError).toBeNull();
    expect(store.getPublicBySlug(album.slug)?.assets).toHaveLength(1);
  });

  it.each(["cover", "details"])("rejects numeric alt in %s across all three reads", async (field) => {
    const item = { ...album, ...(field === "cover" ? { cover: { ...media, alt: 123 } } : { details: [{ ...media, role: "detail", alt: 123 }] }) };
    const gateway = createApiContentGateway({ apiBase: "https://api.example.test", fetcher: vi.fn<typeof fetch>().mockImplementation(async (url) => response(String(url).includes("/existing-album") ? item : { items: [item] })) });
    await expect(gateway.galleries.listPublic()).rejects.toThrow("API_RESPONSE_CONTRACT_MISMATCH");
    await expect(gateway.galleries.listPublic({ page: 1 })).rejects.toThrow("API_RESPONSE_CONTRACT_MISMATCH");
    await expect(gateway.gallery(album.slug)).rejects.toThrow("API_RESPONSE_CONTRACT_MISMATCH");
  });

  it.each([{ ...album, title: 42 }, { ...album, cover: { ...media, url: null } }])("rejects malformed items even on the paginated path", async (item) => {
    const gateway = createApiContentGateway({ apiBase: "https://api.example.test", fetcher: vi.fn<typeof fetch>().mockResolvedValue(response({ items: [item], total: 1 })) });
    await expect(gateway.galleries.listPublic({ page: 1 })).rejects.toThrow("API_RESPONSE_CONTRACT_MISMATCH");
  });

  it("preserves HTTP failures and accepts a successful empty page", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response({ code: "UNAVAILABLE", message: "Temporarily unavailable", requestId: "gallery-read" }, 503)).mockResolvedValueOnce(response({ items: [], total: 0, page: 1, pageSize: 12 }));
    const gateway = createApiContentGateway({ apiBase: "https://api.example.test", fetcher });
    await expect(gateway.galleries.listPublic({})).rejects.toMatchObject({ status: 503, code: "UNAVAILABLE", requestId: "gallery-read" });
    expect(await gateway.galleries.listPublic({})).toMatchObject({ items: [], total: 0 });
  });
});
