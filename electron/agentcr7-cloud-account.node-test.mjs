import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AGENTCR7_SUPABASE_URL,
  AGENTCR7_WEB_ORIGIN,
  agentcr7CloudTarget,
  createLivingTwinOSCloudAccountClient,
} from "./agentcr7-cloud-account.mjs";
import { createCloudAccounts } from "./cloud-accounts.mjs";

function createMemoryStore(initial = null) {
  let value = initial;
  return {
    read: async () => value,
    write: async next => {
      value = next;
    },
  };
}

describe("agentcr7-cloud-account", () => {
  it("uses separate store files and agentcr7.invalid origin so legacy OpenMausBot sessions are ignored", () => {
    const target = agentcr7CloudTarget();
    assert.equal(target.origin, "https://agentcr7.invalid");
    assert.equal(target.file, "agentcr7-cloud-account.bin");
    assert.equal(target.saved, "agentcr7-cloud-accounts.bin");
  });

  it("signs in with email and password, loads subscription and cloud_servers, and mints pairing codes", async () => {
    const store = createMemoryStore();
    const openedUrls = [];
    const states = [];

    const mockFetch = async (url, init = {}) => {
      const href = String(url);
      if (href === `${AGENTCR7_SUPABASE_URL}/auth/v1/token?grant_type=password`) {
        const body = JSON.parse(init.body);
        if (body.password !== "correct-pass") {
          return new Response(JSON.stringify({ error: "invalid_grant", error_code: "invalid_credentials" }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            access_token: "jwt_access_123",
            refresh_token: "jwt_refresh_123",
            expires_in: 3600,
            user: { id: "user_uuid_12345678", email: body.email },
          }),
          { status: 200 },
        );
      }
      if (href === `${AGENTCR7_SUPABASE_URL}/auth/v1/user`) {
        return new Response(JSON.stringify({ id: "user_uuid_12345678", email: "vip@agentcr7.invalid" }), { status: 200 });
      }
      if (href.startsWith(`${AGENTCR7_SUPABASE_URL}/rest/v1/subscriptions`)) {
        return new Response(
          JSON.stringify([
            {
              plan_code: "pro",
              status: "active",
              billing_cycle: "monthly",
              expires_at: "2027-01-01T00:00:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      if (href.startsWith(`${AGENTCR7_SUPABASE_URL}/rest/v1/user_roles`)) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (href.startsWith(`${AGENTCR7_SUPABASE_URL}/rest/v1/cloud_servers`)) {
        return new Response(
          JSON.stringify([
            {
              id: "srv_uuid_999",
              plan_code: "pro",
              name: "LivingTwinOS Pro VPS",
              subdomain: "vip-cloud",
              domain: "vip-cloud.agentcr7.invalid",
              origin: "https://vip-cloud.agentcr7.invalid",
              ip_address: "103.1.2.3",
              status: "active",
              power_status: "running",
              bootstrap_status: "ready",
              date_end: "2027-01-01T00:00:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      if (href.startsWith(`${AGENTCR7_SUPABASE_URL}/rest/v1/orders`)) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (href === `${AGENTCR7_SUPABASE_URL}/functions/v1/vpsmmo-proxy`) {
        const body = JSON.parse(init.body);
        assert.equal(body.provider, "mint_pairing");
        assert.equal(body.serverId, "srv_uuid_999");
        return new Response(
          JSON.stringify({
            status: "success",
            code: "ABCD-EFGH-JKLM",
            origin: "https://vip-cloud.agentcr7.invalid",
            expiresAt: 1800000000000,
          }),
          { status: 200 },
        );
      }
      if (href === `${AGENTCR7_SUPABASE_URL}/auth/v1/logout`) {
        return new Response("{}", { status: 200 });
      }
      throw new Error(`Unexpected URL: ${href}`);
    };

    const client = createLivingTwinOSCloudAccountClient({ accountOff: false,
      store,
      openBrowser: async url => {
        openedUrls.push(url);
      },
      fetch: mockFetch,
      now: () => 1700000000000,
      onState: state => states.push(state),
      setTimer: () => ({ unref() {} }),
      clearTimer: () => {},
    });

    await client.start();
    assert.equal(client.state().status, "signed-out");

    const bad = await client.signInPassword("vip@agentcr7.invalid", "wrong");
    assert.equal(bad.outcome, "invalid-credentials");

    const good = await client.signInPassword("vip@agentcr7.invalid", "correct-pass");
    assert.equal(good.outcome, "signed-in");
    assert.equal(good.state.status, "connected");
    assert.equal(good.state.account?.email, "vip@agentcr7.invalid");
    assert.equal(good.state.entitlement?.plan, "pro");
    assert.equal(good.state.entitlement?.tier, "pro");
    assert.equal(good.state.entitlement?.status, "active");
    assert.equal(good.state.machine?.status, "ready");
    assert.equal(good.state.machine?.origin, "https://vip-cloud.agentcr7.invalid");
    assert.equal(good.state.machine?.moves, undefined);
    assert.equal(good.state.agentcr7Servers?.length, 1);
    assert.equal(good.state.agentcr7Servers?.[0]?.name, "LivingTwinOS Pro VPS");

    const grant = await client.pairHome("srv_uuid_999");
    assert.equal(grant.origin, "https://vip-cloud.agentcr7.invalid");
    assert.equal(grant.code, "ABCDEFGHJKLM");

    await client.openDashboard();
    assert.deepEqual(openedUrls, [`${AGENTCR7_WEB_ORIGIN}/pricing`]);

    await client.signOut();
    assert.equal(client.state().status, "signed-out");
    client.close();
  });

  it("works with createCloudAccounts multi-account ring via addPassword", async () => {
    const active = createMemoryStore();
    const saved = createMemoryStore();

    const makeMockClient = ({ store, onState }) =>
      createLivingTwinOSCloudAccountClient({ accountOff: false,
        store,
        openBrowser: async () => {},
        onState,
        now: () => 1700000000000,
        setTimer: () => ({ unref() {} }),
        clearTimer: () => {},
        fetch: async (url, init = {}) => {
          const href = String(url);
          if (href.includes("/auth/v1/token?grant_type=password")) {
            const body = JSON.parse(init.body);
            return new Response(
              JSON.stringify({
                access_token: `tok_${body.email}`,
                refresh_token: `ref_${body.email}`,
                expires_in: 3600,
                user: { id: `uid_${body.email}_123456`, email: body.email },
              }),
              { status: 200 },
            );
          }
          if (href.includes("/auth/v1/user")) {
            const auth = init.headers?.authorization || "";
            const email = auth.replace("Bearer tok_", "");
            return new Response(JSON.stringify({ id: `uid_${email}_123456`, email }), { status: 200 });
          }
          return new Response(JSON.stringify([]), { status: 200 });
        },
      });

    let mainClient = null;
    mainClient = makeMockClient({ store: active, onState: () => {} });
    await mainClient.signInPassword("first@agentcr7.invalid", "pass1");

    const ring = createCloudAccounts({
      active,
      saved,
      client: () => mainClient,
      makeClient: makeMockClient,
      origin: AGENTCR7_WEB_ORIGIN,
      now: () => 1700000000000,
    });

    await ring.start();
    const added = await ring.addPassword("second@agentcr7.invalid", "pass2");
    assert.equal(added.outcome, "switched");
    assert.equal(mainClient.state().account?.email, "second@agentcr7.invalid");
    assert.equal(ring.others().length, 1);
    assert.equal(ring.others()[0].email, "first@agentcr7.invalid");
    ring.close();
    mainClient.close();
  });
});

// LivingTwinOS (cắt Bigman): bản dựng thật không bao giờ được gửi lệnh nào tới máy chủ tài khoản hay Supabase của Bigman.
describe("agentcr7-cloud-account: bị cắt", () => {
  it("mặc định không gọi mạng, dù đăng nhập hay làm mới", async () => {
    const calls = [];
    const client = createLivingTwinOSCloudAccountClient({
      store: createMemoryStore(),
      openBrowser: async () => {},
      fetch: async url => { calls.push(String(url)); return new Response("{}", { status: 200 }); },
      now: () => 1700000000000,
      setTimer: () => ({ unref() {} }),
      clearTimer: () => {},
    });
    await client.start();
    await client.signInPassword("a@example.com", "pass").catch(() => {});
    await client.refresh().catch(() => {});
    assert.deepEqual(calls, []);
    assert.equal(client.state().status, "signed-out");
  });
});

// LivingTwinOS (04/12/2026): ensureCloudAccount() trong main.mjs từng throw khi CLOUD_ACCOUNT_OFF, làm boot dừng
// và cửa sổ chính không hiện. Test này canh để không ai thêm lại cái throw đó.
describe("agentcr7: main.mjs không chặn khởi động vì tài khoản Cloud", () => {
  it("ensureCloudAccount không throw vì CLOUD_ACCOUNT_OFF", async () => {
    const { readFileSync } = await import("node:fs");
    const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
    const body = main.slice(main.indexOf("function ensureCloudAccount()"), main.indexOf("cloudAccount = createCloudAccountClient("));
    assert.ok(body.length > 0);
    assert.doesNotMatch(body, /CLOUD_ACCOUNT_OFF\)\s*throw/);
  });
});