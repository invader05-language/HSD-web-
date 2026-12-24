import { describe, expect, it } from "vitest";
import { resolveHomepageFlash } from "../../app/utils/homepage-flash";
import { resolveHomepageUpdates } from "../../app/utils/homepage-updates";
import { projectPublicPortal } from "../../app/utils/public-homepage-portal";
import type { PortalCatalogItem } from "../../app/types/portal-content";

const item = (entityType: PortalCatalogItem["entityType"], sourceId: string, publishedAt = "2026-08-01T00:00:00.000Z"): PortalCatalogItem => ({
  entityType, sourceId, title: "同名内容", summary: "", to: `/${entityType}/${sourceId}`, publishedAt,
  eligibleSlots: [], available: true,
});
const empty = { manualFlash: [], news: [], activities: [], gallery: [] };

describe("homepage flash aggregation", () => {
  it("aggregates all displayed modules and manual flash, sorts by publication and limits to three", () => {
    const result = resolveHomepageFlash({
      manualFlash: [item("flash", "manual", "2026-08-01T00:00:00Z")],
      news: [item("article", "news", "2026-08-04T00:00:00Z")],
      activities: [item("activity", "event", "2026-08-03T00:00:00Z")],
      gallery: [item("gallery", "album", "2026-08-02T00:00:00Z")],
    });
    expect(result.map((entry) => entry.key)).toEqual(["article:news", "activity:event", "gallery:album"]);
    expect(result.map((entry) => entry.label)).toEqual(["新闻", "活动", "画廊"]);
    expect(resolveHomepageFlash({ ...empty, manualFlash: [item("flash", "manual")] })[0]?.label).toBe("快讯");
    expect(resolveHomepageFlash({ ...empty, news: [item("notice", "notice")] })[0]?.label).toBe("公告");
  });

  it("deduplicates by entity and source, keeps different entities with the same title/id, and uses a stable tie break", () => {
    const activity = item("activity", "same");
    const result = resolveHomepageFlash({ ...empty, news: [activity, item("notice", "same")], activities: [activity], gallery: [item("gallery", "same")] });
    expect(result.map((entry) => entry.key)).toEqual(["activity:same", "gallery:same", "notice:same"]);
    expect(resolveHomepageFlash({ ...empty, news: [item("notice", "b"), item("article", "a")] }).map((entry) => entry.key))
      .toEqual(["article:a", "notice:b"]);
  });

  it("prefers a duplicate's trustworthy publication time over unknown time", () => {
    const activity = item("activity", "same");
    const result = resolveHomepageFlash({ ...empty, news: [{ ...activity, notificationAt: null }], activities: [activity] });
    expect(result).toHaveLength(1);
    expect(result[0]?.notificationAt).toBe(activity.publishedAt);
  });

  it("never treats a future event, portal publication, epoch fallback or invalid value as the notification time", () => {
    const news = resolveHomepageUpdates([], [{ id: "future", slug: "future", title: "未来活动", summary: "", date: "2099-09-01", publishedAt: "" }], true);
    const projection = projectPublicPortal({ publishedAt: "2099-01-01T00:00:00Z", entries: [
      { slot: "gallery", position: 1, content: { slug: "unknown", title: "未知发布时间" } },
    ] });
    const result = resolveHomepageFlash({ ...empty, news: [...news, item("article", "real")], gallery: projection.slots.gallery });
    expect(result[0]?.key).toBe("article:real");
    expect(result.slice(1).map((entry) => entry.notificationAt)).toEqual([null, null]);
    expect(resolveHomepageFlash({ ...empty, news: [item("article", "bad", "invalid")] })[0]?.notificationAt).toBeNull();
  });

  it("retains real publication time separately from an event date", () => {
    const news = resolveHomepageUpdates([], [{ id: "event", slug: "event", title: "活动", summary: "", date: "2099-09-01", publishedAt: "2026-08-03T00:00:00Z" }], true);
    expect(resolveHomepageFlash({ ...empty, news })[0]).toMatchObject({ notificationAt: "2026-08-03T00:00:00.000Z", eventAt: "2099-09-01T00:00:00.000Z", to: "/activities/event" });
    const projection = projectPublicPortal({ publishedAt: "2099-01-01T00:00:00Z", entries: [
      { slot: "gallery", position: 1, content: { slug: "album", title: "画廊", publishedAt: "2026-08-04T00:00:00Z" } },
    ] });
    expect(resolveHomepageFlash({ ...empty, gallery: projection.slots.gallery })[0]?.notificationAt).toBe("2026-08-04T00:00:00.000Z");
  });

  it("filters unavailable, unrelated and unsafe entries and removes a source absent from all modules", () => {
    expect(resolveHomepageFlash({
      manualFlash: [item("project", "unrelated")],
      news: [{ ...item("article", "hidden"), available: false }, { ...item("article", "external"), to: "//example.com" }],
      activities: [item("resource", "wrong-type")], gallery: [],
    })).toEqual([]);
    expect(resolveHomepageFlash(empty)).toEqual([]);
    expect(resolveHomepageFlash({ ...empty, activities: [item("activity", "event")] })).toHaveLength(1);
    expect(resolveHomepageFlash({ ...empty, news: [item("activity", "event")] })).toHaveLength(1);
  });
});
