import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useActivitiesStore } from "../../app/stores/activities";

describe("public activity refresh for homepage", () => {
  beforeEach(() => { localStorage.clear(); setActivePinia(createPinia()); });

  it("preserves successful public data while refreshing and after failure; retries replace it and clear errors", async () => {
    const store = useActivitiesStore();
    const listPublic = vi.fn().mockResolvedValue({ items: [{ slug: "event", title: "Published", date: "2099-09-01", publishedAt: "2026-08-03T00:00:00Z", available: true }] });
    const gateway = { activities: { listPublic } };
    expect(await store.refreshPublicFromApi(gateway)).toBe(true);
    expect(store.getPublicActivities()[0]?.publishedAt).toBe("2026-08-03T00:00:00Z");
    let reject!: (error: Error) => void;
    listPublic.mockImplementationOnce(() => new Promise((_, rejectRequest) => { reject = rejectRequest; }));
    const refreshing = store.refreshPublicFromApi(gateway);
    expect(store.getPublicActivities()[0]?.title).toBe("Published");
    reject(new Error("offline"));
    await refreshing;
    expect(store.getPublicActivities()[0]?.title).toBe("Published");
    expect(store.apiError?.message).toBe("offline");
    listPublic.mockResolvedValueOnce({ items: [] });
    await store.refreshPublicFromApi(gateway);
    expect(store.getPublicActivities()).toEqual([]);
    expect(store.apiError).toBeNull();
  });
});
