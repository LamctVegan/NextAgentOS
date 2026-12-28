// The padlet tool on a real server and a real agents proxy, against a loopback stand-in for Padlet's API.
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { request } from "../scripts/mcp-server.ts";

const KEY = "padlet_e2e_key";

it("mounts padlet once a key is saved and posts to the board with it", async () => {
  const seen: Array<{ method?: string; path?: string; key: unknown; body: any }> = [];
  const stub = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => { raw += chunk; });
    req.on("end", () => {
      seen.push({ method: req.method, path: req.url, key: req.headers["x-api-key"], body: raw ? JSON.parse(raw) : undefined });
      res.writeHead(req.method === "POST" ? 201 : 200, { "content-type": "application/vnd.api+json" });
      res.end(JSON.stringify({ data: { id: "post_e2e", attributes: { webUrl: { live: "https://padlet.com/e2e" } } } }));
    });
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const { port } = stub.address() as { port: number };
  const session = await launchVerificationServer({ ...process.env, OMB_PADLET_API_URL: `http://127.0.0.1:${port}` }, undefined, undefined, undefined, undefined, { scripted: true });
  const cli = (...args: string[]) => runControlOmb(args, { env: { OPENMAUSBOT_URL: session.info.url } }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") =>
    request(path, body === undefined ? {} : { method, body: JSON.stringify(body) }, session.info.url) as Promise<any>;
  const planPath = join(session.info.dataDir, "room-plan.json");
  try {
    const bot = (await cli("new-bot", "--name", "Dashboard")).bot;
    const turn = async (steps: Array<{ tool: string; arguments: unknown }>) => {
      writeFileSync(planPath, JSON.stringify({ [bot.id]: { steps, reply: "Done." } }));
      await cli("send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", "Update the dashboard.");
      expect((await cli("wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "30")).status).toBe("settled");
      expect(existsSync(planPath + ".evidence.jsonl")).toBe(true);
      const last = readFileSync(planPath + ".evidence.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.botId === bot.id).at(-1);
      return last.evidence as any[];
    };
    const listed = (evidence: any[]) => evidence[0].result.tools.map((tool: any) => tool.name);

    expect(listed(await turn([]))).not.toContain("padlet");
    await api("/api/config", { padlet: { key: KEY } }, "PUT");
    const config = await api("/api/config", undefined, "GET");
    expect(config.padlet).toMatchObject({ configured: true });
    expect(JSON.stringify(config)).not.toContain(KEY);

    const evidence = await turn([{ tool: "padlet", arguments: { action: "add_post", boardId: "abcdefgh12345678", subject: "Today" } }]);
    expect(listed(evidence)).toContain("padlet");
    const answer = evidence.find((entry) => entry.step).response.result;
    expect(answer.isError, answer.content[0].text).toBeFalsy();
    expect(JSON.parse(answer.content[0].text)).toEqual({ id: "post_e2e", url: "https://padlet.com/e2e" });
    expect(seen).toEqual([{ method: "POST", path: "/v1/boards/abcdefgh12345678/posts", key: KEY, body: { data: { type: "post", attributes: { content: { subject: "Today" } } } } }]);
  } finally {
    stub.close();
    await session.close();
  }
}, 120_000);
