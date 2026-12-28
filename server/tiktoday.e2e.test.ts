// The tiktok_shop tool on a real server and a real agents proxy, against a loopback stand-in for TikToday.
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { request } from "../scripts/mcp-server.ts";

const KEY = "ttk_live_e2e";

it("mounts tiktok_shop once a key is saved and reads orders with it", async () => {
  const seen: Array<{ method?: string; path?: string; key: unknown; body: any }> = [];
  const stub = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => { raw += chunk; });
    req.on("end", () => {
      seen.push({ method: req.method, path: req.url, key: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ code: "OK", data: { next_page_token: "", orders: [{ id: "1", status: "COMPLETED", payment: { total_amount: "99000", currency: "VND" } }] } }));
    });
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const { port } = stub.address() as { port: number };
  const session = await launchVerificationServer({ ...process.env, OMB_TIKTODAY_API_URL: `http://127.0.0.1:${port}` }, undefined, undefined, undefined, undefined, { scripted: true });
  const cli = (...args: string[]) => runControlOmb(args, { env: { OPENMAUSBOT_URL: session.info.url } }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") =>
    request(path, body === undefined ? {} : { method, body: JSON.stringify(body) }, session.info.url) as Promise<any>;
  const planPath = join(session.info.dataDir, "room-plan.json");
  try {
    const bot = (await cli("new-bot", "--name", "Orders")).bot;
    const turn = async (steps: Array<{ tool: string; arguments: unknown }>) => {
      writeFileSync(planPath, JSON.stringify({ [bot.id]: { steps, reply: "Done." } }));
      await cli("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", "Total the orders.");
      expect((await cli("wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "30")).status).toBe("settled");
      expect(existsSync(planPath + ".evidence.jsonl")).toBe(true);
      const last = readFileSync(planPath + ".evidence.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.botId === bot.id).at(-1);
      return last.evidence as any[];
    };
    const listed = (evidence: any[]) => evidence[0].result.tools.map((tool: any) => tool.name);

    expect(listed(await turn([]))).not.toContain("tiktok_shop");
    await api("/api/config", { tiktoday: { key: KEY } }, "PUT");
    const config = await api("/api/config", undefined, "GET");
    expect(config.tiktoday).toMatchObject({ configured: true });
    expect(JSON.stringify(config)).not.toContain(KEY);

    const evidence = await turn([{ tool: "tiktok_shop", arguments: { action: "order_totals", shopId: "7", from: "2026-12-01", to: "2026-12-01" } }]);
    expect(listed(evidence)).toContain("tiktok_shop");
    const answer = evidence.find((entry) => entry.step).response.result;
    expect(answer.isError, answer.content[0].text).toBeFalsy();
    expect(JSON.parse(answer.content[0].text)).toMatchObject({ paidAndNotCancelled: { orders: 1, orderValue: 99000 } });
    expect(seen).toMatchObject([{ method: "POST", path: "/shop/v1/shops/7/orders/search?page_size=100", key: `Bearer ${KEY}` }]);
  } finally {
    stub.close();
    await session.close();
  }
}, 120_000);
