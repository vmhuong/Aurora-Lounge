import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { getClientIp, getRateLimiter } from "@/lib/redis";
import { formatVND, normalizePhone } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const limiter = getRateLimiter("validate-voucher", 20, "5 m");
    if (limiter) {
      const { success } = await limiter.limit(ip);
      if (!success) {
        return NextResponse.json(
          { error: "Bạn thử mã quá nhiều lần. Vui lòng đợi 5 phút rồi thử lại." },
          { status: 429 }
        );
      }
    }

    const body = await req.json();
    const rawCode = String(body?.code || "").trim().toUpperCase();
    const compactCode = rawCode.replace(/[-\s]+/g, "");
    const code = compactCode;
    const subtotal = Math.max(0, Number(body?.subtotal) || 0);

    if (!code || code.length < 3 || code.length > 40) {
      return NextResponse.json({ error: "Mã ưu đãi không hợp lệ." }, { status: 400 });
    }

    const { adminDb: db } = await getAdminServices();

    let docId = "";
    let v: Record<string, unknown> | null = null;

    const directSnap = await db.collection("voucher_codes").doc(code).get();
    if (directSnap.exists) {
      docId = directSnap.id;
      v = directSnap.data() || null;
    } else if (rawCode && rawCode !== code) {
      const legacySnap = await db.collection("voucher_codes").doc(rawCode).get();
      if (legacySnap.exists) {
        docId = legacySnap.id;
        v = legacySnap.data() || null;
      }
    }
    if (!v) {
      const snap = await db
        .collection("voucher_codes")
        .where("code", "in", rawCode !== code ? [code, rawCode] : [code])
        .limit(1)
        .get();
      if (!snap.empty) {
        docId = snap.docs[0].id;
        v = snap.docs[0].data() || null;
      }
    }

    if (!v) {
      return NextResponse.json({ error: "Không tìm thấy mã ưu đãi này." }, { status: 404 });
    }

    // SECURITY: Verify ownership BEFORE revealing voucher status/scope/expiry (fail-closed when owner_only === true)
    if (v.owner_only === true) {
      const authHeader = req.headers.get("authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      if (!idToken) {
        return NextResponse.json(
          { error: "Mã ưu đãi này dành riêng cho chính chủ. Vui lòng đăng nhập đúng tài khoản đã nhận mã." },
          { status: 403 }
        );
      }
      try {
        const { adminAuth } = await getAdminServices();
        const decoded = await adminAuth.verifyIdToken(idToken);
        let linkedPhone = "";
        if (v.target_phone) {
          const uSnap = await db.collection("users").doc(decoded.uid).get();
          const rawLinked = uSnap.exists ? uSnap.data()?.linked_phone : "";
          linkedPhone = normalizePhone(String(rawLinked || ""));
        }
        const targetPhoneNorm = normalizePhone(String(v.target_phone || ""));
        const matchUid = Boolean(v.target_uid && decoded.uid === String(v.target_uid));
        const matchEmail = Boolean(
          v.target_email &&
            String(decoded.email || "").toLowerCase() === String(v.target_email).toLowerCase()
        );
        const matchPhone = Boolean(targetPhoneNorm && linkedPhone && targetPhoneNorm === linkedPhone);
        if (!matchUid && !matchEmail && !matchPhone) {
          return NextResponse.json(
            { error: "Mã ưu đãi này chỉ dành riêng cho tài khoản chính chủ đã nhận mã." },
            { status: 403 }
          );
        }
      } catch {
        return NextResponse.json(
          { error: "Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại để áp dụng mã chính chủ." },
          { status: 401 }
        );
      }
    }

    if (v.status !== "available") {
      return NextResponse.json(
        { error: "Mã ưu đãi này đã được sử dụng hoặc tạm khóa." },
        { status: 409 }
      );
    }

    const scope = String(v.scope || "store").toLowerCase();
    if (scope !== "merch" && scope !== "both") {
      return NextResponse.json(
        { error: "Mã này chỉ áp dụng tại quán, không dùng cho đơn Mer Online." },
        { status: 400 }
      );
    }

    const validFrom = v.valid_from as { toMillis?: () => number; seconds?: number } | undefined;
    const validFromMs =
      validFrom && typeof validFrom.toMillis === "function"
        ? validFrom.toMillis()
        : validFrom && typeof validFrom.seconds === "number"
        ? validFrom.seconds * 1000
        : 0;
    if (validFromMs > 0 && Date.now() < validFromMs) {
      return NextResponse.json(
        { error: "Mã ưu đãi chưa đến ngày bắt đầu áp dụng." },
        { status: 400 }
      );
    }

    const validTo = v.valid_to as { toMillis?: () => number; seconds?: number } | undefined;
    const validToMs =
      validTo && typeof validTo.toMillis === "function"
        ? validTo.toMillis()
        : validTo && typeof validTo.seconds === "number"
        ? validTo.seconds * 1000
        : 0;
    if (validToMs > 0 && Date.now() > validToMs) {
      return NextResponse.json({ error: "Mã ưu đãi đã hết hạn." }, { status: 400 });
    }

    const minBill = Number(v.min_bill) || 0;
    if (subtotal < minBill) {
      return NextResponse.json(
        { error: `Đơn hàng tối thiểu ${formatVND(minBill)} để áp dụng mã này.` },
        { status: 400 }
      );
    }

    const vType = String(v.type || "fixed");
    const vVal = Number(v.value) || 0;
    const maxD = Number(v.max_discount) || 0;

    return NextResponse.json({
      ok: true,
      voucher: {
        id: docId,
        code: String(v.code || docId),
        type: vType,
        value: vVal,
        maxDiscount: maxD,
        minBill,
        label: vType === "percent" ? `Giảm ${vVal}%` : `Giảm ${formatVND(vVal)}`,
      },
    });
  } catch (err) {
    console.error("validate-voucher error:", err);
    return NextResponse.json(
      { error: "Không thể kiểm tra mã lúc này, vui lòng thử lại." },
      { status: 500 }
    );
  }
}
