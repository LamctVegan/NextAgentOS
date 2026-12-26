import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  REFUSED_TOKEN_TTL_MS,
  antigravityProfileAuthenticated,
  noteAntigravitySignInRequired,
  noteAntigravitySignedIn,
  type AntigravityProfile,
} from "./antigravity-acp.ts";

// LivingTwinOS (local fix): a refused token is remembered for a short while only, so an account that is signed in all along is
// not held "signed out" by a refresh that failed for a moment.
describe("Antigravity token refusal", () => {
  let directory: string;
  let profile: AntigravityProfile;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "agy-token-"));
    profile = { directory, tokenPath: join(directory, "acp_token.json"), environment: {} } as AntigravityProfile;
    writeFileSync(profile.tokenPath, JSON.stringify({ refresh_token: "x" }));
  });
  afterEach(() => {
    vi.useRealTimers();
    noteAntigravitySignedIn(profile.tokenPath);
    rmSync(directory, { recursive: true, force: true });
  });

  it("holds a refused token as signed out, then tries it again after the refusal's time", async () => {
    expect(await antigravityProfileAuthenticated(profile)).toBe(true);
    noteAntigravitySignInRequired(profile.tokenPath);
    expect(await antigravityProfileAuthenticated(profile)).toBe(false);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + REFUSED_TOKEN_TTL_MS + 1_000);
    expect(await antigravityProfileAuthenticated(profile)).toBe(true);
  });

  it("is signed out for good when there is no token file at all", async () => {
    rmSync(profile.tokenPath);
    expect(await antigravityProfileAuthenticated(profile)).toBe(false);
  });
});
