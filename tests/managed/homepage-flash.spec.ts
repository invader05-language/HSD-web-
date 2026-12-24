import { expect, test, type Page } from "@playwright/test";

const time = (day: number) => `2026-08-${String(day).padStart(2, "0")}T08:00:00.000Z`;
const activity = (slug: string, title: string, publishedAt: string | null = time(1)) => ({
  slug, title, publishedAt, type: "workshop", date: "2099-09-01", time: "19:00-21:00", location: "测试场地", summary: "公开摘要", content: "公开内容", agenda: [],
  registrationEndAt: "2099-08-31T00:00:00.000Z", registrationOpen: false, available: true,
  cover: { kind: "image", role: "cover", title: "测试封面", caption: "", alt: "测试封面", aspect: "wide", sortOrder: 0, url: "/__test/cover.svg" },
});
interface FixtureState { portal: { publishedAt: string | null; entries: Array<Record<string, unknown>> }; activities: ReturnType<typeof activity>[]; portalError: boolean; activitiesError: boolean }

async function setup(page: Page, overrides: Partial<FixtureState> = {}) {
  const state: FixtureState = { portal: { publishedAt: time(4), entries: [] }, activities: [activity("news-event", "新闻中的活动")], portalError: false, activitiesError: false, ...overrides };
  await page.clock.install();
  await page.route("**/__test/cover.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#eee"/></svg>' }));
  // No business requests, including writes, reach the shared backend.
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") return route.fulfill({ status: 405, json: { code: "READ_ONLY_TEST" } });
    if (path === "/api/v1/public/portal") return route.fulfill({ status: state.portalError ? 503 : 200, json: state.portalError ? { code: "UNAVAILABLE", message: "offline" } : state.portal });
    if (path === "/api/v1/public/activities") return route.fulfill({ status: state.activitiesError ? 503 : 200, json: state.activitiesError ? { code: "UNAVAILABLE", message: "offline" } : { items: state.activities } });
    if (path === "/api/v1/public/homepage/stats") return route.fulfill({ json: { formalMembers: 0, coreMembers: 0, activeCenters: 0, publishedProjects: 0 } });
    if (path === "/api/v1/auth/session") return route.fulfill({ status: 401, json: { code: "UNAUTHENTICATED", message: "Login required" } });
    return route.fulfill({ json: { items: [] } });
  });
  return state;
}

test("all three modules feed flash with deduplication, publication ordering and live removal", async ({ page }) => {
  const state = await setup(page, { portal: { publishedAt: time(4), entries: [
    { slot: "flash", position: 1, content: { slug: "manual", title: "人工快讯", publishedAt: "2026-07-31T08:00:00.000Z" } },
    { slot: "activities", position: 1, content: activity("schedule", "近期安排活动", time(2)) },
    { slot: "activities", position: 2, content: activity("news-event", "新闻中的活动") },
    { slot: "gallery", position: 1, content: { slug: "album", title: "媒体画廊专题", publishedAt: time(3), description: "公开画廊", available: true } },
  ] } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const links = page.locator(".flash-band__items a");
  await expect(links).toHaveCount(3);
  await expect(links.nth(0)).toContainText("媒体画廊专题");
  await expect(links.nth(1)).toContainText("近期安排活动");
  await expect(links.nth(2)).toContainText("新闻中的活动");
  await expect(links.nth(0)).toHaveAttribute("href", "/gallery/album");
  await expect(links.nth(1)).toHaveAttribute("href", "/activities/schedule");
  await expect(links.nth(2)).toHaveAttribute("href", "/activities/news-event");
  await expect(page.locator(".flash-band__tag")).toHaveText(["画廊", "活动", "活动"]);
  await expect(page.locator(".flash-band time").first()).toHaveAttribute("datetime", time(3));

  state.activities[0] = activity("news-event", "重新发布后的活动", time(5));
  state.portal.entries = state.portal.entries.filter((entry) => entry.slot === "flash");
  await page.clock.fastForward(60_000);
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toContainText("重新发布后的活动");
  await expect(links.nth(1)).toContainText("人工快讯");
  await expect(page.locator(".flash-band")).not.toContainText("媒体画廊专题");
  expect(errors).toEqual([]);
});

test("old backend data keeps unknown notification dates hidden even for a future event", async ({ page }) => {
  await setup(page, { activities: [activity("future", "未来活动", null)] });
  await page.goto("/");
  await expect(page.locator(".flash-band__items a")).toHaveCount(1);
  await expect(page.locator(".flash-band__items a")).toContainText("未来活动");
  await expect(page.locator(".flash-band time")).toHaveCount(0);
  await expect(page.locator(".flash-band")).not.toContainText("暂无新消息");
});

test("partial load and stale errors preserve content, and a later successful empty response clears it", async ({ page }) => {
  const state = await setup(page, { portalError: true });
  await page.goto("/");
  await expect(page.locator(".flash-band")).toContainText("部分快讯暂时无法加载");
  await expect(page.locator(".flash-band__items a")).toHaveCount(1);
  state.portalError = false;
  await page.clock.fastForward(60_000);
  await expect(page.locator(".flash-band")).not.toContainText("部分快讯暂时无法加载");
  state.portalError = true;
  state.activitiesError = true;
  await page.clock.fastForward(60_000);
  await expect(page.locator(".flash-band")).toContainText("快讯暂时无法刷新");
  await expect(page.locator(".flash-band__items a")).toHaveCount(1);
  state.portalError = false;
  state.activitiesError = false;
  state.activities = [];
  await page.clock.fastForward(60_000);
  await expect(page.locator(".flash-band__items a")).toHaveCount(0);
  await expect(page.locator(".flash-band")).toContainText("暂无新消息");
  await expect(page.locator(".flash-band")).not.toContainText("无法刷新");
});

test("mobile keeps all messages visible and long titles do not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, { activities: [1, 2, 3].map((day) => activity(`event-${day}`, `活动${day}：${"这是一个用于检查窄屏展示和键盘访问的长标题".repeat(4)}`, time(day))) });
  await page.goto("/");
  const links = page.locator(".flash-band__items a");
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) await expect(link).toBeVisible();
  await links.nth(1).focus();
  await expect(links.nth(1)).toBeFocused();
  expect(await page.locator(".flash-band").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});
