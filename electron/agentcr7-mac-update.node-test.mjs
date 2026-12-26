// LivingTwinOS: báo "Có bản mới" cho app Mac (không tự cập nhật được vì chưa có chữ ký Apple).
import assert from "node:assert/strict";
import test from "node:test";

import { compareVersions, dmgName, lookForMacUpdate, MAC_RELEASES_API, MAC_UPDATE_REPO, macUpdateText, newestMacInstaller } from "./agentcr7-mac-update.mjs";

const asset = (name, repo = MAC_UPDATE_REPO, tag = "v0") => ({ name, browser_download_url: `https://github.com/${repo}/releases/download/${tag}/${name}` });
const release = (tag, names, extra = {}) => ({ tag_name: tag, html_url: `https://github.com/${MAC_UPDATE_REPO}/releases/tag/${tag}`, assets: names.map(n => asset(n, MAC_UPDATE_REPO, tag)), ...extra });

test("chỉ hỏi kho của đại ka (LamctVegan/NextAgentOS)", () => {
  assert.equal(MAC_UPDATE_REPO, "LamctVegan/NextAgentOS");
  assert.ok(MAC_RELEASES_API.startsWith("https://api.github.com/repos/LamctVegan/NextAgentOS/releases"));
});

test("so phiên bản theo số, không theo chữ", () => {
  assert.ok(compareVersions("1.1.10", "1.1.9") > 0);
  assert.ok(compareVersions("v1.2.0", "1.1.9") > 0);
  assert.equal(compareVersions("1.1.2", "1.1.2"), 0);
  assert.ok(compareVersions("1.1.2", "1.1.3") < 0);
  assert.equal(compareVersions("abc", "1.0.0"), null);
});

test("chọn bản mới nhất đã có file .dmg đúng chip", () => {
  const releases = [
    release("v1.1.4", ["LivingTwinOS-1.1.4-setup.exe", "latest.yml"]),
    release("v1.1.3", ["LivingTwinOS-1.1.3-setup.exe", dmgName("1.1.3", "arm64"), dmgName("1.1.3", "x64")]),
    release("v1.1.2", [dmgName("1.1.2", "arm64"), dmgName("1.1.2", "x64")]),
  ];
  assert.deepEqual(newestMacInstaller(releases, { current: "1.1.2", arch: "arm64" }), {
    version: "1.1.3",
    url: "https://github.com/LamctVegan/NextAgentOS/releases/download/v1.1.3/LivingTwinOS-1.1.3-arm64.dmg",
    page: "https://github.com/LamctVegan/NextAgentOS/releases/tag/v1.1.3",
  });
  assert.equal(newestMacInstaller(releases, { current: "1.1.2", arch: "x64" }).url.endsWith("LivingTwinOS-1.1.3-x64.dmg"), true);
  assert.equal(newestMacInstaller(releases, { current: "1.1.3", arch: "arm64" }), null, "bản 1.1.4 chưa có file Mac");
});

test("bỏ qua bản nháp, bản thử và file trỏ ra ngoài kho", () => {
  const releases = [
    release("v2.0.0", [dmgName("2.0.0", "arm64")], { draft: true }),
    release("v1.9.0", [dmgName("1.9.0", "arm64")], { prerelease: true }),
    { tag_name: "v1.8.0", assets: [asset(dmgName("1.8.0", "arm64"), "someone/else", "v1.8.0")] },
  ];
  assert.equal(newestMacInstaller(releases, { current: "1.0.0", arch: "arm64" }), null);
  assert.equal(newestMacInstaller(null, { current: "1.0.0", arch: "arm64" }), null);
});

test("hỏi một lần mỗi ngày cho mỗi bản, bấm Tải về thì mở link file", async () => {
  let saved = null;
  const record = { read: () => saved, write: v => { saved = v; } };
  const releases = [release("v1.1.3", [dmgName("1.1.3", "arm64")])];
  const opened = [];
  let clock = 1_000;
  const run = (answer) => lookForMacUpdate({ current: "1.1.2", arch: "arm64", fetchJson: async () => releases, record, now: () => clock, ask: async () => answer, open: async url => opened.push(url) });
  assert.equal(await run(true), "asked 1.1.3");
  assert.deepEqual(opened, ["https://github.com/LamctVegan/NextAgentOS/releases/download/v1.1.3/LivingTwinOS-1.1.3-arm64.dmg"]);
  clock += 60 * 60 * 1000;
  assert.equal(await run(false), "snoozed");
  clock += 24 * 60 * 60 * 1000;
  assert.equal(await run(false), "asked 1.1.3");
  assert.equal(opened.length, 1);
  assert.match(await lookForMacUpdate({ current: "1.1.2", arch: "arm64", fetchJson: async () => { throw new Error("offline"); }, record, ask: async () => true, open: async () => {} }), /^error: offline/);
});

test("lời nhắn tiếng Việt khi app đang dùng tiếng Việt, còn lại tiếng Anh", () => {
  assert.equal(macUpdateText("vi", "1.1.3", "1.1.2").download, "Tải về");
  assert.match(macUpdateText("vi", "1.1.3", "1.1.2").message, /1\.1\.3/);
  assert.equal(macUpdateText("en", "1.1.3", "1.1.2").download, "Download");
  assert.equal(macUpdateText(null, "1.1.3", "1.1.2").later, "Later");
});
