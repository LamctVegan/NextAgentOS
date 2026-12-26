// LivingTwinOS: canh những chỗ phải giữ trước khi đưa mã lên GitHub (04/12/2026). Hỏng test này = có ai bật lại.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("LivingTwinOS: sạch để phát hành", () => {
  it("không có thư mục enterprise/ (giấy phép riêng cấm phát tán)", () => {
    expect(existsSync(join(ROOT, "enterprise"))).toBe(false);
  });

  it("máy chủ mặc định không kéo thông báo và bảng mô hình từ GitHub của tác giả gốc", () => {
    const index = read("server/index.ts");
    expect(index).toContain('process.env.OMB_DISABLE_ANNOUNCEMENTS ??= "1";');
    expect(index).toContain('process.env.OMB_DISABLE_MODEL_MANIFEST_FETCH ??= "1";');
  });

  it("không còn khóa PostHog của tác giả gốc hay khóa Supabase của Bigman", () => {
    expect(read("src/lib/analytics.ts")).not.toMatch(/phc_[A-Za-z0-9]{20,}/);
    expect(read("electron/agentcr7-cloud-account.mjs")).not.toMatch(/sb_publishable_|supabase\.co"/);
    expect(read("electron/agentcr7-cloud-account.mjs")).not.toContain("bigmanbot.com");
  });

  it("tự cập nhật và đường dẫn chỉ trỏ về kho của đại ka (LamctVegan/NextAgentOS), không về Bigman hay tác giả gốc", () => {
    const builder = read("electron-builder.yml").replace(/\r\n/g, "\n");
    expect(builder).toMatch(/^publish:\n  provider: github\n  owner: LamctVegan\n  repo: NextAgentOS\n/m);
    expect(builder).not.toMatch(/phannho1232|BigmanBot|owner: milind/);
    expect(read("src/lib/app-links.ts")).toContain('APP_REPOSITORY = "https://github.com/LamctVegan/NextAgentOS"');
    expect(read("server/update-check.ts")).toContain('UPDATE_REPO: string | null = "LamctVegan/NextAgentOS"');
  });
});
