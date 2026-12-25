import { calculateInclusiveDays, deriveBillingMonth, type BillRecord, type PaymentMode } from "./bill-types";

export interface ParseDefaults {
  bureauName: string;
  primaryStartDate: string;
  primaryEndDate: string;
  defaultBureauCommissionPerDay: number;
}

export interface ParsedCsvResult {
  bills: BillRecord[];
  skippedRows: number;
  delimiter: "tab" | "comma";
}

/** Parses Indian-formatted numbers like "8,35,000.00", "₹2,800.00", "30,000" -> number | null. */
export function parseIndianNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[₹,\s]/g, "")
    .replace(/^rs\.?/i, "")
    .trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parses the "@" rate column such as:
 * - "1,000" -> totalDailyFee: 1000, rateHints: [1000]
 * - "700*2" / "700 x 2" -> totalDailyFee: 1400, rateHints: [700, 700]
 * - "700/600" -> totalDailyFee: 1300, rateHints: [700, 600]
 * - "800 x 1" -> totalDailyFee: 800, rateHints: [800]
 */
export function parseRateExpression(raw: string | undefined): { totalDailyFee: number | null; rateHints: number[] } {
  if (!raw) return { totalDailyFee: null, rateHints: [] };
  const text = raw.replace(/[₹,\s]/g, "").trim();
  if (!text) return { totalDailyFee: null, rateHints: [] };

  // Pattern: 700*2 or 700x2 or 700X2
  const multMatch = /^(\d+(?:\.\d+)?)[*xX](\d+)$/.exec(text);
  if (multMatch) {
    const unit = Number(multMatch[1]);
    const count = Number(multMatch[2]);
    if (Number.isFinite(unit) && Number.isFinite(count) && count > 0) {
      return {
        totalDailyFee: unit * count,
        rateHints: Array.from({ length: count }, () => unit),
      };
    }
  }

  // Pattern: 700/600 (multiple staff with different daily rates)
  if (text.includes("/")) {
    const parts = text.split("/").map((p) => Number(p.trim()));
    if (parts.length > 1 && parts.every((p) => Number.isFinite(p) && p > 0)) {
      return {
        totalDailyFee: parts.reduce((a, b) => a + b, 0),
        rateHints: parts,
      };
    }
  }

  const single = Number(text);
  if (Number.isFinite(single) && single >= 0) {
    return { totalDailyFee: single, rateHints: [single] };
  }

  return { totalDailyFee: null, rateHints: [] };
}

/** Parses RFC-4180 CSV or TSV text into a 2D array of trimmed cell strings. */
export function parseDelimitedRows(input: string): { rows: string[][]; delimiter: "tab" | "comma" } {
  const normalized = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const firstNonEmptyLine = normalized.split("\n").find((l) => l.trim().length > 0) ?? "";
  const delimiter: "tab" | "comma" = firstNonEmptyLine.includes("\t") ? "tab" : "comma";

  if (delimiter === "tab") {
    const rows = normalized
      .split("\n")
      .map((line) => line.split("\t").map((cell) => cell.trim()));
    return { rows, delimiter };
  }

  // Proper CSV state-machine parser handling quoted fields & escaped quotes
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  return { rows, delimiter };
}

interface ColumnMap {
  serialNo: number;
  customerName: number;
  phoneNumber: number;
  address: number;
  rate: number;
  totalAmount: number;
  staffAmount: number;
  commission: number;
  paymentMode: number;
  staffName: number;
  maxKnownIndex: number;
}

function detectColumns(headerRow: string[]): ColumnMap | null {
  const norm = headerRow.map((h) => h.toLowerCase().replace(/[^a-z0-9@]/g, ""));
  const findCol = (candidates: string[]) => norm.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const customerName = findCol(["customername", "clientname", "customer", "client", "name"]);
  if (customerName === -1) return null;

  const serialNo = findCol(["sno", "slno", "serial", "#"]);
  const phoneNumber = findCol(["phonenumber", "phone", "contact", "mobile"]);
  const address = findCol(["address", "addr"]);
  const rate = findCol(["@", "rate", "dailyfee", "totaldailyfee"]);
  const totalAmount = findCol(["totalamount", "totalpayable", "total", "amount"]);
  const staffAmount = findCol(["staffamount", "stafffees", "staffshare", "staff"]);
  const commission = findCol(["commision", "commission", "bureaucommission"]);
  const paymentMode = findCol(["modeofpayment", "paymentmode", "mode"]);
  const staffName = findCol(["staffname", "caregiver", "primarystaff"]);

  const indices = [serialNo, customerName, phoneNumber, address, rate, totalAmount, staffAmount, commission, paymentMode, staffName].filter(
    (i) => i >= 0,
  );

  return {
    serialNo,
    customerName,
    phoneNumber,
    address,
    rate,
    totalAmount,
    staffAmount,
    commission,
    paymentMode,
    staffName,
    maxKnownIndex: indices.length > 0 ? Math.max(...indices) : 0,
  };
}

function addDays(isoDate: string, daysToAdd: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  const d = new Date(ms + daysToAdd * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function parsePaymentMode(raw: string | undefined): PaymentMode {
  if (!raw) return "Online";
  return raw.trim().toLowerCase() === "cash" ? "Cash" : "Online";
}

export function parseCustomerBillsCsv(input: string, defaults: ParseDefaults): ParsedCsvResult {
  const { rows, delimiter } = parseDelimitedRows(input);
  if (rows.length === 0) return { bills: [], skippedRows: 0, delimiter };

  let headerIdx = -1;
  let cols: ColumnMap | null = null;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const detected = detectColumns(rows[i]);
    if (detected) {
      headerIdx = i;
      cols = detected;
      break;
    }
  }

  // Fallback to standard 10-column order if no header row was detected
  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  const map: ColumnMap = cols ?? {
    serialNo: 0,
    customerName: 1,
    phoneNumber: 2,
    address: 3,
    rate: 4,
    totalAmount: 5,
    staffAmount: 6,
    commission: 7,
    paymentMode: 8,
    staffName: 9,
    maxKnownIndex: 9,
  };

  const defaultDays = Math.max(1, calculateInclusiveDays(defaults.primaryStartDate, defaults.primaryEndDate) || 30);
  const bills: BillRecord[] = [];
  let skippedRows = 0;

  for (let r = startRow; r < rows.length; r++) {
    const row = rows[r];
    if (row.every((c) => c === "")) {
      skippedRows++;
      continue;
    }

    const serialRaw = map.serialNo >= 0 ? (row[map.serialNo] ?? "") : "";
    const customerName = (row[map.customerName] ?? "").trim();

    // Skip summary/total rows or empty customer rows
    if (!customerName || /^total$/i.test(customerName) || /^total$/i.test(serialRaw)) {
      skippedRows++;
      continue;
    }

    const phone = map.phoneNumber >= 0 ? (row[map.phoneNumber] ?? "").trim() : "";
    const address = map.address >= 0 ? (row[map.address] ?? "").trim() : "";
    const rateRaw = map.rate >= 0 ? row[map.rate] : "";
    const totalRaw = map.totalAmount >= 0 ? row[map.totalAmount] : "";
    const staffAmountRaw = map.staffAmount >= 0 ? row[map.staffAmount] : "";
    const commissionRaw = map.commission >= 0 ? row[map.commission] : "";
    const modeRaw = map.paymentMode >= 0 ? row[map.paymentMode] : "";
    const staffName = map.staffName >= 0 ? (row[map.staffName] ?? "").trim() : "";

    const extraNotes = row
      .slice(map.maxKnownIndex + 1)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsedRate = parseRateExpression(rateRaw);
    const csvTotalRaw = parseIndianNumber(totalRaw);
    const csvStaffRaw = parseIndianNumber(staffAmountRaw);
    const csvCommissionRaw = parseIndianNumber(commissionRaw);

    // Blank numeric cells evaluate to 0 (per ONLINE NOV26 sheet rules)
    const csvTotal = csvTotalRaw ?? 0;
    const csvStaff = csvStaffRaw ?? 0;
    const csvCommission = csvCommissionRaw ?? 0;
    const hasExplicitCommission = csvCommissionRaw !== null;

    const warnings: string[] = [];
    const primaryStartDate = defaults.primaryStartDate;
    let primaryEndDate = defaults.primaryEndDate;
    let leaveDays = 0;
    let totalDailyFee = parsedRate.totalDailyFee ?? 0;
    let bureauCommissionPerDay = 0;
    let adjustments = 0;

    if (csvTotal === 0 && csvStaff === 0 && csvCommission === 0) {
      // Blank Total/Staff/Commission evaluate to 0
      primaryEndDate = "";
      leaveDays = 0;
      warnings.push("Total Amount blank in CSV (evaluated as 0).");
    } else if (totalDailyFee > 0 && csvTotal > 0) {
      // Check if csvTotal / totalDailyFee gives a clean integer number of days (1..31)
      const exactDays = csvTotal / totalDailyFee;
      const roundedDays = Math.round(exactDays);
      if (Math.abs(exactDays - roundedDays) < 0.001 && roundedDays >= 1 && roundedDays <= 31) {
        primaryEndDate = addDays(primaryStartDate, roundedDays - 1);
        const totalComm = hasExplicitCommission ? csvCommission : Math.max(0, csvTotal - csvStaff);
        bureauCommissionPerDay = Math.round((totalComm / roundedDays) * 100) / 100;
      } else if (csvTotal < totalDailyFee || (csvStaff === 0 && csvCommission === 0)) {
        // Flat / partial balance (e.g., Vandana ₹600 with @ 700 x 2, Bandita Singhal ₹2,800 with @ 800 x 1)
        primaryEndDate = primaryStartDate;
        totalDailyFee = csvTotal;
        bureauCommissionPerDay = csvCommission;
      } else {
        // Total doesn't divide evenly by daily rate (e.g. Bandita Singhal ₹2,800 with @ 800 x 1)
        const activeDays = defaultDays;
        bureauCommissionPerDay = Math.round((csvCommission / activeDays) * 100) / 100;
        const computedBeforeAdj = activeDays * totalDailyFee;
        adjustments = Math.round((csvTotal - computedBeforeAdj) * 100) / 100;
      }
    } else if (totalDailyFee === 0 && csvTotal > 0) {
      // No "@" rate provided, only a Total Amount (e.g. Ashna Aggarwal 2,800.00, Manu Verma 14,700.00)
      primaryEndDate = primaryStartDate; // 1 day flat entry
      totalDailyFee = csvTotal;
      bureauCommissionPerDay = csvCommission;
      warnings.push("Daily rate (@) blank in CSV; treated as 1-day flat bill.");
    } else {
      warnings.push("Rate (@) and Total Amount blank in CSV (evaluated as 0).");
    }

    if (extraNotes.some((n) => /uncertain/i.test(n))) {
      warnings.push("Marked uncertain in CSV notes.");
    }

    bills.push({
      id: `bill-${r}-${bills.length + 1}`,
      serialNo: serialRaw || String(bills.length + 1),
      bureauName: defaults.bureauName,
      paymentMode: parsePaymentMode(modeRaw),
      primaryStartDate,
      primaryEndDate,
      billingMonth: deriveBillingMonth(primaryStartDate),
      clientName: customerName,
      clientAddress: address,
      clientContact: phone,
      primaryStaffName: staffName || "Assigned Staff",
      primaryStaffContact: "",
      totalDailyFee,
      bureauCommissionPerDay,
      leaveStartDate: "",
      leaveEndDate: "",
      leaveDays,
      replacementStaffName: "",
      replacementStartDate: "",
      replacementEndDate: "",
      replacementDays: 0,
      adjustments,
      staffRateHints: parsedRate.rateHints.length > 0 ? parsedRate.rateHints : undefined,
      notes: extraNotes,
      warnings,
    });
  }

  return { bills, skippedRows, delimiter };
}
