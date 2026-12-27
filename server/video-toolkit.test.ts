import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { applyVideoTools, folderRefusal, removeVideoTools, startVideoToolsInstall, videoToolsPrompt, videoToolsStatus, type VideoToolsDeps } from "./video-toolkit.ts";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "video-tools-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const touch = (path: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, ""); };

function fake(overrides: Partial<VideoToolsDeps> = {}) {
  const ran: string[][] = [];
  const dir = join(root, "tools");
  const deps: VideoToolsDeps = {
    dataDir: root,
    platform: "win32-x64",
    env: { HF_HUB_CACHE: join(root, "hub"), U2NET_HOME: join(root, "u2net-home") },
    download: async (_url, _sha, destination) => touch(destination),
    extract: async (archive, into) => {
      if (archive.endsWith("ffmpeg.zip")) touch(join(into, "ffmpeg-9.1-full_build", "bin", "ffmpeg.exe"));
    },
    run: async (_command, args) => {
      ran.push(args);
      if (args[0] === "venv") touch(join(dir, "venv", "Scripts", "python.exe"));
    },
    freeBytes: async () => 10e9,
    ...overrides,
  };
  return { deps, dir, ran };
}

const AELLM = { provider: "aellm", model: "gpt-image-2.6" } as const;
const modelRuns = (ran: string[][]) => ran.filter((args) => args[1]?.includes("download_model"));

describe("video tools", () => {
  it("installs into the chosen folder and tells bots which Python to use", async () => {
    const { deps, dir, ran } = fake();
    await startVideoToolsInstall(dir, deps).done;
    expect(videoToolsStatus(deps)).toMatchObject({ installed: true, installing: false, dir });
    expect(modelRuns(ran)).toHaveLength(2);
    expect(deps.env.HF_HUB_CACHE).toBe(join(dir, "whisper"));
    expect(videoToolsPrompt(AELLM, deps)).toContain(join(dir, "venv", "Scripts", "python.exe"));
    expect(videoToolsPrompt(AELLM, deps)).toContain("at most 4 reference pictures");
    expect(videoToolsPrompt({ provider: "gensuite", model: "muse-image" }, deps)).toContain("ask the person");
  });

  it("downloads no model when the computer already has one", async () => {
    mkdirSync(join(root, "hub", "models--Systran--faster-whisper-small"), { recursive: true });
    const { deps, dir, ran } = fake();
    await startVideoToolsInstall(dir, deps).done;
    expect(modelRuns(ran)).toHaveLength(0);
    expect(deps.env.HF_HUB_CACHE).toBe(join(root, "hub"));
  });

  it("reports a failed step and stays uninstalled", async () => {
    const { deps, dir } = fake({ download: async () => { throw new Error("offline"); } });
    await startVideoToolsInstall(dir, deps).done;
    expect(videoToolsStatus(deps)).toMatchObject({ installed: false, error: "offline" });
    expect(videoToolsPrompt(AELLM, deps)).toBe("");
  });

  it("refuses a full drive", async () => {
    const { deps, dir } = fake({ freeBytes: async () => 1e9 });
    await startVideoToolsInstall(dir, deps).done;
    expect(videoToolsStatus(deps).error).toContain("5 GB");
  });

  it("removes what it installed and keeps the person's own files", async () => {
    const { deps, dir } = fake();
    touch(join(dir, "ghi-chu.txt"));
    await startVideoToolsInstall(dir, deps).done;
    await removeVideoTools(deps);
    expect(videoToolsStatus(deps)).toMatchObject({ installed: false, removable: false });
    expect(existsSync(join(dir, "venv"))).toBe(false);
    expect(existsSync(join(dir, "ghi-chu.txt"))).toBe(true);
    expect(deps.env.HF_HUB_CACHE).toBeUndefined();
    expect(videoToolsPrompt(AELLM, deps)).toBe("");
  });

  it("keeps a model the computer already had", async () => {
    const model = join(root, "hub", "models--Systran--faster-whisper-small");
    mkdirSync(model, { recursive: true });
    const { deps, dir } = fake();
    await startVideoToolsInstall(dir, deps).done;
    await removeVideoTools(deps);
    expect(existsSync(model)).toBe(true);
  });

  it("refuses a folder that already holds a venv of the person's own", async () => {
    const { deps, dir } = fake();
    touch(join(dir, "venv", "mine.txt"));
    await startVideoToolsInstall(dir, deps).done;
    expect(videoToolsStatus(deps)).toMatchObject({ installed: false, removable: false });
    expect(existsSync(join(dir, "venv", "mine.txt"))).toBe(true);
  });

  it("keeps managing its own models when installed again", async () => {
    const { deps, dir } = fake();
    await startVideoToolsInstall(dir, deps).done;
    mkdirSync(join(dir, "whisper", "models--Systran--faster-whisper-small"), { recursive: true });
    touch(join(dir, "u2net", "u2net.onnx"));
    await startVideoToolsInstall(dir, deps).done;
    delete deps.env.HF_HUB_CACHE;
    delete deps.env.U2NET_HOME;
    applyVideoTools(deps);
    expect(deps.env.HF_HUB_CACHE).toBe(join(dir, "whisper"));
    expect(deps.env.U2NET_HOME).toBe(join(dir, "u2net"));
  });

  it("installs into a second folder only after the first is removed", async () => {
    const { deps, dir } = fake();
    await startVideoToolsInstall(dir, deps).done;
    await startVideoToolsInstall(join(root, "other"), deps).done;
    expect(videoToolsStatus(deps)).toMatchObject({ installed: true, dir });
    expect(videoToolsStatus(deps).error).toContain("Remove them first");
  });

  it("refuses a relative folder and the app's own folder", () => {
    expect(folderRefusal("tools", root)).not.toBeNull();
    expect(folderRefusal(join(root, "tools"), root)).not.toBeNull();
    expect(folderRefusal(join(root, "..", "elsewhere"), root)).toBeNull();
  });
});
