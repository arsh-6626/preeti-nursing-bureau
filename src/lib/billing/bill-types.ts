export type PaymentMode = "Online" | "Cash";
export type BillDutyType = "12hr" | "24hr" | "12hr_day_night";

export const DUTY_TYPE_LABELS: Record<BillDutyType, string> = {
  "12hr": "12 hrs × 1",
  "12hr_day_night": "12 hrs × 2 (Day + Night)",
  "24hr": "24 hrs",
};

export interface ShiftAccount {
  staffName: string;
  staffDailyRate: number;      // @ Staff Day / @ Staff Night
  commissionDailyRate: number; // @ Comm. Day / @ Comm. Night
  totalDailyRate: number;      // @ Day Total / @ Night Total
  duties: number;              // Day Duties / Night Duties
  grossAmount: number;         // Day Gross / Night Gross
  staffGrossPay: number;       // Day Gross Pay / Night Gross Pay
  commissionTotal: number;     // Day Commission / Night Commission
  clientAdvance: number;       // Day Adv (Client) / Night Adv (Client)
  bureauAdvance: number;       // Day Adv (Bureau) / Night Adv (Bureau)
  staffNetPay: number;         // Day Staff Net / Night Staff Net
}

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
  // Payment mode & per-bill account name (matched against saved QR/bank accounts)
  paymentMode: PaymentMode;
  accountName?: string;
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

  // Structured Day / Night accounts (from the 35-column CSV/TSV format)
  dayAccount?: ShiftAccount;
  nightAccount?: ShiftAccount;
  clientAdvances?: number;
  bureauAdvances?: number;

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

  // Final bill summary fields
  totalDueAmount: number;
  advancesPaidByClient: number;
  balance: number;
  payableToDayStaff: number;
  payableToNightStaff: number;
  bureauCommission: number;
  bureauAdvances: number;
  totalPayableToBureau: number;

  // Derived Day / Night account totals (populated when structured accounts exist)
  dayGross: number;
  nightGross: number;
  dayDuties: number;
  nightDuties: number;
  dayStaffGrossPay: number;
  nightStaffGrossPay: number;
  dayCommissionTotal: number;
  nightCommissionTotal: number;
  dayAdvClient: number;
  nightAdvClient: number;
  dayAdvBureau: number;
  nightAdvBureau: number;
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

export interface PaymentAccountOption {
  id: string;
  accountName: string;
  upiId: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  bankAndBranch: string | null;
  ifsc: string | null;
  micrCode: string | null;
  qrImageData: string;
  isDefault?: boolean;
}

/** Finds a saved payment account matching the CSV account name (case-insensitive exact, then partial). */
export function matchPaymentAccount(
  accountName: string | undefined,
  accounts: PaymentAccountOption[],
): PaymentAccountOption | null {
  const query = accountName?.trim().toLowerCase() ?? "";
  if (!query || accounts.length === 0) return null;
  const exact = accounts.find((a) => a.accountName.trim().toLowerCase() === query);
  if (exact) return exact;
  return accounts.find((a) => {
    const name = a.accountName.trim().toLowerCase();
    return name.includes(query) || query.includes(name);
  }) ?? null;
}

/** Resolves the payment footer details for a specific bill using its accountName column. */
export function resolvePaymentFooterForBill(
  bill: Pick<BillRecord, "accountName">,
  accounts: PaymentAccountOption[],
  fallback: PaymentFooterDetails = DEFAULT_PAYMENT_FOOTER,
): PaymentFooterDetails {
  const matched = matchPaymentAccount(bill.accountName, accounts);
  if (!matched) return fallback;
  return {
    ...DEFAULT_PAYMENT_FOOTER,
    upi: matched.upiId || fallback.upi,
    accountHolder: matched.accountHolder || fallback.accountHolder,
    accountNumber: matched.accountNumber || fallback.accountNumber,
    bankAndBranch: matched.bankAndBranch || fallback.bankAndBranch,
    ifsc: matched.ifsc || fallback.ifsc,
    micrCode: matched.micrCode || fallback.micrCode,
    note: fallback.note,
    qrCodeDataUrl: matched.qrImageData || undefined,
  };
}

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
  if (bill.dayAccount || bill.nightAccount) {
    return computeStructuredBill(bill);
  }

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

  const extraCharge = adjustments > 0 ? adjustments : 0;
  const clientAdvFromAdj = adjustments < 0 ? Math.abs(adjustments) : 0;
  const totalDueAmount = round2(primaryStaffFees + bureauCommissionTotal + replacementCharges + extraCharge);
  const advancesPaidByClient = round2((bill.clientAdvances ?? 0) + clientAdvFromAdj);
  const balance = round2(totalDueAmount - advancesPaidByClient);
  const bureauAdvances = round2(bill.bureauAdvances ?? 0);
  const totalPayableToBureau = round2(bureauCommissionTotal + bureauAdvances);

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

    totalDueAmount,
    advancesPaidByClient,
    balance,
    payableToDayStaff: totalStaffShare,
    payableToNightStaff: 0,
    bureauCommission: bureauCommissionTotal,
    bureauAdvances,
    totalPayableToBureau,

    dayGross: totalDueAmount,
    nightGross: 0,
    dayDuties: netWorkingDays,
    nightDuties: 0,
    dayStaffGrossPay: totalStaffShare,
    nightStaffGrossPay: 0,
    dayCommissionTotal: bureauCommissionTotal,
    nightCommissionTotal: 0,
    dayAdvClient: advancesPaidByClient,
    nightAdvClient: 0,
    dayAdvBureau: bureauAdvances,
    nightAdvBureau: 0,
  };
}

function safeNonNeg(n: number | undefined): number {
  return Math.max(0, Number.isFinite(n) ? (n as number) : 0);
}

function computeStructuredBill(bill: BillRecord): ComputedBill {
  const day = bill.dayAccount;
  const night = bill.nightAccount;

  const dayDuties = Math.floor(safeNonNeg(day?.duties));
  const dayStaffRate = safeNonNeg(day?.staffDailyRate);
  const dayCommRate = safeNonNeg(day?.commissionDailyRate);
  const dayTotalRate = day?.totalDailyRate && day.totalDailyRate > 0 ? day.totalDailyRate : round2(dayStaffRate + dayCommRate);
  const dayGross = dayDuties > 0 && dayTotalRate > 0 ? round2(dayDuties * dayTotalRate) : round2(safeNonNeg(day?.grossAmount));
  const dayStaffGrossPay = dayDuties > 0 && dayStaffRate > 0 ? round2(dayDuties * dayStaffRate) : round2(safeNonNeg(day?.staffGrossPay));
  const dayCommissionTotal = dayDuties > 0 && dayCommRate > 0 ? round2(dayDuties * dayCommRate) : round2(safeNonNeg(day?.commissionTotal));
  const dayAdvClient = round2(safeNonNeg(day?.clientAdvance));
  const dayAdvBureau = round2(safeNonNeg(day?.bureauAdvance));
  const payableToDayStaff = round2(dayStaffGrossPay - dayAdvClient - dayAdvBureau);

  const nightDuties = Math.floor(safeNonNeg(night?.duties));
  const nightStaffRate = safeNonNeg(night?.staffDailyRate);
  const nightCommRate = safeNonNeg(night?.commissionDailyRate);
  const nightTotalRate = night?.totalDailyRate && night.totalDailyRate > 0 ? night.totalDailyRate : round2(nightStaffRate + nightCommRate);
  const nightGross = nightDuties > 0 && nightTotalRate > 0 ? round2(nightDuties * nightTotalRate) : round2(safeNonNeg(night?.grossAmount));
  const nightStaffGrossPay = nightDuties > 0 && nightStaffRate > 0 ? round2(nightDuties * nightStaffRate) : round2(safeNonNeg(night?.staffGrossPay));
  const nightCommissionTotal = nightDuties > 0 && nightCommRate > 0 ? round2(nightDuties * nightCommRate) : round2(safeNonNeg(night?.commissionTotal));
  const nightAdvClient = round2(safeNonNeg(night?.clientAdvance));
  const nightAdvBureau = round2(safeNonNeg(night?.bureauAdvance));
  const payableToNightStaff = round2(nightStaffGrossPay - nightAdvClient - nightAdvBureau);

  const totalDueAmount = round2(dayGross + nightGross);
  const sumClientAdv = round2(dayAdvClient + nightAdvClient);
  const advancesPaidByClient = sumClientAdv > 0 ? sumClientAdv : round2(safeNonNeg(bill.clientAdvances));
  const balance = round2(totalDueAmount - advancesPaidByClient);

  const bureauCommission = round2(dayCommissionTotal + nightCommissionTotal);
  const sumBureauAdv = round2(dayAdvBureau + nightAdvBureau);
  const bureauAdvances = sumBureauAdv > 0 ? sumBureauAdv : round2(safeNonNeg(bill.bureauAdvances));
  const totalPayableToBureau = round2(bureauCommission + bureauAdvances);
  const totalAmountPayable = round2(balance + totalPayableToBureau);

  const totalStaffNet = round2(payableToDayStaff + payableToNightStaff);
  const totalDuties = dayDuties + nightDuties;
  const denom = balance > 0 ? balance : totalDueAmount > 0 ? totalDueAmount : 0;

  const staffBreakdown: StaffBreakdownItem[] = [];
  if (day && (day.staffName || dayDuties > 0 || dayGross > 0)) {
    staffBreakdown.push({
      name: day.staffName || "Day Staff",
      dailyRate: round2(dayStaffRate),
      amount: payableToDayStaff,
      percentOfTotal: denom > 0 ? round2((payableToDayStaff / denom) * 100) : 0,
    });
  }
  if (night && (night.staffName || nightDuties > 0 || nightGross > 0)) {
    staffBreakdown.push({
      name: night.staffName || "Night Staff",
      dailyRate: round2(nightStaffRate),
      amount: payableToNightStaff,
      percentOfTotal: denom > 0 ? round2((payableToNightStaff / denom) * 100) : 0,
    });
  }

  return {
    staffDailyRate: round2(dayStaffRate || nightStaffRate),
    primaryDutyDays: totalDuties,
    netWorkingDays: totalDuties,
    primaryStaffFees: round2(dayStaffGrossPay + nightStaffGrossPay),
    bureauCommissionTotal: bureauCommission,
    replacementCharges: 0,
    totalAmountPayable,
    totalStaffShare: totalStaffNet,
    bureauSharePercent: denom > 0 ? round2((bureauCommission / denom) * 100) : 0,
    staffSharePercent: denom > 0 ? round2((totalStaffNet / denom) * 100) : 0,
    grandTotalPayable: totalAmountPayable,
    staffBreakdown,

    totalDueAmount,
    advancesPaidByClient,
    balance,
    payableToDayStaff,
    payableToNightStaff,
    bureauCommission,
    bureauAdvances,
    totalPayableToBureau,

    dayGross,
    nightGross,
    dayDuties,
    nightDuties,
    dayStaffGrossPay,
    nightStaffGrossPay,
    dayCommissionTotal,
    nightCommissionTotal,
    dayAdvClient,
    nightAdvClient,
    dayAdvBureau,
    nightAdvBureau,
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
