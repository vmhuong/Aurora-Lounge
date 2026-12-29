import type { Firestore } from "firebase-admin/firestore";
import { normalizePhone } from "@/lib/format";

export const STAFF_DISCOUNT_RATE = 0.2;

export interface ActiveStaffPrivilege {
  id: string;
  name: string;
  username: string;
  role: string;
  roleLabel: string;
  phone: string;
  email: string;
  discountRate: number;
}

export function getStaffRoleLabel(role: unknown): string {
  const r = String(role || "").trim().toLowerCase();
  if (r === "admin" || r === "owner" || r === "superadmin") return "Quản trị viên";
  if (r === "manager" || r === "quanly" || r === "quan_ly" || r === "quản lý") return "Quản lý";
  if (r === "cashier" || r === "thungan" || r === "thu ngân") return "Thu ngân";
  if (r === "kitchen" || r === "bep" || r === "bếp") return "Bếp";
  if (r === "waiter" || r === "phucvu" || r === "phục vụ") return "Phục vụ";
  return "Nhân viên Aurora";
}

/**
 * Look up an active staff member by normalized phone number.
 * Single Source of Truth: if staff is marked inactive or deleted, privilege revokes immediately.
 */
export async function findActiveStaffByPhone(
  db: Firestore,
  rawPhone: unknown
): Promise<ActiveStaffPrivilege | null> {
  const phone = normalizePhone(String(rawPhone || ""));
  if (!phone || phone.length < 9) return null;

  // Fast path: indexed query on normalized phone
  const qSnap = await db.collection("staff").where("phone", "==", phone).limit(5).get();
  for (const docSnap of qSnap.docs) {
    const d = docSnap.data() || {};
    const status = String(d.status || "active").toLowerCase();
    if (status === "inactive" || status === "disabled" || d.active === false) continue;
    return {
      id: docSnap.id,
      name: String(d.name || d.username || "Nhân viên Aurora").trim(),
      username: String(d.username || "").trim(),
      role: String(d.role || "staff").trim().toLowerCase(),
      roleLabel: getStaffRoleLabel(d.role),
      phone,
      email: String(d.email || "").trim().toLowerCase(),
      discountRate: STAFF_DISCOUNT_RATE,
    };
  }

  return null;
}
