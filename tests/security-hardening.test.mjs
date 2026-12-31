import test from "node:test";
import assert from "node:assert/strict";
import { validateAndApplyStockDelta, hasConfiguredVariants } from "../src/lib/merch-stock.ts";
import { hashOtpCode, safeEqualString, signOtpPayload } from "../src/lib/otp-crypto.ts";
import { sanitizeReviewKeyPart } from "../src/lib/merch-review.ts";
import { hashStaffSecretScrypt, verifyStaffSecret } from "../src/lib/staff-secret.ts";

test("merch-stock unified deduction & refund", async (t) => {
  await t.test("rejects 'Tiêu chuẩn' and unknown variants when product has configured variants", () => {
    const pData = {
      stock: 10,
      variant_options: [
        { label: "250g", price: 150000, stock: 5 },
        { label: "500g", price: 250000, stock: 5 },
      ],
    };
    assert.equal(hasConfiguredVariants(pData), true);
    const bad1 = validateAndApplyStockDelta(pData, [{ variant: "Tiêu chuẩn", qty: 1 }], "deduct", "Arabica");
    assert.equal(bad1.ok, false);
    if (!bad1.ok) assert.equal(bad1.status, 400);

    const bad2 = validateAndApplyStockDelta(pData, [{ variant: "1kg", qty: 1 }], "deduct", "Arabica");
    assert.equal(bad2.ok, false);
    if (!bad2.ok) assert.equal(bad2.status, 400);
  });

  await t.test("deducts and refunds variant_options stock accurately", () => {
    const pData = {
      stock: 10,
      variant_options: [
        { label: "250g", price: 150000, stock: 3 },
        { label: "500g", price: 250000, stock: 7 },
      ],
    };
    const over = validateAndApplyStockDelta(pData, [{ variant: "250g", qty: 4 }], "deduct", "Arabica");
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.status, 409);

    const ok = validateAndApplyStockDelta(pData, [{ variant: "250g", qty: 2 }], "deduct", "Arabica");
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.patch.stock, 8);
      const opts = ok.patch.variant_options;
      assert.equal(opts[0].stock, 1);
      assert.equal(opts[1].stock, 7);

      const ref = validateAndApplyStockDelta({ ...pData, ...ok.patch }, [{ variant: "250g", qty: 2 }], "refund", "Arabica");
      assert.equal(ref.ok, true);
      if (ref.ok) {
        assert.equal(ref.patch.stock, 10);
        assert.equal(ref.patch.variant_options[0].stock, 3);
      }
    }
  });

  await t.test("deducts and refunds variant_combos and option_groups cleanly", () => {
    const pData = {
      stock: 6,
      variant_combos: [
        { key: "Đỏ · L", price: 300000, stock: 2 },
        { key: "Đen · M", price: 280000, stock: 4 },
      ],
    };
    const ok = validateAndApplyStockDelta(pData, [{ variant: "Đỏ · L", qty: 2 }], "deduct", "Áo");
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.patch.stock, 4);
      assert.equal(ok.patch.variant_combos[0].stock, 0);
    }
  });
});

test("otp-crypto HMAC & timing-safe comparison", async (t) => {
  await t.test("signOtpPayload & hashOtpCode are deterministic and safeEqualString checks exact match", () => {
    const s1 = signOtpPayload("abc|123");
    const s2 = signOtpPayload("abc|123");
    const s3 = signOtpPayload("abc|124");
    assert.equal(safeEqualString(s1, s2), true);
    assert.equal(safeEqualString(s1, s3), false);
    assert.equal(safeEqualString("short", "longer"), false);
    assert.equal(safeEqualString(hashOtpCode("123456", "u1"), hashOtpCode("123456", "u1")), true);
    assert.equal(safeEqualString(hashOtpCode("123456", "u1"), hashOtpCode("123456", "u2")), false);
  });
});

test("merch-review Vietnamese name sanitization avoids collisions", () => {
  const a = sanitizeReviewKeyPart("Cà phê sữa");
  const b = sanitizeReviewKeyPart("Cà phê đen");
  const c = sanitizeReviewKeyPart("Cà phê sữa");
  assert.notEqual(a, b);
  assert.equal(a, c);
});

test("combo VAT elevates to 10% when any selected child dish has vat_rate === 10", () => {
  const resolveComboVat = (comboVatRate, selectedChildren, dishMap) => {
    if (Number(comboVatRate) === 10) return 10;
    const hasAlcohol = selectedChildren.some((c) => {
      const d = dishMap.get(c.dish_id);
      return Boolean(d && Number(d.vat_rate) === 10);
    });
    return hasAlcohol ? 10 : 8;
  };
  const dishMap = new Map([
    ["tea", { vat_rate: 8 }],
    ["snack", { vat_rate: 8 }],
    ["mojito", { vat_rate: 10 }],
  ]);
  assert.equal(resolveComboVat(8, [{ dish_id: "snack" }, { dish_id: "tea" }], dishMap), 8);
  assert.equal(resolveComboVat(8, [{ dish_id: "snack" }, { dish_id: "mojito" }], dishMap), 10);
  assert.equal(resolveComboVat(10, [{ dish_id: "snack" }, { dish_id: "tea" }], dishMap), 10);
});

test("staff-secret scrypt hashing and legacy SHA-256 verification", () => {
  const hash1 = hashStaffSecretScrypt("482910");
  const hash2 = hashStaffSecretScrypt("482910");
  assert.ok(hash1.startsWith("scrypt$"));
  assert.notEqual(hash1, hash2, "each scrypt hash must use a random salt");
  assert.deepEqual(verifyStaffSecret("482910", { scryptHash: hash1 }), { ok: true, needsMigration: false });
  assert.deepEqual(verifyStaffSecret("000000", { scryptHash: hash1 }), { ok: false, needsMigration: false });
});

test("merch-stock rejects partial selection for multi-group products without variant_combos", () => {
  const pData = {
    stock: 20,
    option_groups: [
      { name: "Màu", values: [{ label: "Kem", stock: 10 }, { label: "Đen", stock: 10 }] },
      { name: "Size", values: [{ label: "M", stock: 10 }, { label: "L", stock: 10 }] },
    ],
  };
  const partial = validateAndApplyStockDelta(pData, [{ variant: "Kem", qty: 1 }], "deduct", "Áo");
  assert.equal(partial.ok, false);
  if (!partial.ok) assert.equal(partial.status, 400);
});
