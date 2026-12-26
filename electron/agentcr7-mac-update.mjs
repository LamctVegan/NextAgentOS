// LivingTwinOS: bản Mac chỉ được ký tạm (không có tài khoản nhà phát triển Apple), mà Squirrel.Mac chỉ cài bản mới khi app
// có chữ ký thật, nên app Mac không tự cập nhật được. Thay vào đó, app tự xem trang phát hành LamctVegan/NextAgentOS:
// có bản mới hơn kèm file .dmg đúng loại chip thì hỏi người dùng, bấm "Tải về" là mở link file đó trong trình duyệt.
// Chỉ chạy trên macOS, ở bản đóng gói không có app-update.yml (bản có app-update.yml đã tự cập nhật qua updater.mjs).
// Không import "electron": main.mjs đưa app/dialog/shell/net vào, để kiểm thử được bằng node --test.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAC_UPDATE_REPO = "LamctVegan/NextAgentOS";
export const MAC_RELEASES_API = `https://api.github.com/repos/${MAC_UPDATE_REPO}/releases?per_page=15`;
const FIRST_LOOK_MS = 20_000;
const LOOK_EVERY_MS = 6 * 60 * 60 * 1000;
/** "Để sau" cho một bản: một ngày sau mới hỏi lại bản đó. */
const ASK_AGAIN_MS = 24 * 60 * 60 * 1000;
/** Kiểm thử trên máy Mac dựng bản: coi như đang chạy bản này để thấy hộp thoại (không đổi gì khác). */
export const PRETEND_VERSION_ENV = "AGENTCR7_MAC_UPDATE_AS_VERSION";

function parts(version) {
  const core = String(version ?? "").trim().replace(/^v/i, "").split(/[-+]/)[0];
  if (!/^\d+(\.\d+)*$/.test(core)) return null;
  return core.split(".").map(Number);
}

/** > 0 khi a mới hơn b; null khi một trong hai không phải số phiên bản. */
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Tên file .dmg cho loại chip của máy (bản dựng đặt tên LivingTwinOS-<phiên bản>-<arm64|x64>.dmg). */
export function dmgName(version, arch) {
  return `LivingTwinOS-${version}-${arch === "arm64" ? "arm64" : "x64"}.dmg`;
}

/**
 * Bản mới nhất (đã phát hành, không phải bản nháp hay thử) mới hơn `current` VÀ đã có file .dmg đúng chip.
 * Bản Windows phát hành trước, file Mac đưa lên sau: trong lúc đó bản mới chưa có file Mac thì chưa hỏi.
 */
export function newestMacInstaller(releases, { current, arch }) {
  let best = null;
  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || release.prerelease) continue;
    const version = String(release.tag_name ?? "").replace(/^v/i, "");
    const newer = compareVersions(version, current);
    if (newer === null || newer <= 0) continue;
    const asset = (release.assets ?? []).find(a => a?.name === dmgName(version, arch) && typeof a.browser_download_url === "string");
    if (!asset || !asset.browser_download_url.startsWith(`https://github.com/${MAC_UPDATE_REPO}/releases/download/`)) continue;
    if (!best || compareVersions(version, best.version) > 0) {
      best = { version, url: asset.browser_download_url, page: String(release.html_url ?? `https://github.com/${MAC_UPDATE_REPO}/releases`) };
    }
  }
  return best;
}

export function macUpdateText(language, version, current) {
  if (String(language ?? "").toLowerCase().startsWith("vi")) {
    return {
      message: `Đã có LivingTwinOS ${version} cho máy Mac`,
      detail: `Máy đang chạy bản ${current}. Bấm "Tải về" để tải file cài.\n\nTải xong: thoát LivingTwinOS (Cmd + Q), mở file vừa tải, kéo LivingTwinOS vào Applications và chọn "Thay thế". Bot và dữ liệu vẫn giữ nguyên.`,
      download: "Tải về",
      later: "Để sau",
    };
  }
  return {
    message: `LivingTwinOS ${version} is available for Mac`,
    detail: `This Mac runs ${current}. Choose Download to get the installer.\n\nWhen it has downloaded: quit LivingTwinOS (Cmd + Q), open the file, drag LivingTwinOS to Applications and choose Replace. Your bots and data stay as they are.`,
    download: "Download",
    later: "Later",
  };
}

function askedRecord(file) {
  return {
    read: () => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } },
    write: (value) => { try { writeFileSync(`${file}.tmp`, JSON.stringify(value)); renameSync(`${file}.tmp`, file); } catch { } },
  };
}

/** Một lần xem: trả về điều đã làm ("asked", "snoozed", "none", "error: …") để ghi nhật ký và kiểm thử. */
export async function lookForMacUpdate({ current, arch, fetchJson, record, now = Date.now, ask, open }) {
  let releases;
  try { releases = await fetchJson(MAC_RELEASES_API); } catch (error) { return `error: ${error?.message ?? error}`; }
  const found = newestMacInstaller(releases, { current, arch });
  if (!found) return "none";
  const last = record.read();
  if (last?.version === found.version && typeof last.at === "number" && now() - last.at < ASK_AGAIN_MS) return "snoozed";
  record.write({ version: found.version, at: now() });
  if (await ask(found)) await open(found.url);
  return `asked ${found.version}`;
}

/** Gọi một lần lúc mở app (main.mjs, ngay sau startUpdater). Không làm gì ngoài macOS hay ở bản tự cập nhật được. */
export function startMacUpdateNotice({ app, dialog, shell, net, language = () => "en", window = () => null, log = () => {}, env = process.env, platform = process.platform }) {
  if (platform !== "darwin" || !app.isPackaged) return false;
  if (existsSync(join(process.resourcesPath, "app-update.yml"))) return false;
  const current = parts(env[PRETEND_VERSION_ENV]) ? String(env[PRETEND_VERSION_ENV]).replace(/^v/i, "") : app.getVersion();
  const record = askedRecord(join(app.getPath("userData"), "agentcr7-mac-update.json"));
  const fetchJson = async (url) => {
    const response = await net.fetch(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "LivingTwinOS" } });
    if (!response.ok) throw new Error(`GitHub ${response.status}`);
    return response.json();
  };
  let asking = false;
  const ask = async (found) => {
    const text = macUpdateText(language(), found.version, current);
    const parent = window();
    const options = { type: "info", buttons: [text.download, text.later], defaultId: 0, cancelId: 1, message: text.message, detail: text.detail };
    const { response } = parent && !parent.isDestroyed?.() ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    return response === 0;
  };
  const look = async () => {
    if (asking) return;
    asking = true;
    try {
      const outcome = await lookForMacUpdate({ current, arch: process.arch, fetchJson, record, ask, open: url => shell.openExternal(url) });
      log(`[mac-update] ${outcome} (current ${current}, ${process.arch})`);
    } catch (error) {
      log(`[mac-update] failed: ${error?.message ?? error}`);
    } finally {
      asking = false;
    }
  };
  setTimeout(() => void look(), FIRST_LOOK_MS).unref?.();
  setInterval(() => void look(), LOOK_EVERY_MS).unref?.();
  return true;
}
