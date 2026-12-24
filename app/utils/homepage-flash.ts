import type { PortalCatalogItem } from "../types/portal-content";

const labels = { flash: "快讯", article: "新闻", notice: "公告", activity: "活动", gallery: "画廊" } as const;
type FlashEntityType = keyof typeof labels;

export interface HomepageFlashItem extends PortalCatalogItem {
  key: string;
  label: string;
  notificationAt: string | null;
}

/** Unknown publication dates stay unknown, even when an event has a date. */
export function publicationTime(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

export function resolveHomepageFlash(input: {
  manualFlash: readonly PortalCatalogItem[];
  news: readonly PortalCatalogItem[];
  activities: readonly PortalCatalogItem[];
  gallery: readonly PortalCatalogItem[];
  limit?: number;
}): HomepageFlashItem[] {
  const candidates = [
    ...input.manualFlash.filter((item) => item.entityType === "flash"),
    ...input.news.filter((item) => ["article", "notice", "activity"].includes(item.entityType)),
    ...input.activities.filter((item) => item.entityType === "activity"),
    ...input.gallery.filter((item) => item.entityType === "gallery"),
  ];
  const byIdentity = new Map<string, HomepageFlashItem>();
  for (const item of candidates) {
    if (!item.available || !item.sourceId || !item.title.trim() || !item.to.startsWith("/") || item.to.startsWith("//")) continue;
    const key = `${item.entityType}:${item.sourceId}`;
    // An explicit null means the mapper could not find a trustworthy time.
    const notificationAt = publicationTime(item.notificationAt === undefined ? item.publishedAt : item.notificationAt);
    const previous = byIdentity.get(key);
    if (!previous || (notificationAt && (!previous.notificationAt || notificationAt > previous.notificationAt))) {
      byIdentity.set(key, { ...item, key, notificationAt, label: labels[item.entityType as FlashEntityType] });
    }
  }
  return [...byIdentity.values()]
    .sort((left, right) => {
      const timeOrder = (right.notificationAt ? Date.parse(right.notificationAt) : -Infinity)
        - (left.notificationAt ? Date.parse(left.notificationAt) : -Infinity);
      return (Number.isNaN(timeOrder) ? 0 : timeOrder) || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
    })
    .slice(0, Math.max(0, Math.trunc(input.limit ?? 3)));
}
