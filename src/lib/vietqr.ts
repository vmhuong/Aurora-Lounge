import { doc, getDoc } from "firebase/firestore";
import { db } from "./firebase";

export interface BankConfig {
  bankId: string;
  bankName: string;
  accountNo: string;
  accountName: string;
  accountNameDisplay: string;
}

export const DEFAULT_BANK_CONFIG: BankConfig = {
  bankId: "mbbank",
  bankName: "MB Bank",
  accountNo: "96813052005",
  accountName: "VU MANH HUONG",
  accountNameDisplay: "Vũ Mạnh Hưởng",
};

export async function getBankConfig(): Promise<BankConfig> {
  if (!db) return DEFAULT_BANK_CONFIG;
  try {
    const snap = await getDoc(doc(db, "settings", "payment"));
    if (snap.exists()) {
      const data = snap.data() || {};
      return {
        bankId: String(data.sepay_bank || DEFAULT_BANK_CONFIG.bankId).toLowerCase(),
        bankName: data.sepay_bank_name || DEFAULT_BANK_CONFIG.bankName,
        accountNo: String(data.sepay_account || DEFAULT_BANK_CONFIG.accountNo),
        accountName: String(data.account_name || DEFAULT_BANK_CONFIG.accountName),
        accountNameDisplay: String(
          data.account_name_display || DEFAULT_BANK_CONFIG.accountNameDisplay
        ),
      };
    }
  } catch {
    // use default MB Bank config
  }
  return DEFAULT_BANK_CONFIG;
}

export function buildMerchMemo(orderCode: string): string {
  const digits = String(orderCode || "").replace(/[^0-9]/g, "");
  if (digits) return `MER ${digits}`;
  const clean = String(orderCode || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return `MER ${clean}`;
}

export function getMerchVietQrUrl(
  amount: number,
  orderCode: string,
  config: BankConfig = DEFAULT_BANK_CONFIG
): string {
  const intAmount = Math.max(0, Math.round(Number(amount) || 0));
  const memo = encodeURIComponent(buildMerchMemo(orderCode));
  const accName = encodeURIComponent(config.accountName);
  return `https://img.vietqr.io/image/${config.bankId}-${config.accountNo}-compact2.png?amount=${intAmount}&addInfo=${memo}&accountName=${accName}`;
}
