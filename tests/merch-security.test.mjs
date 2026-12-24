import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

function escapeHtml(input) {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getTierAndRate(totalSpend) {
  const spend = Math.max(0, Number(totalSpend) || 0);
  if (spend >= 15_000_000) return { tier: "diamond", earnRate: 0.1 };
  if (spend >= 5_000_000) return { tier: "gold", earnRate: 0.07 };
  if (spend >= 2_000_000) return { tier: "silver", earnRate: 0.05 };
  return { tier: "member", earnRate: 0.03 };
}

function generateOrderCode() {
  return `MER-${crypto.randomInt(100000, 1000000)}`;
}

function extractMerchCode(content) {
  const upper = String(content || "").toUpperCase().replace(/[^A-Z0-9]/g, " ");
  const m = upper.match(/\bMER\s*(?:MER)?\s*(\d{4,6})\b/);
  return m ? `MER-${m[1]}` : "";
}

function shouldRefundPointsOnCancel(order) {
  const ptsUsed = Math.max(0, Number(order?.points_used) || 0);
  return ptsUsed > 0 && order?.points_deducted === true && !order?.points_refunded && Boolean(order?.uid);
}

test("AuroraRTR Security & Loyalty Consistency", async (t) => {
  await t.test("escapeHtml neutralizes HTML injection in order emails", () => {
    const raw = `<a href="https://evil.test">Xác nhận</a> & "quoted" 'single'`;
    const escaped = escapeHtml(raw);
    assert.ok(!escaped.includes("<a "));
    assert.ok(!escaped.includes("</a>"));
    assert.ok(escaped.includes("&lt;a href=&quot;https://evil.test&quot;&gt;"));
    assert.ok(escaped.includes("&amp;"));
    assert.ok(escaped.includes("&#39;single&#39;"));
  });

  await t.test("getTierAndRate matches canonical 3% / 5% / 7% / 10% across platforms", () => {
    assert.deepEqual(getTierAndRate(0), { tier: "member", earnRate: 0.03 });
    assert.deepEqual(getTierAndRate(1_999_999), { tier: "member", earnRate: 0.03 });
    assert.deepEqual(getTierAndRate(2_000_000), { tier: "silver", earnRate: 0.05 });
    assert.deepEqual(getTierAndRate(5_000_000), { tier: "gold", earnRate: 0.07 });
    assert.deepEqual(getTierAndRate(15_000_000), { tier: "diamond", earnRate: 0.1 });
    assert.deepEqual(getTierAndRate(50_000_000), { tier: "diamond", earnRate: 0.1 });
  });

  await t.test("server-generated 6-digit MER order codes round-trip through SePay extractor", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateOrderCode();
      assert.match(code, /^MER-\d{6}$/);
      const memo = `MER ${code.slice(4)}`;
      assert.equal(extractMerchCode(`CT ${memo} NGUYEN VAN A`), code);
    }
  });

  await t.test("legacy orders without points_deducted do NOT receive free points on cancel", () => {
    assert.equal(shouldRefundPointsOnCancel({ uid: "u1", points_used: 50000 }), false);
    assert.equal(shouldRefundPointsOnCancel({ uid: "u1", points_used: 50000, points_deducted: false }), false);
    assert.equal(shouldRefundPointsOnCancel({ uid: "u1", points_used: 50000, points_deducted: true, points_refunded: true }), false);
    assert.equal(shouldRefundPointsOnCancel({ uid: "u1", points_used: 50000, points_deducted: true, points_refunded: false }), true);
  });
});
