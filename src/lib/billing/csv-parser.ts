import { calculateInclusiveDays, deriveBillingMonth, type BillDutyType, type BillRecord, type PaymentMode } from "./bill-types";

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

/** Parses RFC-4180 CSV, TSV, or multi-space-aligned text into a 2D array of trimmed cell strings. */
export function parseDelimitedRows(input: string): { rows: string[][]; delimiter: "tab" | "comma" } {
  const normalized = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const firstNonEmptyLine = normalized.split("\n").find((l) => l.trim().length > 0) ?? "";

  if (firstNonEmptyLine.includes("\t")) {
    const rows = normalized
      .split("\n")
      .map((line) => line.split("\t").map((cell) => cell.trim()));
    return { rows, delimiter: "tab" };
  }

  if (!firstNonEmptyLine.includes(",") && /\s{2,}/.test(firstNonEmptyLine)) {
    const rows = normalized
      .split("\n")
      .map((line) => line.split(/\s{2,}/).map((cell) => cell.trim()));
    return { rows, delimiter: "tab" };
  }

  const delimiter: "tab" | "comma" = "comma";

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
  numDays: number;
  numLeaves: number;
  totalAmount: number;
  advanceByClient: number;
  commission: number;
  payableAmount: number;
  staffAmount: number;
  paymentMode: number;
  dutyType: number;
  staffDay: number;
  dayRate: number;
  dayWorkingDays: number;
  dayGrossAmount: number;
  staffNight: number;
  nightRate: number;
  nightWorkingDays: number;
  nightGrossAmount: number;
  staffName: number;
  maxKnownIndex: number;
}

function detectColumns(headerRow: string[]): ColumnMap | null {
  const norm = headerRow.map((h) => h.toLowerCase().replace(/[^a-z0-9@]/g, ""));
  const findCol = (candidates: string[], exclude: string[] = []) => {
    for (const c of candidates) {
      const exact = norm.findIndex((h) => h === c);
      if (exact !== -1) return exact;
    }
    for (const c of candidates) {
      const partial = norm.findIndex((h) => h.includes(c) && !exclude.some((ex) => h.includes(ex)));
      if (partial !== -1) return partial;
    }
    return -1;
  };

  const customerName = findCol(["customername", "clientname", "customer", "client", "name"], ["staff", "account"]);
  if (customerName === -1) return null;

  const serialNo = findCol(["sno", "slno", "serial", "#"]);
  const phoneNumber = findCol(["phonenumber", "phone", "contact", "mobile"]);
  const address = findCol(["address", "addr"]);
  const rate = findCol(["@", "rate", "dailyfee", "totaldailyfee"], ["day", "night"]);
  const numDays = findCol(["noofdays", "numberofdays", "dutydays", "primarydays", "days"], ["working", "night", "leave"]);
  const numLeaves = findCol(["noofleaves", "numberofleaves", "leaves", "daysoff", "leavedays"]);
  const totalAmount = findCol(["totalamount", "total"], ["payabletobureau", "payabletostaff", "staff", "advance", "gross"]);
  const advanceByClient = findCol(["totaladvancebyclient", "advancebyclient", "clientadvance"], ["preeti", "bureau", "day", "night"]);
  const commission = findCol([
    "totalamountpayabletobureau",
    "payabletobureau",
    "bureauamount",
    "commision",
    "commission",
    "bureaucommission",
  ]);
  const payableAmount = findCol(["payableamount", "netpayable"], ["bureau", "staff"]);
  const staffAmount = findCol(
    ["totalstaffamount", "totalamountpayabletostaff", "payabletostaff", "staffamount", "stafffees", "staffshare", "staff"],
    ["staffname", "staffday", "staffnight", "daystaff", "nightstaff"],
  );
  const paymentMode = findCol(["modeofpayment", "paymentmode", "mode"]);
  const dutyType = findCol(["dutytype", "shifttype"]);
  const staffDay = findCol(["staffday", "daystaff"]);
  const dayRate = findCol(["dayrate"]);
  const dayWorkingDays = findCol(["dayworkingdays"]);
  const dayGrossAmount = findCol(["daygrossamount"]);
  const staffNight = findCol(["staffnight", "nightstaff"]);
  const nightRate = findCol(["nightrate"]);
  const nightWorkingDays = findCol(["nightworkingdays"]);
  const nightGrossAmount = findCol(["nightgrossamount"]);
  const staffName = findCol(["staffname", "caregiver", "primarystaff"]);

  const indices = [
    serialNo,
    customerName,
    phoneNumber,
    address,
    rate,
    numDays,
    numLeaves,
    totalAmount,
    advanceByClient,
    commission,
    payableAmount,
    staffAmount,
    paymentMode,
    dutyType,
    staffDay,
    dayRate,
    dayWorkingDays,
    dayGrossAmount,
    staffNight,
    nightRate,
    nightWorkingDays,
    nightGrossAmount,
    staffName,
  ].filter((i) => i >= 0);

  return {
    serialNo,
    customerName,
    phoneNumber,
    address,
    rate,
    numDays,
    numLeaves,
    totalAmount,
    advanceByClient,
    commission,
    payableAmount,
    staffAmount,
    paymentMode,
    dutyType,
    staffDay,
    dayRate,
    dayWorkingDays,
    dayGrossAmount,
    staffNight,
    nightRate,
    nightWorkingDays,
    nightGrossAmount,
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

function parseDutyType(raw: string, hasDayAndNightStaff: boolean): BillDutyType {
  if (hasDayAndNightStaff) return "12hr_day_night";
  const lower = raw.trim().toLowerCase();
  if (/day.*night|night.*day|12\s*\+\s*12|dual/.test(lower)) return "12hr_day_night";
  if (/\b12\b/.test(lower)) return "12hr";
  return "24hr";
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
    numDays: -1,
    numLeaves: -1,
    totalAmount: 5,
    advanceByClient: -1,
    commission: 7,
    payableAmount: -1,
    staffAmount: 6,
    paymentMode: 8,
    dutyType: -1,
    staffDay: -1,
    dayRate: -1,
    dayWorkingDays: -1,
    dayGrossAmount: -1,
    staffNight: -1,
    nightRate: -1,
    nightWorkingDays: -1,
    nightGrossAmount: -1,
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
    const numDaysRaw = map.numDays >= 0 ? row[map.numDays] : "";
    const numLeavesRaw = map.numLeaves >= 0 ? row[map.numLeaves] : "";
    const totalRaw = map.totalAmount >= 0 ? row[map.totalAmount] : "";
    const advanceClientRaw = map.advanceByClient >= 0 ? row[map.advanceByClient] : "";
    const staffAmountRaw = map.staffAmount >= 0 ? row[map.staffAmount] : "";
    const commissionRaw = map.commission >= 0 ? row[map.commission] : "";
    const payableRaw = map.payableAmount >= 0 ? row[map.payableAmount] : "";
    const modeRaw = map.paymentMode >= 0 ? row[map.paymentMode] : "";
    const dutyTypeRaw = map.dutyType >= 0 ? (row[map.dutyType] ?? "").trim() : "";
    const staffDayRaw = map.staffDay >= 0 ? (row[map.staffDay] ?? "").trim() : "";
    const staffNightRaw = map.staffNight >= 0 ? (row[map.staffNight] ?? "").trim() : "";
    const staffNameCol = map.staffName >= 0 ? (row[map.staffName] ?? "").trim() : "";

    const staffEntries: { name: string; rate: number; days: number; grossAmount: number }[] = [];
    if (staffDayRaw) {
      staffEntries.push({
        name: staffDayRaw,
        rate: parseIndianNumber(map.dayRate >= 0 ? row[map.dayRate] : "") ?? 0,
        days: parseIndianNumber(map.dayWorkingDays >= 0 ? row[map.dayWorkingDays] : "") ?? 0,
        grossAmount: parseIndianNumber(map.dayGrossAmount >= 0 ? row[map.dayGrossAmount] : "") ?? 0,
      });
    }
    if (staffNightRaw) {
      staffEntries.push({
        name: staffNightRaw,
        rate: parseIndianNumber(map.nightRate >= 0 ? row[map.nightRate] : "") ?? 0,
        days: parseIndianNumber(map.nightWorkingDays >= 0 ? row[map.nightWorkingDays] : "") ?? 0,
        grossAmount: parseIndianNumber(map.nightGrossAmount >= 0 ? row[map.nightGrossAmount] : "") ?? 0,
      });
    }

    const combinedDayNight = [staffDayRaw, staffNightRaw].filter(Boolean).join(" / ");
    const staffName = combinedDayNight || staffNameCol;
    const dutyType = parseDutyType(dutyTypeRaw, Boolean(staffDayRaw && staffNightRaw));

    const extraNotes = [
      ...row
        .slice(map.maxKnownIndex + 1)
        .map((s) => s.trim())
        .filter(Boolean),
    ];

    const parsedRate = parseRateExpression(rateRaw);
    const csvDaysRaw = parseIndianNumber(numDaysRaw);
    const csvLeavesRaw = parseIndianNumber(numLeavesRaw);
    const csvTotalRaw = parseIndianNumber(totalRaw);
    const csvAdvanceClientRaw = parseIndianNumber(advanceClientRaw);
    const csvStaffRaw = parseIndianNumber(staffAmountRaw);
    const csvCommissionRaw = parseIndianNumber(commissionRaw);
    const csvPayableRaw = parseIndianNumber(payableRaw);

    // Blank numeric cells evaluate to 0 (per ONLINE NOV26 sheet rules)
    const csvTotal = csvTotalRaw ?? 0;
    const csvAdvanceClient = csvAdvanceClientRaw ?? 0;
    const csvStaff = csvStaffRaw ?? 0;
    const csvCommission = csvCommissionRaw ?? 0;
    const hasExplicitDays = map.numDays >= 0 && csvDaysRaw !== null;
    const hasExplicitCommission = csvCommissionRaw !== null;

    const warnings: string[] = [];
    const primaryStartDate = defaults.primaryStartDate;
    let primaryEndDate = defaults.primaryEndDate;
    let leaveDays = 0;
    let totalDailyFee = parsedRate.totalDailyFee ?? 0;
    let bureauCommissionPerDay = 0;
    let adjustments = csvAdvanceClient !== 0 ? -Math.abs(csvAdvanceClient) : 0;

    if (hasExplicitDays) {
      const pDays = Math.max(0, Math.floor(csvDaysRaw ?? 0));
      leaveDays = Math.max(0, Math.floor(csvLeavesRaw ?? 0));
      const netDays = Math.max(0, pDays - leaveDays);
      primaryEndDate = pDays > 0 ? addDays(primaryStartDate, pDays - 1) : "";

      if (totalDailyFee === 0 && csvTotal > 0 && netDays > 0) {
        totalDailyFee = Math.round((csvTotal / netDays) * 100) / 100;
      }
      bureauCommissionPerDay = netDays > 0 ? Math.round((csvCommission / netDays) * 100) / 100 : csvCommission;

      if (csvPayableRaw !== null) {
        const expectedBeforeAdj = netDays * totalDailyFee;
        const impliedAdj = Math.round((csvPayableRaw - expectedBeforeAdj) * 100) / 100;
        adjustments = impliedAdj;
      }
    } else if (csvTotal === 0 && csvStaff === 0 && csvCommission === 0) {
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
        // Total doesn't divide evenly by daily rate
        const activeDays = defaultDays;
        bureauCommissionPerDay = Math.round((csvCommission / activeDays) * 100) / 100;
        const computedBeforeAdj = activeDays * totalDailyFee;
        adjustments = Math.round((csvTotal - computedBeforeAdj) * 100) / 100;
      }
    } else if (totalDailyFee === 0 && csvTotal > 0) {
      // No "@" rate provided, only a Total Amount
      primaryEndDate = primaryStartDate;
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
      dutyType,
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
      staffEntries: staffEntries.length > 0 ? staffEntries : undefined,
      notes: extraNotes,
      warnings,
    });
  }

  return { bills, skippedRows, delimiter };
}
