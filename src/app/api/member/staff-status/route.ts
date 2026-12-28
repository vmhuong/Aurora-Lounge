import { NextResponse } from "next/server";
import { getAdminServices } from "@/lib/firebase-admin";
import { findActiveStaffByPhone } from "@/lib/staff-privilege";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!idToken) {
      return NextResponse.json({ ok: true, isStaff: false, staff: null });
    }

    const { adminAuth, adminDb } = await getAdminServices();
    const decoded = await adminAuth.verifyIdToken(idToken).catch(() => null);
    if (!decoded) {
      return NextResponse.json({ ok: true, isStaff: false, staff: null });
    }

    const userSnap = await adminDb.collection("users").doc(decoded.uid).get();
    const linkedPhone = userSnap.exists ? userSnap.data()?.linked_phone : null;
    if (!linkedPhone) {
      return NextResponse.json({ ok: true, isStaff: false, staff: null });
    }

    const staff = await findActiveStaffByPhone(adminDb, linkedPhone);
    return NextResponse.json({
      ok: true,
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
    console.error("member/staff-status error:", err);
    return NextResponse.json({ ok: true, isStaff: false, staff: null });
  }
}
