// The video tools a video skill runs (FFmpeg, Python with its libraries, a Whisper model), installed on request into
// one folder the person chooses, leaving the computer's own Python and PATH alone.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm, rmdir, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { ImageSlotConfig } from "../shared/image-generation.ts";
import { DATA_DIR, stripControlPlaneEnv } from "./config.ts";
import { registerFallbackPathDir, resetPathCache } from "./env-path.ts";
import { extractZip } from "./zip-archive.ts";

export type VideoToolsStep = "uv" | "ffmpeg" | "python" | "packages" | "model" | "check";

export interface VideoToolsStatus {
  supported: boolean;
  installed: boolean;
  installing: boolean;
  /** Something an install put on disk, finished or not, can be removed. */
  removable: boolean;
  removing: boolean;
  dir: string;
  step?: VideoToolsStep;
  error?: string;
}

const UV = {
  url: "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip",
  sha256: "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
};
const FFMPEG = {
  url: "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build.zip",
  sha256: "f9a83be8f97b8989a223a15e4af234accd0842bacf7c126af5a3aae759785e48",
  root: "ffmpeg-9.1-full_build",
};
const PYTHON_VERSION = "3.12";
// opencv 5 ships without the Haar face model the video checks load; 4.10 needs numpy below 2.3.
// faster-whisper 1.2.1 passes av.open an argument that av 19 removed.
// yt-dlp stays unpinned: an old release stops working when a video site changes.
export const PYTHON_PACKAGES = [
  "numpy==2.2.6", "opencv-python-headless==4.10.0.84", "faster-whisper==1.2.1", "av==18.1.1", "edge-tts==7.4.3",
  "pillow==13.0.0", "scipy==1.18.1", "playwright==1.66.1", "rembg[cpu]==2.0.69", "yt-dlp",
];
const WHISPER_MODELS = ["small", "large-v3-turbo"];
const REQUIRED_BYTES = 5e9;
const STEP_TIMEOUT_MS = 40 * 60_000;

interface Record_ { dir: string; hubCache: string | null; u2netHome: string | null; ready: boolean }

export interface VideoToolsDeps {
  dataDir: string;
  platform: string;
  env: NodeJS.ProcessEnv;
  download(url: string, sha256: string, destination: string): Promise<void>;
  extract(archive: string, into: string): Promise<void>;
  run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void>;
  freeBytes(dir: string): Promise<number>;
}

async function download(url: string, sha256: string, destination: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(STEP_TIMEOUT_MS) });
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}). Check the internet connection and try again.`);
  const hash = createHash("sha256");
  const meter = new Transform({ transform(chunk, _encoding, done) { hash.update(chunk); done(null, chunk); } });
  await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), meter, createWriteStream(destination));
  if (hash.digest("hex") !== sha256) throw new Error("A download failed its safety check, so it was not installed.");
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((done, fail) => {
    execFile(command, args, { env, timeout: STEP_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, _stdout, stderr) => {
      if (!error) return done();
      const tail = String(stderr).trim().split(/\r?\n/).slice(-3).join(" ");
      fail(new Error(tail || error.message));
    });
  });
}

const REAL: VideoToolsDeps = {
  dataDir: DATA_DIR,
  platform: `${process.platform}-${process.arch}`,
  env: process.env,
  download,
  extract: (archive, into) => extractZip(archive, into, { maxEntries: 10_000 }),
  run,
  freeBytes: async (dir) => {
    const info = await statfs(dir);
    return info.bavail * info.bsize;
  },
};

const recordPath = (deps: VideoToolsDeps) => join(deps.dataDir, "video-toolkit.json");
const ffmpegBin = (dir: string) => join(dir, FFMPEG.root, "bin");
const venvPython = (dir: string) => join(dir, "venv", "Scripts", "python.exe");

function readRecord(deps: VideoToolsDeps): Record_ | null {
  try {
    const value = JSON.parse(readFileSync(recordPath(deps), "utf8")) as Partial<Record_>;
    if (typeof value.dir !== "string") return null;
    return { dir: value.dir, hubCache: typeof value.hubCache === "string" ? value.hubCache : null, u2netHome: typeof value.u2netHome === "string" ? value.u2netHome : null, ready: value.ready !== false };
  } catch {
    return null;
  }
}

const writeRecord = (deps: VideoToolsDeps, record: Record_) => writeFileSync(recordPath(deps), `${JSON.stringify(record)}\n`);

// Every folder an install creates: removal touches these and nothing else the chosen folder may hold.
const OWNED = ["uv", FFMPEG.root, "python", "venv", "uv-cache", "whisper", "u2net"];

const present = (record: Record_) => record.ready && existsSync(venvPython(record.dir)) && existsSync(join(ffmpegBin(record.dir), "ffmpeg.exe"));

/** The Hugging Face cache this computer already uses, when a faster-whisper model is in it: reused, never copied. */
export function existingWhisperCache(env: NodeJS.ProcessEnv, home = homedir()): string | null {
  const hub = env.HF_HUB_CACHE || join(env.HF_HOME || join(home, ".cache", "huggingface"), "hub");
  try {
    return readdirSync(hub).some((name) => name.startsWith("models--") && name.includes("faster-whisper")) ? hub : null;
  } catch {
    return null;
  }
}

/** The folder holding rembg's background-removal model, when this computer already has it. */
export function existingRembgHome(env: NodeJS.ProcessEnv, home = homedir()): string | null {
  const folder = env.U2NET_HOME || join(home, ".u2net");
  return existsSync(join(folder, "u2net.onnx")) ? folder : null;
}

/** A model folder the app made itself is the app's to keep managing, not one the computer "already had". */
function outside(dir: string, folder: string | null): string | null {
  if (!folder) return null;
  const path = relative(dir, folder);
  return path.startsWith("..") || isAbsolute(path) ? folder : null;
}

let installing: Promise<void> | null = null;
let removing = false;
let step: VideoToolsStep | undefined;
let failure: string | undefined;

export function videoToolsStatus(deps: VideoToolsDeps = REAL): VideoToolsStatus {
  const record = readRecord(deps);
  return {
    supported: deps.platform === "win32-x64",
    installed: !installing && record !== null && present(record),
    installing: installing !== null,
    removable: !installing && record !== null,
    removing,
    dir: record?.dir ?? join(deps.dataDir, "tools", "video"),
    ...(installing && step ? { step } : {}),
    ...(failure ? { error: failure } : {}),
  };
}

/** Lets bots started from now on find the installed tools. */
export function applyVideoTools(deps: VideoToolsDeps = REAL): void {
  const record = readRecord(deps);
  if (!record || !present(record)) return;
  registerFallbackPathDir(ffmpegBin(record.dir));
  if (record.hubCache) deps.env.HF_HUB_CACHE = record.hubCache;
  if (record.u2netHome) deps.env.U2NET_HOME = record.u2netHome;
}

function videoPictureRule({ provider, model }: ImageSlotConfig): string {
  return provider === "aellm" && model === "gpt-image-2.6"
    ? " When making a video, create and change its pictures only with generate_image and edit_image, with at most 4 reference pictures."
    : " When making a video, its pictures must come from aellm GPT-Image-2.6: ask the person to choose that image provider in Settings before making any.";
}

export function videoToolsPrompt(images: ImageSlotConfig, deps: VideoToolsDeps = REAL): string {
  const record = readRecord(deps);
  if (!record || !present(record)) return "";
  return ` Video tools are installed on this computer. Run video scripts, and anything that needs numpy, opencv, faster-whisper, edge-tts, Pillow, scipy, playwright, rembg or yt-dlp, with "${venvPython(record.dir)}" instead of "python". ffmpeg and ffprobe are in "${ffmpegBin(record.dir)}".${videoPictureRule(images)}`;
}

/** Why the folder cannot hold the tools, or null. An app update replaces the program folder and all in it. */
export function folderRefusal(dir: string, programDir = dirname(process.execPath)): string | null {
  if (!isAbsolute(dir)) return "Choose a full folder path, such as E:\\LivingTwinOS-Tools.";
  const inside = relative(resolve(programDir), resolve(dir));
  if (!inside.startsWith("..") && !isAbsolute(inside)) return "Choose a folder outside the app's own folder: an update would delete it.";
  return null;
}

async function install(dir: string, deps: VideoToolsDeps): Promise<void> {
  mkdirSync(dir, { recursive: true });
  if (await deps.freeBytes(dir) < REQUIRED_BYTES) throw new Error("This drive needs at least 5 GB free.");
  const fetched = async (asset: { url: string; sha256: string }, name: string, into: string) => {
    const archive = join(dir, name);
    try {
      await deps.download(asset.url, asset.sha256, archive);
      await deps.extract(archive, into);
    } finally {
      await rm(archive, { force: true });
    }
  };

  // A second folder would orphan the first one's tools and models, with no way left to remove them.
  const earlier = readRecord(deps);
  if (earlier && earlier.dir !== dir && existsSync(earlier.dir)) {
    throw new Error(`The video tools are already in ${earlier.dir}. Remove them first, then install into another folder.`);
  }
  // Refused before anything is written: a later removal deletes these folders.
  if (readRecord(deps)?.dir !== dir && OWNED.some((name) => existsSync(join(dir, name)))) {
    throw new Error("This folder already has files with the same names as the video tools. Choose an empty folder.");
  }
  writeRecord(deps, { dir, hubCache: null, u2netHome: null, ready: false });

  step = "uv";
  const uvDir = join(dir, "uv");
  const uv = join(uvDir, "uv.exe");
  await rm(uvDir, { recursive: true, force: true });
  mkdirSync(uvDir);
  await fetched(UV, "uv.zip", uvDir);

  step = "ffmpeg";
  await rm(join(dir, FFMPEG.root), { recursive: true, force: true });
  await fetched(FFMPEG, "ffmpeg.zip", dir);

  const reused = outside(dir, existingWhisperCache(deps.env));
  const hubCache = reused ?? join(dir, "whisper");
  const reusedRembg = outside(dir, existingRembgHome(deps.env));
  const u2netHome = reusedRembg ?? join(dir, "u2net");
  const env: NodeJS.ProcessEnv = {
    ...deps.env,
    UV_PYTHON_INSTALL_DIR: join(dir, "python"),
    UV_PYTHON_PREFERENCE: "only-managed",
    UV_CACHE_DIR: join(dir, "uv-cache"),
    UV_LINK_MODE: "copy",
    HF_HUB_CACHE: hubCache,
    U2NET_HOME: u2netHome,
  };
  stripControlPlaneEnv(env);

  step = "python";
  await rm(join(dir, "venv"), { recursive: true, force: true });
  await deps.run(uv, ["venv", "--python", PYTHON_VERSION, join(dir, "venv")], env);

  step = "packages";
  await deps.run(uv, ["pip", "install", "--python", venvPython(dir), ...PYTHON_PACKAGES], env);
  await rm(join(dir, "uv-cache"), { recursive: true, force: true });

  if (!reused) {
    step = "model";
    for (const model of WHISPER_MODELS) {
      await deps.run(venvPython(dir), ["-c", "import sys; from faster_whisper import download_model; download_model(sys.argv[1])", model], env);
    }
  }

  if (!reusedRembg) {
    step = "model";
    await deps.run(venvPython(dir), ["-c", "from rembg import new_session; new_session('u2net')"], env);
  }

  step = "check";
  await deps.run(venvPython(dir), ["-c", "import cv2, edge_tts, faster_whisper, numpy, PIL, playwright, rembg, scipy, yt_dlp"], env);
  await deps.run(join(ffmpegBin(dir), "ffmpeg.exe"), ["-version"], env);

  writeRecord(deps, { dir, hubCache: reused ? null : hubCache, u2netHome: reusedRembg ? null : u2netHome, ready: true });
  applyVideoTools(deps);
}

/** Starts an install unless one is running, and returns at once; `done` settles when it ends and never rejects. */
export function startVideoToolsInstall(dir: string, deps: VideoToolsDeps = REAL): { done: Promise<void> } {
  if (!installing && !removing) {
    failure = undefined;
    step = undefined;
    installing = install(resolve(dir), deps)
      .catch((error: unknown) => { failure = error instanceof Error ? error.message : String(error); })
      .finally(() => { installing = null; });
  }
  return { done: installing ?? Promise.resolve() };
}

/** Deletes what an install created. A Whisper model that was on this computer before is left where it is. */
export async function removeVideoTools(deps: VideoToolsDeps = REAL): Promise<void> {
  const record = readRecord(deps);
  if (!record || installing || removing) return;
  removing = true;
  failure = undefined;
  try {
    for (const name of OWNED) await rm(join(record.dir, name), { recursive: true, force: true, maxRetries: 3 });
    await rm(recordPath(deps), { force: true });
    if (record.hubCache && deps.env.HF_HUB_CACHE === record.hubCache) delete deps.env.HF_HUB_CACHE;
    if (record.u2netHome && deps.env.U2NET_HOME === record.u2netHome) delete deps.env.U2NET_HOME;
    resetPathCache();
    // The chosen folder goes only when nothing else is in it.
    await rmdir(record.dir).catch(() => {});
  } catch (error) {
    failure = `Some files are still in use. Wait for bots to finish, then try again. (${error instanceof Error ? error.message : String(error)})`;
  } finally {
    removing = false;
  }
}
