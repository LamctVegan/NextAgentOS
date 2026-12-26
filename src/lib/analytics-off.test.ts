import { describe, expect, it } from "vitest";

import { ANALYTICS_OFF, analyticsEnabled, initAnalytics, setAnalyticsEnabled, track } from "./analytics.ts";

// LivingTwinOS (local fix): the product analytics (PostHog) send to the original authors, so they stay off.
// Kept in src/ (not server/) because analytics.ts is UI code. See also server/devs-off.test.ts.
describe("product analytics stay off", () => {
  it("keeps the product analytics off whatever is saved or asked", async () => {
    expect(ANALYTICS_OFF).toBe(true);
    setAnalyticsEnabled(true);
    expect(analyticsEnabled()).toBe(false);
    await initAnalytics();
    expect(() => track("anything", { a: 1 })).not.toThrow();
  });
});
