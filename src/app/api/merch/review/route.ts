import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import {
  buildReviewDocId,
  canEditReview,
  groupOrderReviewProducts,
  validateReviewInput,
  type OrderItemLike,
} from "@/lib/merch-review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requireAuthUser(req: Request) {
  const authHeader = req.headers.get("authorization") || "";
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!idToken) {
    throw new HttpError(401, "Thiếu xác thực đăng nhập.");
  }
  const { adminAuth, adminDb: db } = await getAdminServices();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    return { decoded, db };
  } catch {
    throw new HttpError(401, "Phiên đăng nhập không hợp lệ.");
  }
}

/**
 * POST /api/merch/review
 * Create a single verified review per (orderId, productId) on a completed order.
 */
export async function POST(req: Request) {
  try {
    const { decoded, db } = await requireAuthUser(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const orderId = String(body.orderId || "").trim();
    const productId = String(body.productId || "").trim();
    if (!orderId || !productId) {
      return NextResponse.json(
        { error: "Thiếu thông tin đơn hàng hoặc sản phẩm." },
        { status: 400 }
      );
    }

    const valid = validateReviewInput(body.rating, body.comment);
    if (!valid.ok) {
      return NextResponse.json({ error: valid.error }, { status: 400 });
    }

    // Check legacy auto-ID reviews for the same (uid, order_id, product_id)
    const legacySnap = await db
      .collection("merch_reviews")
      .where("uid", "==", decoded.uid)
      .where("order_id", "==", orderId)
      .get();
    if (
      legacySnap.docs.some((d) => String(d.data()?.product_id || "").trim() === productId)
    ) {
      return NextResponse.json(
        { error: "Bạn đã đánh giá sản phẩm này trong đơn hàng này rồi." },
        { status: 409 }
      );
    }

    const reviewId = buildReviewDocId(orderId, productId);
    const orderRef = db.collection("merch_orders").doc(orderId);
    const revRef = db.collection("merch_reviews").doc(reviewId);
    const userRef = db.collection("users").doc(decoded.uid);

    let meta = { orderCode: "", productName: productId, variant: "Tiêu chuẩn", actorName: "Khách hàng" };

    await db.runTransaction(async (tx) => {
      const [orderSnap, existingSnap, userSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(revRef),
        tx.get(userRef),
      ]);

      if (!orderSnap.exists) {
        throw new HttpError(404, "Không tìm thấy đơn hàng.");
      }
      const orderData = orderSnap.data() || {};
      if (String(orderData.uid || "") !== decoded.uid) {
        throw new HttpError(403, "Bạn không có quyền đánh giá đơn hàng này.");
      }
      if (String(orderData.status || "") !== "completed") {
        throw new HttpError(400, "Chỉ đơn hàng đã hoàn tất mới có thể viết đánh giá.");
      }

      const grouped = groupOrderReviewProducts(
        Array.isArray(orderData.items) ? (orderData.items as OrderItemLike[]) : []
      );
      const matched = grouped.find((g) => g.productId === productId);
      if (!matched) {
        throw new HttpError(400, "Sản phẩm này không thuộc đơn hàng đã chọn.");
      }

      if (existingSnap.exists) {
        throw new HttpError(409, "Bạn đã đánh giá sản phẩm này trong đơn hàng này rồi.");
      }

      const uData = userSnap.exists ? userSnap.data() || {} : {};
      const displayName = String(
        uData.displayName || decoded.name || orderData.customer_name || "Khách hàng"
      ).trim();

      const orderCode = String(orderData.order_code || "");
      meta = {
        orderCode,
        productName: matched.name,
        variant: matched.variantLabel,
        actorName: displayName,
      };

      tx.create(revRef, {
        uid: decoded.uid,
        user_name: displayName,
        order_id: orderId,
        order_code: orderCode,
        product_id: matched.productId,
        product_name: matched.name,
        variant: matched.variantLabel,
        rating: valid.rating,
        comment: valid.comment,
        approved: false,
        edit_count: 0,
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    });

    await db
      .collection("audit_logs")
      .add({
        action: "MERCH_REVIEW_CREATE",
        category: "MERCH",
        details: `Khách gửi đánh giá ${valid.rating}★ cho ${meta.productName} (đơn #${meta.orderCode || orderId})`,
        actor_name: meta.actorName,
        actor_username: decoded.email || decoded.uid,
        actor_role: "customer",
        platform: "web2",
        metadata: {
          order_id: orderId,
          order_code: meta.orderCode,
          product_id: productId,
          review_id: reviewId,
          rating: valid.rating,
        },
        created_at: FieldValue.serverTimestamp(),
        timestamp_ms: Date.now(),
      })
      .catch(() => {});

    return NextResponse.json({
      ok: true,
      id: reviewId,
      edit_count: 0,
      approved: false,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/merch/review] error:", err);
    return NextResponse.json(
      { error: "Không thể gửi đánh giá lúc này. Vui lòng thử lại." },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/merch/review
 * Allow the review owner to edit their review at most once (edit_count < 1).
 * Resets approved=false so staff re-moderates the edited content.
 */
export async function PATCH(req: Request) {
  try {
    const { decoded, db } = await requireAuthUser(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawReviewId = String(body.reviewId || "").trim();
    const orderId = String(body.orderId || "").trim();
    const productId = String(body.productId || "").trim();

    if (!rawReviewId && (!orderId || !productId)) {
      return NextResponse.json(
        { error: "Thiếu mã đánh giá cần chỉnh sửa." },
        { status: 400 }
      );
    }

    const valid = validateReviewInput(body.rating, body.comment);
    if (!valid.ok) {
      return NextResponse.json({ error: valid.error }, { status: 400 });
    }

    const targetId = rawReviewId || buildReviewDocId(orderId, productId);
    const revRef = db.collection("merch_reviews").doc(targetId);

    let meta = { orderCode: "", productName: productId, orderId, actorName: "Khách hàng", nextEditCount: 1 };

    await db.runTransaction(async (tx) => {
      const revSnap = await tx.get(revRef);
      if (!revSnap.exists) {
        throw new HttpError(404, "Không tìm thấy đánh giá cần chỉnh sửa.");
      }
      const revData = revSnap.data() || {};
      if (String(revData.uid || "") !== decoded.uid) {
        throw new HttpError(403, "Bạn không có quyền chỉnh sửa đánh giá này.");
      }
      const currEdits = Number(revData.edit_count || 0);
      if (!canEditReview(currEdits)) {
        throw new HttpError(
          403,
          "Bạn đã sử dụng hết 1 lượt chỉnh sửa đánh giá cho sản phẩm này."
        );
      }

      const nextEditCount = currEdits + 1;
      meta = {
        orderCode: String(revData.order_code || ""),
        productName: String(revData.product_name || productId),
        orderId: String(revData.order_id || orderId),
        actorName: String(revData.user_name || decoded.name || "Khách hàng"),
        nextEditCount,
      };

      tx.update(revRef, {
        rating: valid.rating,
        comment: valid.comment,
        edit_count: nextEditCount,
        approved: false,
        edited_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    });

    await db
      .collection("audit_logs")
      .add({
        action: "MERCH_REVIEW_EDIT",
        category: "MERCH",
        details: `Khách sửa đánh giá ${valid.rating}★ cho ${meta.productName} (đơn #${meta.orderCode || meta.orderId}) — chờ duyệt lại`,
        actor_name: meta.actorName,
        actor_username: decoded.email || decoded.uid,
        actor_role: "customer",
        platform: "web2",
        metadata: {
          order_id: meta.orderId,
          order_code: meta.orderCode,
          product_id: productId,
          review_id: targetId,
          rating: valid.rating,
          edit_count: meta.nextEditCount,
        },
        created_at: FieldValue.serverTimestamp(),
        timestamp_ms: Date.now(),
      })
      .catch(() => {});

    return NextResponse.json({
      ok: true,
      id: targetId,
      edit_count: meta.nextEditCount,
      approved: false,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[PATCH /api/merch/review] error:", err);
    return NextResponse.json(
      { error: "Không thể cập nhật đánh giá lúc này. Vui lòng thử lại." },
      { status: 500 }
    );
  }
}
