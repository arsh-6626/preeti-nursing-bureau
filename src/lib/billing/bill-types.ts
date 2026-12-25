export type PaymentMode = "Online" | "Cash";
export type BillDutyType = "12hr" | "24hr" | "12hr_day_night";

export interface StaffBreakdownItem {
  name: string;
  dailyRate: number;
  amount: number;
  percentOfTotal: number;
}

export interface BillRecord {
  id: string;
  serialNo: string;
  bureauName: string;
  paymentMode: PaymentMode;
  primaryStartDate: string; // YYYY-MM-DD
  primaryEndDate: string; // YYYY-MM-DD
  billingMonth: string; // e.g. "Dec 2026"

  // Client Details
  clientName: string;
  clientAddress: string;
  clientContact: string;

  // Staff & Daily Rates
  dutyType: BillDutyType;
  primaryStaffName: string;
  primaryStaffContact: string;
  totalDailyFee: number;
  bureauCommissionPerDay: number;

  // Duty & Attendance Log
  leaveStartDate: string;
  leaveEndDate: string;
  leaveDays: number;

  replacementStaffName: string;
  replacementStartDate: string;
  replacementEndDate: string;
  replacementDays: number;

  // Adjustments / Advance (negative for advance paid or discount)
  adjustments: number;

  // Optional per-staff daily rate split (when CSV specifies e.g. "700/600")
  staffRateHints?: number[];

  // Optional staffwise breakdown by name (from Staff Day / Staff Night columns)
  staffEntries?: {
    name: string;
    rate: number;
    days: number;
    grossAmount: number;
  }[];

  // Extra metadata / warnings from CSV import
  notes: string[];
  warnings: string[];
}

export interface ComputedBill {
  staffDailyRate: number;
  primaryDutyDays: number;
  netWorkingDays: number;
  primaryStaffFees: number;
  bureauCommissionTotal: number;
  replacementCharges: number;
  totalAmountPayable: number;
  totalStaffShare: number;
  bureauSharePercent: number;
  staffSharePercent: number;
  grandTotalPayable: number;
  staffBreakdown: StaffBreakdownItem[];
}

export interface PaymentFooterDetails {
  upi: string;
  accountHolder: string;
  accountNumber: string;
  bankAndBranch: string;
  ifsc: string;
  micrCode: string;
  note: string;
  qrCodeDataUrl?: string;
}

export const DEFAULT_PAYMENT_FOOTER: PaymentFooterDetails = {
  upi: "9312476156",
  accountHolder: "Santosh Bhanot",
  accountNumber: "617000100282984.00",
  bankAndBranch: "Punjab National Bank, Rana Pratap Bagh",
  ifsc: "PUNB0061700",
  micrCode: "110024027",
  note: "Kindly share the payment confirmation screenshot on WhatsApp upon completing the transfer.",
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Derives "mmm yyyy" (e.g. "Dec 2026") from a YYYY-MM-DD date string. */
export function deriveBillingMonth(startDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate.trim());
  if (!match) return "";
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const monthName = MONTH_NAMES[monthIdx];
  return monthName ? `${monthName} ${year}` : "";
}

/** Inclusive day count between two YYYY-MM-DD dates (End - Start + 1). */
export function calculateInclusiveDays(startDate: string, endDate: string): number {
  const s = Date.parse(`${startDate}T00:00:00Z`);
  const e = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0;
  return Math.round((e - s) / 86_400_000) + 1;
}

/** Splits staff names separated by "/" or "," into trimmed non-empty names. */
export function splitStaffNames(staffNames: string): string[] {
  return staffNames
    .split(/[/,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Computes all derived line items and settlement summary for a bill. */
export function computeBill(bill: BillRecord): ComputedBill {
  const totalDailyFee = Math.max(0, Number.isFinite(bill.totalDailyFee) ? bill.totalDailyFee : 0);
  const bureauCommissionPerDay = Math.max(0, Number.isFinite(bill.bureauCommissionPerDay) ? bill.bureauCommissionPerDay : 0);
  const staffDailyRate = Math.max(0, totalDailyFee - bureauCommissionPerDay);

  const primaryDutyDays = calculateInclusiveDays(bill.primaryStartDate, bill.primaryEndDate);
  const leaveDays = Math.max(0, Math.floor(Number.isFinite(bill.leaveDays) ? bill.leaveDays : 0));
  const replacementDays = Math.max(0, Math.floor(Number.isFinite(bill.replacementDays) ? bill.replacementDays : 0));
  const adjustments = Number.isFinite(bill.adjustments) ? bill.adjustments : 0;

  const netWorkingDays = Math.max(0, primaryDutyDays - leaveDays);
  const primaryStaffFees = round2(netWorkingDays * staffDailyRate);
  const bureauCommissionTotal = round2((netWorkingDays + replacementDays) * bureauCommissionPerDay);
  const replacementCharges = round2(replacementDays * staffDailyRate);
  const totalAmountPayable = round2(primaryStaffFees + bureauCommissionTotal + replacementCharges + adjustments);
  const totalStaffShare = round2(primaryStaffFees + replacementCharges);

  const denom = totalAmountPayable > 0 ? totalAmountPayable : 0;
  const bureauSharePercent = denom > 0 ? round2((bureauCommissionTotal / denom) * 100) : 0;
  const staffSharePercent = denom > 0 ? round2((totalStaffShare / denom) * 100) : 0;

  const staffNames = splitStaffNames(bill.primaryStaffName);
  const staffBreakdown = buildStaffBreakdown(staffNames, totalStaffShare, denom, bill.staffRateHints);

  return {
    staffDailyRate: round2(staffDailyRate),
    primaryDutyDays,
    netWorkingDays,
    primaryStaffFees,
    bureauCommissionTotal,
    replacementCharges,
    totalAmountPayable,
    totalStaffShare,
    bureauSharePercent,
    staffSharePercent,
    grandTotalPayable: totalAmountPayable,
    staffBreakdown,
  };
}

function buildStaffBreakdown(
  staffNames: string[],
  totalStaffShare: number,
  totalAmountPayable: number,
  rateHints?: number[],
): StaffBreakdownItem[] {
  if (staffNames.length === 0) return [];
  if (staffNames.length === 1) {
    return [
      {
        name: staffNames[0],
        dailyRate: rateHints?.[0] ?? 0,
        amount: totalStaffShare,
        percentOfTotal: totalAmountPayable > 0 ? round2((totalStaffShare / totalAmountPayable) * 100) : 0,
      },
    ];
  }

  // Use rate hints if their count matches the staff count and sum > 0
  const hasMatchingHints = rateHints && rateHints.length === staffNames.length && rateHints.reduce((a, b) => a + b, 0) > 0;
  const totalHintWeight = hasMatchingHints ? rateHints.reduce((a, b) => a + b, 0) : staffNames.length;

  let allocated = 0;
  return staffNames.map((name, idx) => {
    const isLast = idx === staffNames.length - 1;
    const weight = hasMatchingHints ? rateHints[idx] : 1;
    const amount = isLast ? round2(totalStaffShare - allocated) : round2((totalStaffShare * weight) / totalHintWeight);
    allocated = round2(allocated + amount);
    return {
      name,
      dailyRate: hasMatchingHints ? rateHints[idx] : 0,
      amount,
      percentOfTotal: totalAmountPayable > 0 ? round2((amount / totalAmountPayable) * 100) : 0,
    };
  });
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Formats number in Indian Rupee grouping (e.g. 30,000.00 or 30,000) without currency glyph issues. */
export function formatIndianAmount(amount: number, decimals = 2): string {
  const fixed = round2(amount).toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const sign = intPart.startsWith("-") ? "-" : "";
  const digits = intPart.replace("-", "");
  const formattedInt =
    digits.length <= 3
      ? digits
      : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${digits.slice(-3)}`;
  return decimals > 0 ? `${sign}${formattedInt}.${decPart}` : `${sign}${formattedInt}`;
}
