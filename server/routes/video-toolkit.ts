import { folderRefusal, removeVideoTools, startVideoToolsInstall, videoToolsStatus } from "../video-toolkit.ts";
import { PASS, type RouteHandler } from "./table.ts";

export const videoToolkitRoutes: RouteHandler = async ({ req, res, path, method, json, readBody }) => {
  if (path === "/api/video-toolkit" && method === "GET") return json(res, 200, videoToolsStatus());
  if ((path !== "/api/video-toolkit/install" && path !== "/api/video-toolkit/remove") || method !== "POST") return PASS;
  // JSON-only, so a form posted from another local page cannot start either action.
  const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase();
  if (mediaType !== "application/json") return json(res, 415, { error: "content-type must be application/json" });
  if (path === "/api/video-toolkit/remove") {
    await removeVideoTools();
    return json(res, 200, videoToolsStatus());
  }
  const body = await readBody(req, 4096) as { dir?: unknown };
  const status = videoToolsStatus();
  if (!status.supported) return json(res, 409, { error: "Installing video tools is only available on Windows for now." });
  const dir = typeof body?.dir === "string" && body.dir.trim() ? body.dir.trim() : status.dir;
  const refusal = folderRefusal(dir);
  if (refusal) return json(res, 400, { error: refusal });
  void startVideoToolsInstall(dir);
  return json(res, 202, videoToolsStatus());
};
