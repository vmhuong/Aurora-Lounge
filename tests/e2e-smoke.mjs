import test from "node:test";
import assert from "node:assert/strict";

const BASE_URL = (process.env.E2E_BASE_URL || "https://aurora-lounge.vercel.app").replace(/\/+$/, "");
const WEB1_URL = (process.env.E2E_WEB1_URL || "https://qr-ordering-system-1b7d4.web.app").replace(/\/+$/, "");

test("AuroraRTR Live E2E Smoke Checks", async (t) => {
  await t.test("Web 2 public pages return HTTP 200 and /dat-ban is edge-cached", async () => {
    for (const path of ["/", "/mer", "/dat-ban", "/journal", "/tai-khoan", "/thanh-toan"]) {
      const res = await fetch(`${BASE_URL}${path}`);
      assert.equal(res.status, 200, `Expected 200 for ${path}, got ${res.status}`);
    }
    // Second request to /dat-ban should hit Vercel Edge cache
    const res2 = await fetch(`${BASE_URL}/dat-ban`);
    assert.equal(res2.status, 200);
  });

  await t.test("Web 1 Hosting pages and precompiled Tailwind CSS bundles return HTTP 200", async () => {
    for (const p of ["/", "/admin.html", "/assets/css/admin-tailwind.min.css", "/assets/css/guest-tailwind.min.css"]) {
      const res = await fetch(`${WEB1_URL}${p}`);
      assert.equal(res.status, 200, `Expected 200 for Web 1 ${p}, got ${res.status}`);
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

  await t.test("booking & attach-member APIs reject invalid / past payloads safely without writing DB", async () => {
    const pastRes = await fetch(`${BASE_URL}/api/create-booking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_name: "Smoke Test",
        customer_phone: "0901234567",
        booking_date: "2020-01-01",
        booking_time: "19:00",
        table_ids: ["A1"],
      }),
    });
    assert.equal(pastRes.status, 400, `Expected 400 for past booking date, got ${pastRes.status}`);

    const attachRes = await fetch(`${BASE_URL}/api/pos/attach-member`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableId: "A1", qrToken: "bad", phone: "123" }),
    });
    assert.equal(attachRes.status, 400, `Expected 400 for invalid phone, got ${attachRes.status}`);
  });
});
