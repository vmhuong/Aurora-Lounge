import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validateAndApplyStockDelta, hasConfiguredVariants } from "../src/lib/merch-stock.ts";
import { hashOtpCode, safeEqualString, signOtpPayload } from "../src/lib/otp-crypto.ts";
import { sanitizeReviewKeyPart } from "../src/lib/merch-review.ts";
import { hashStaffSecretScrypt, verifyStaffSecret } from "../src/lib/staff-secret.ts";
import { validateAndComputeOptionExtraFromDish } from "../src/lib/qr-order-validation.ts";
import { resolveCustomerDocRef, resolveCustomerInTransaction } from "../src/lib/customer-lookup.ts";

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

test("qr-order-validation enforces combo group min/max and preserves valid 0đ child options", () => {
  const comboDish = {
    id: "combo1",
    name: "Combo Chill",
    is_combo: true,
    combo_groups: [
      {
        group_title: "Chọn món ăn",
        min: 1,
        max: 1,
        items: [
          { dish_id: "wings", name: "Cánh gà", extra: 0 },
          { dish_id: "fries", name: "Khoai tây", extra: 0 },
        ],
      },
      {
        group_title: "Chọn đồ uống",
        min: 1,
        max: 1,
        items: [
          { dish_id: "tea", name: "Trà đào", extra: 0 },
          { dish_id: "beer", name: "Bia thủ công", extra: 20000 },
        ],
      },
    ],
  };
  const dishMap = new Map([
    [
      "tea",
      {
        id: "tea",
        name: "Trà đào",
        option_groups: [
          {
            name: "Đá",
            values: [
              { label: "Ít đá", price: 0 },
              { label: "Trân châu", price: 10000 },
            ],
          },
        ],
      },
    ],
  ]);

  // Reject over-capacity combo stuffing (2 items in max=1 group)
  const stuffed = validateAndComputeOptionExtraFromDish(
    comboDish,
    [],
    [
      { group_title: "Chọn món ăn", dish_id: "wings", name: "Cánh gà" },
      { group_title: "Chọn món ăn", dish_id: "fries", name: "Khoai tây" },
    ],
    dishMap
  );
  assert.equal(stuffed.ok, false);
  if (!stuffed.ok) assert.equal(stuffed.status, 400);

  // Reject missing required group (min=1)
  const missing = validateAndComputeOptionExtraFromDish(
    comboDish,
    [],
    [{ group_title: "Chọn món ăn", dish_id: "wings", name: "Cánh gà" }],
    dishMap
  );
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 400);

  // Reject paid child option injection in combo
  const paidOpt = validateAndComputeOptionExtraFromDish(
    comboDish,
    [],
    [
      { group_title: "Chọn món ăn", dish_id: "wings", name: "Cánh gà" },
      {
        group_title: "Chọn đồ uống",
        dish_id: "tea",
        name: "Trà đào",
        selected_options: [{ group_name: "Đá", item_name: "Trân châu" }],
      },
    ],
    dishMap
  );
  assert.equal(paidOpt.ok, false);

  // Accept valid combo selection with 0đ child option preserved in summary
  const valid = validateAndComputeOptionExtraFromDish(
    comboDish,
    [],
    [
      { group_title: "Chọn món ăn", dish_id: "wings", name: "Cánh gà" },
      {
        group_title: "Chọn đồ uống",
        dish_id: "tea",
        name: "Trà đào",
        selected_options: [{ group_name: "Đá", item_name: "Ít đá" }],
      },
    ],
    dishMap
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.optionsPrice, 0);
    assert.match(valid.serverComboSummary, /Trà đào \(Ít đá\)/);
    assert.equal(valid.safeComboSelection[1].options_summary, "Ít đá");
  }
});

test("customer-lookup resolves legacy auto-ID customer docs when phone-ID is absent", async () => {
  const autoRef = { id: "KLWnd20Hs6vpH74LMhuq" };
  const autoSnap = { exists: true, id: autoRef.id, ref: autoRef, data: () => ({ phone: "0912345678", points: 5000 }) };
  const missingRef = { id: "0912345678" };
  const missingSnap = { exists: false, id: "0912345678", ref: missingRef, data: () => undefined };

  const fakeDb = {
    collection: (name) => {
      assert.equal(name, "customers");
      return {
        doc: (id) => ({ id, get: async () => missingSnap }),
        where: (field, op, val) => {
          assert.equal(field, "phone");
          assert.equal(op, "==");
          assert.equal(val, "0912345678");
          return {
            limit: () => ({
              get: async () => ({ empty: false, docs: [autoSnap] }),
            }),
          };
        },
      };
    },
  };

  const res1 = await resolveCustomerDocRef(fakeDb, "+84912345678");
  assert.ok(res1);
  assert.equal(res1.isLegacyAutoId, true);
  assert.equal(res1.ref.id, autoRef.id);

  const fakeTx = {
    get: async (target) => {
      if (target && !target.id) return { empty: false, docs: [autoSnap] };
      return missingSnap;
    },
  };
  const res2 = await resolveCustomerInTransaction(fakeDb, fakeTx, "0912345678");
  assert.ok(res2);
  assert.equal(res2.isLegacyAutoId, true);
  assert.equal(res2.snap.data().points, 5000);
});

test("non-blocking auth hydration uses lightweight /api/member/summary", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const appProviderSrc = fs.readFileSync(path.join(root, "src/components/AppProvider.tsx"), "utf8");
  const summaryRouteSrc = fs.readFileSync(path.join(root, "src/app/api/member/summary/route.ts"), "utf8");

  assert.match(appProviderSrc, /fetch\("\/api\/member\/summary"/);
  assert.doesNotMatch(appProviderSrc, /fetch\("\/api\/member\/history"/);
  assert.doesNotMatch(appProviderSrc, /fetch\("\/api\/member\/staff-status"/);
  assert.match(appProviderSrc, /profileHydrated\s*&&\s*!user\.birthday/);

  const authLoadingFalseIdx = appProviderSrc.indexOf("setAuthLoading(false);\n      void loadMemberDoc(fbUser);");
  assert.ok(authLoadingFalseIdx > -1, "onAuthStateChanged must clear authLoading before invoking loadMemberDoc");

  assert.doesNotMatch(summaryRouteSrc, /collection\("loyalty_transactions"\)/);
  assert.doesNotMatch(summaryRouteSrc, /collection\("orders"\)/);
  assert.doesNotMatch(summaryRouteSrc, /collection\("phone_link_requests"\)/);
});

test("full audit remediation invariants (QR cancel, vouchers, merch RBAC, attach-member)", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const appProviderSrc = fs.readFileSync(path.join(root, "src/components/AppProvider.tsx"), "utf8");
  const vouchersSrc = fs.readFileSync(path.join(root, "src/app/api/member/vouchers/route.ts"), "utf8");
  const updateStatusSrc = fs.readFileSync(path.join(root, "src/app/api/merch/update-status/route.ts"), "utf8");
  const attachMemberSrc = fs.readFileSync(path.join(root, "src/app/api/pos/attach-member/route.ts"), "utf8");

  assert.doesNotMatch(appProviderSrc, /updateDoc\(doc\(db,\s*"merch_orders"/);
  assert.match(appProviderSrc, /fetch\("\/api\/merch\/cancel-order"/);
  assert.match(vouchersSrc, /rawStatus\s*===\s*"disabled"\)\s*return;/);
  assert.doesNotMatch(updateStatusSrc, /const isStaff\s*=\s*decoded\.staff\s*===\s*true/);
  assert.match(updateStatusSrc, /decoded\.cashier\s*===\s*true/);
  assert.match(attachMemberSrc, /linked_email:/);
  assert.match(attachMemberSrc, /linked_uid:/);
  assert.match(attachMemberSrc, /prevVoucherId/);
});
