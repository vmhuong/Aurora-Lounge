import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { resolveCustomerInTransaction } from "@/lib/customer-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Vui lòng đăng nhập lại." }, { status: 401 });
    }

    const { adminAuth, adminDb: db } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
    }

    const body = await req.json();
    const birthday = String(body?.birthday || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
      return NextResponse.json(
        { error: "Vui lòng chọn đúng ngày tháng năm sinh." },
        { status: 400 }
      );
    }

    const year = Number(birthday.slice(0, 4));
    const month = Number(birthday.slice(5, 7));
    const day = Number(birthday.slice(8, 10));
    const nowYear = new Date().getFullYear();
    const bDate = new Date(Date.UTC(year, month - 1, day));
    if (
      Number.isNaN(bDate.getTime()) ||
      bDate.getUTCFullYear() !== year ||
      bDate.getUTCMonth() + 1 !== month ||
      bDate.getUTCDate() !== day ||
      year < 1920 ||
      year > nowYear ||
      bDate.getTime() > Date.now()
    ) {
      return NextResponse.json(
        { error: "Ngày tháng năm sinh không hợp lệ." },
        { status: 400 }
      );
    }

    const userRef = db.collection("users").doc(decoded.uid);
    const txRes = await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const uData = snap.exists ? snap.data() || {} : {};

      // Ngày sinh chỉ cho phép lưu 1 lần duy nhất — không cho khách tự sửa
      if (typeof uData.birthday === "string" && uData.birthday.trim().length > 0) {
        return { locked: true as const };
      }

      const linkedPhone =
        typeof uData.linked_phone === "string" ? normalizePhone(uData.linked_phone) : "";
      let custRef: FirebaseFirestore.DocumentReference | null = null;
      let cSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      if (linkedPhone) {
        const resolvedCust = await resolveCustomerInTransaction(db, tx, linkedPhone);
        if (resolvedCust) {
          custRef = resolvedCust.ref;
          cSnap = resolvedCust.snap;
        }
      }

      tx.set(
        userRef,
        {
          birthday,
          birthday_locked: true,
          profile_completed_at: FieldValue.serverTimestamp(),
          updated_at: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // Đồng bộ đầy đủ sang customers/{linked_phone} nếu đã có SĐT liên kết
      if (linkedPhone && custRef && cSnap) {
        const cData = cSnap.exists ? cSnap.data() || {} : {};
        const emailStr = String(decoded.email || uData.email || "").toLowerCase();
        const emailPrefix = emailStr.includes("@") ? emailStr.split("@")[0] : "";
        const authName = String(decoded.name || "").trim();
        const docName = String(uData.displayName || "").trim();
        const bestName =
          authName && authName.toLowerCase() !== emailPrefix
            ? authName
            : docName && docName.toLowerCase() !== emailPrefix
            ? docName
            : authName || docName || emailStr || "Khách hàng";
        tx.set(
          custRef,
          {
            name: cData.name || bestName,
            phone: linkedPhone,
            linked_uid: decoded.uid,
            linked_email: emailStr,
            birthday,
            points: typeof cData.points === "number" ? cData.points : 0,
            total_spend: typeof cData.total_spend === "number" ? cData.total_spend : 0,
            tier: cData.tier || "member",
            created_at: cData.created_at || FieldValue.serverTimestamp(),
            updated_at: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
      return { locked: false as const };
    });

    if (txRes.locked) {
      return NextResponse.json(
        {
          error:
            "Ngày sinh đã được lưu và không thể tự sửa. Vui lòng ra quầy Aurora để nhân viên hỗ trợ.",
        },
        { status: 403 }
      );
    }

    await db.collection("audit_logs").add({
      action: "MEMBER_BIRTHDAY_SET",
      category: "SYSTEM",
      details: `Khách cập nhật ngày sinh (${decoded.email || decoded.uid})`,
      actor_name: String(decoded.name || decoded.email || "Khách hàng"),
      actor_username: String(decoded.email || decoded.uid),
      actor_role: "customer",
      platform: "web2",
      metadata: { status: "locked" },
      created_at: FieldValue.serverTimestamp(),
      timestamp_ms: Date.now(),
    });

    return NextResponse.json({ ok: true, birthday });
  } catch (err) {
    console.error("complete-profile error:", err);
    return NextResponse.json(
      { error: "Không thể lưu ngày sinh lúc này, vui lòng thử lại." },
      { status: 500 }
    );
  }
}
