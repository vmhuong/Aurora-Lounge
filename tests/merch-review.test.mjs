import test from "node:test";
import assert from "node:assert/strict";
import {
  buildReviewDocId,
  canEditReview,
  groupOrderReviewProducts,
  sanitizeReviewKeyPart,
  validateReviewInput,
} from "../src/lib/merch-review.ts";

test("merch-review helpers", async (t) => {
  await t.test("sanitizeReviewKeyPart and buildReviewDocId are deterministic and safe", () => {
    assert.equal(sanitizeReviewKeyPart(" order/123?a=b "), "order_123_a_b");
    assert.equal(
      buildReviewDocId("ord-001", "prod-so-tay"),
      "ord-001__prod-so-tay"
    );
    assert.equal(
      buildReviewDocId("ord/001", "prod:002"),
      "ord_001__prod_002"
    );
  });

  await t.test("groupOrderReviewProducts merges variants of same product", () => {
    const grouped = groupOrderReviewProducts([
      { id: "prod-so-tay", name: "Sổ tay Aurora", variant: "Kẻ chấm", qty: 1, img: "a.jpg" },
      { id: "prod-so-tay", name: "Sổ tay Aurora", variant: "Kẻ ngang", qty: 2, img: "" },
    ]);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].productId, "prod-so-tay");
    assert.equal(grouped[0].variantLabel, "Kẻ chấm, Kẻ ngang");
    assert.equal(grouped[0].totalQty, 3);
    assert.equal(grouped[0].img, "a.jpg");
  });

  await t.test("groupOrderReviewProducts keeps different products separate", () => {
    const grouped = groupOrderReviewProducts([
      { id: "prod-a", name: "Arabica", variant: "250g", qty: 1 },
      { id: "prod-b", name: "Ly sứ", variant: "Trắng", qty: 1 },
      { id: "prod-c", name: "Sổ tay", variant: "Dot grid", qty: 2 },
    ]);
    assert.equal(grouped.length, 3);
    assert.deepEqual(
      grouped.map((g) => g.productId),
      ["prod-a", "prod-b", "prod-c"]
    );
  });

  await t.test("canEditReview enforces max 1 edit", () => {
    assert.equal(canEditReview(undefined), true);
    assert.equal(canEditReview(0), true);
    assert.equal(canEditReview(1), false);
    assert.equal(canEditReview(2), false);
  });

  await t.test("validateReviewInput checks rating integer 1..5 and comment length", () => {
    assert.equal(validateReviewInput(0, "Tốt").ok, false);
    assert.equal(validateReviewInput(6, "Tốt").ok, false);
    assert.equal(validateReviewInput(3.5, "Tốt").ok, false);
    assert.equal(validateReviewInput(5, "   ").ok, false);
    assert.equal(validateReviewInput(5, "a".repeat(1001)).ok, false);
    const valid = validateReviewInput(4, "  Rất thơm ngon!  ");
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.rating, 4);
      assert.equal(valid.comment, "Rất thơm ngon!");
    }
  });
});
