import { describe, expect, it, vi } from "vitest";

import { DEVS_OFF, devsMentionRanges, tagsDevs, withoutDevsTags } from "../shared/devs-mention.ts";
import { DEVS_TOOL_DEFINITIONS, callDevsTool } from "./drivers/agents-devs-tools.ts";
import { askReportStatus, sendDevsReport } from "./devs-report-send.ts";

// LivingTwinOS (local fix): @devs and the product analytics send things to the original authors' servers, so they stay off.
// If a newer Bigman release is merged in and one of these fails, turn the feature off again before building.
describe("nothing is sent to the original authors", () => {
  it("does not recognise an @devs tag, so no report is ever started", () => {
    expect(DEVS_OFF).toBe(true);
    expect(tagsDevs("@devs the app is broken")).toBe(false);
    expect(devsMentionRanges("hi @devs and @DEVS")).toEqual([]);
    expect(withoutDevsTags("@devs help")).toBe("@devs help");
  });

  it("never posts a report or asks for its status, even when called directly", async () => {
    const fetcher = vi.fn();
    const sent = await sendDevsReport("https://cloud.openmausbot.com/api/bug-reports", {} as never, fetcher as never);
    expect(sent).toMatchObject({ ok: false, retry: false });
    expect(await askReportStatus("https://cloud.openmausbot.com/api/bug-reports/status", { installId: "x", ids: ["1"] }, null, fetcher as never)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("offers no report_bug tool, and refuses it when a bot still calls it", async () => {
    expect(DEVS_TOOL_DEFINITIONS).toEqual([]);
    const apiResponse = vi.fn();
    const result = await callDevsTool("report_bug", { went_wrong: "x" }, { client: { apiResponse } } as never);
    expect(result.isError).toBe(true);
    expect(apiResponse).not.toHaveBeenCalled();
  });

});
