import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { normalizePhone } from "@/lib/format";
import { resolveCustomerDocRef } from "@/lib/customer-lookup";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { adminAuth, adminDb } = await getAdminServices();
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userSnap = await adminDb.collection("users").doc(decoded.uid).get();
    const uData = userSnap.exists ? userSnap.data() || {} : {};
    const linkedPhone = normalizePhone(uData.linked_phone);

    const birthday =
      typeof uData.birthday === "string" && uData.birthday.trim()
        ? uData.birthday.trim()
        : null;
    const phoneChangeCount =
      typeof uData.phone_change_count === "number" ? uData.phone_change_count : 0;
    const savedPhone = typeof uData.saved_phone === "string" ? uData.saved_phone : "";
    const savedAddress = typeof uData.saved_address === "string" ? uData.saved_address : "";

    if (!linkedPhone) {
      return NextResponse.json({
        ok: true,
        linkedPhone: null,
        points: Number(uData.points_balance || 0),
        totalSpend: 0,
        birthday,
        phoneChangeCount,
        savedPhone,
        savedAddress,
        isStaff: false,
        staff: null,
      });
    }

    const [resolvedCust, staff] = await Promise.all([
      resolveCustomerDocRef(adminDb, linkedPhone),
      findActiveStaffByPhone(adminDb, linkedPhone),
    ]);

    const cData = resolvedCust?.snap?.exists ? resolvedCust.snap.data() || null : null;
    const points = Number(cData?.points ?? cData?.points_balance ?? uData.points_balance ?? 0);
    const totalSpend = Number(cData?.total_spend ?? cData?.totalSpend ?? 0);

    return NextResponse.json({
      ok: true,
      linkedPhone,
      points,
      totalSpend,
      birthday,
      phoneChangeCount,
      savedPhone,
      savedAddress,
      isStaff: Boolean(staff),
      staff: staff
        ? {
            name: staff.name,
            role: staff.role,
            roleLabel: staff.roleLabel,
            discountRate: staff.discountRate,
          }
        : null,
    });
  } catch (err) {
    console.error("member/summary API error:", err);
    return NextResponse.json({ error: "Không thể tải thông tin thành viên." }, { status: 500 });
  }
}
