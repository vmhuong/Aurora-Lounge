import test from "node:test";
import assert from "node:assert/strict";

const BASE_URL = (process.env.E2E_BASE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");

test("AuroraRTR Live E2E Smoke Checks", async (t) => {
  await t.test("public SSR pages return HTTP 200", async () => {
    for (const path of ["/", "/mer", "/dat-ban", "/journal", "/tai-khoan", "/thanh-toan"]) {
      const res = await fetch(`${BASE_URL}${path}`);
      assert.equal(res.status, 200, `Expected 200 for ${path}, got ${res.status}`);
    }
  });

  await t.test("protected money/order/email APIs reject unauthenticated POST with 401", async () => {
    const protectedEndpoints = [
      "/api/merch/create-order",
      "/api/merch/cancel-order",
      "/api/merch/confirm-paid",
      "/api/send-order-email",
      "/api/member/history",
      "/api/member/vouchers",
    ];
    for (const endpoint of protectedEndpoints) {
      const method = endpoint.startsWith("/api/member/") ? "GET" : "POST";
      const res = await fetch(`${BASE_URL}${endpoint}`, {
        method,
        headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
        body: method === "POST" ? JSON.stringify({}) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for ${method} ${endpoint}, got ${res.status}`);
    }
  });

  await t.test("sepay-webhook GET healthcheck returns 200", async () => {
    const res = await fetch(`${BASE_URL}/api/sepay-webhook`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
  });

  await t.test("sepay-webhook POST without valid API key is rejected (401 or 500 fail-closed)", async () => {
    const res = await fetch(`${BASE_URL}/api/sepay-webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transferType: "in", transferAmount: 100000, content: "MER 123456" }),
    });
    assert.ok(res.status === 401 || res.status === 500, `Expected 401 or 500, got ${res.status}`);
  });
});
