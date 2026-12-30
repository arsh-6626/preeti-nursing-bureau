import {
  calculateInclusiveDays,
  deriveBillingMonth,
  type BillDutyType,
  type BillRecord,
  type PaymentMode,
  type ShiftAccount,
} from "./bill-types";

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
  const sampleLines = normalized
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .slice(0, 5);

  if (sampleLines.some((l) => l.includes("\t"))) {
    const rows = normalized
      .split("\n")
      .map((line) => line.split("\t").map((cell) => cell.trim()));
    return { rows, delimiter: "tab" };
  }

  if (!sampleLines.some((l) => l.includes(",")) && sampleLines.some((l) => /\s{2,}/.test(l))) {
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
  accountName: number;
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

  // 35-column structured account headers
  atStaffDay: number;
  atCommDay: number;
  atDayTotal: number;
  atStaffNight: number;
  atCommNight: number;
  atNightTotal: number;
  dayDuties: number;
  nightDuties: number;
  dayGross: number;
  nightGross: number;
  clientGross: number;
  clientAdvances: number;
  netPayableClient: number;
  dayCommission: number;
  nightCommission: number;
  totalCommission: number;
  bureauAdvances: number;
  payableToBureau: number;
  payableToStaff: number;
  staffNameDay: number;
  dayGrossPay: number;
  dayAdvClient: number;
  dayAdvBureau: number;
  dayStaffNet: number;
  staffNameNight: number;
  nightGrossPay: number;
  nightAdvClient: number;
  nightAdvBureau: number;
  nightStaffNet: number;

  isStructuredAccountFormat: boolean;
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

  // Skip group banner rows like "CLIENT | CONTACT & DUTY INFO | DAILY RATES (@) | ..."
  if (norm.some((h) => h === "contactdutyinfo" || h === "clientaccount" || h === "bureauaccount" || h === "daystaffaccount")) {
    return null;
  }

  const customerName = findCol(
    ["customername", "clientname", "customer", "client", "name"],
    ["staff", "account", "adv", "gross", "payable"],
  );
  if (customerName === -1) return null;
  // Guard against transposed header rows like "Section | Field | Client 1 | Client 2 | ..."
  if (/^client\d+$/.test(norm[customerName])) return null;

  const serialNo = findCol(["sno", "slno", "serial", "#"]);
  const phoneNumber = findCol(["phonenumber", "phone", "contact", "mobile"]);
  const address = findCol(["address", "addr"]);
  const paymentMode = findCol(["modeofpayment", "paymentmode", "mode"]);
  const accountName = findCol(
    ["accountname", "paymentaccount", "bankaccount", "qraccount", "account"],
    ["client", "bureau", "staff", "day", "night", "holder", "number"],
  );
  const dutyType = findCol(["dutytype", "shifttype"]);

  // New 35-column structured account headers
  const atStaffDay = findCol(["@staffday", "staffdayrate"]);
  const atCommDay = findCol(["@commday", "commdayrate"]);
  const atDayTotal = findCol(["@daytotal", "daytotalrate"]);
  const atStaffNight = findCol(["@staffnight", "staffnightrate"]);
  const atCommNight = findCol(["@commnight", "commnightrate"]);
  const atNightTotal = findCol(["@nighttotal", "nighttotalrate"]);

  const dayDuties = findCol(["dayduties", "dayworkingdays"]);
  const nightDuties = findCol(["nightduties", "nightworkingdays"]);

  const dayGross = findCol(["daygross"], ["pay"]);
  const nightGross = findCol(["nightgross"], ["pay"]);
  const clientGross = findCol(["clientgross"]);
  const clientAdvances = findCol(["clientadvances", "totaladvancebyclient", "advancebyclient"], ["day", "night"]);
  const netPayableClient = findCol(["netpayableclient"]);

  const dayCommission = findCol(["daycommission", "daycomm"]);
  const nightCommission = findCol(["nightcommission", "nightcomm"]);
  const totalCommission = findCol(["totalcommission", "totalcomm"]);
  const bureauAdvances = findCol(["bureauadvances", "bureauadvance"], ["day", "night"]);
  const payableToBureau = findCol(["payabletobureau", "totalamountpayabletobureau"]);
  const payableToStaff = findCol(["payabletostaff", "totalamountpayabletostaff"]);

  const staffNameDay = findCol(["staffnameday"]);
  const dayGrossPay = findCol(["daygrosspay"]);
  const dayAdvClient = findCol(["dayadvclient"]);
  const dayAdvBureau = findCol(["dayadvbureau"]);
  const dayStaffNet = findCol(["daystaffnet"]);

  const staffNameNight = findCol(["staffnamenight"]);
  const nightGrossPay = findCol(["nightgrosspay"]);
  const nightAdvClient = findCol(["nightadvclient"]);
  const nightAdvBureau = findCol(["nightadvbureau"]);
  const nightStaffNet = findCol(["nightstaffnet"]);

  const isStructuredAccountFormat =
    atStaffDay >= 0 ||
    atStaffNight >= 0 ||
    dayDuties >= 0 ||
    nightDuties >= 0 ||
    clientGross >= 0 ||
    staffNameDay >= 0 ||
    staffNameNight >= 0 ||
    dayStaffNet >= 0 ||
    nightStaffNet >= 0;

  // Legacy / generic columns
  const rate = findCol(["@", "rate", "dailyfee", "totaldailyfee"], ["day", "night"]);
  const numDays = findCol(["noofdays", "numberofdays", "dutydays", "primarydays", "days"], ["working", "night", "day", "leave"]);
  const numLeaves = findCol(["noofleaves", "numberofleaves", "leaves", "daysoff", "leavedays"]);
  const totalAmount = findCol(["totalamount", "total"], ["payabletobureau", "payabletostaff", "staff", "advance", "gross", "comm", "day", "night"]);
  const advanceByClient = clientAdvances;
  const commission = findCol([
    "totalcommission",
    "totalamountpayabletobureau",
    "payabletobureau",
    "bureauamount",
    "commision",
    "commission",
    "bureaucommission",
  ]);
  const payableAmount = findCol(["netpayableclient", "payableamount", "netpayable"], ["bureau", "staff"]);
  const staffAmount = findCol(
    ["totalstaffamount", "totalamountpayabletostaff", "payabletostaff", "staffamount", "stafffees", "staffshare", "staff"],
    ["staffname", "staffday", "staffnight", "daystaff", "nightstaff", "@"],
  );
  const staffDay = staffNameDay >= 0 ? staffNameDay : findCol(["staffday", "daystaff"], ["@", "net", "pay", "adv", "rate"]);
  const dayRate = atDayTotal >= 0 ? atDayTotal : findCol(["dayrate"]);
  const dayWorkingDays = dayDuties;
  const dayGrossAmount = dayGross >= 0 ? dayGross : findCol(["daygrossamount"]);
  const staffNight = staffNameNight >= 0 ? staffNameNight : findCol(["staffnight", "nightstaff"], ["@", "net", "pay", "adv", "rate"]);
  const nightRate = atNightTotal >= 0 ? atNightTotal : findCol(["nightrate"]);
  const nightWorkingDays = nightDuties;
  const nightGrossAmount = nightGross >= 0 ? nightGross : findCol(["nightgrossamount"]);
  const staffName = findCol(["staffname", "caregiver", "primarystaff"], ["day", "night"]);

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
    accountName,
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
    atStaffDay,
    atCommDay,
    atDayTotal,
    atStaffNight,
    atCommNight,
    atNightTotal,
    dayDuties,
    nightDuties,
    dayGross,
    nightGross,
    clientGross,
    clientAdvances,
    netPayableClient,
    dayCommission,
    nightCommission,
    totalCommission,
    bureauAdvances,
    payableToBureau,
    payableToStaff,
    staffNameDay,
    dayGrossPay,
    dayAdvClient,
    dayAdvBureau,
    dayStaffNet,
    staffNameNight,
    nightGrossPay,
    nightAdvClient,
    nightAdvBureau,
    nightStaffNet,
  ].filter((i) => i >= 0);

  // Require at least 2 recognized columns to avoid matching random text rows
  if (indices.length < 2) return null;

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
    accountName,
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
    atStaffDay,
    atCommDay,
    atDayTotal,
    atStaffNight,
    atCommNight,
    atNightTotal,
    dayDuties,
    nightDuties,
    dayGross,
    nightGross,
    clientGross,
    clientAdvances,
    netPayableClient,
    dayCommission,
    nightCommission,
    totalCommission,
    bureauAdvances,
    payableToBureau,
    payableToStaff,
    staffNameDay,
    dayGrossPay,
    dayAdvClient,
    dayAdvBureau,
    dayStaffNet,
    staffNameNight,
    nightGrossPay,
    nightAdvClient,
    nightAdvBureau,
    nightStaffNet,
    isStructuredAccountFormat,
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
  const lower = raw.trim().toLowerCase();
  if (/12\s*(?:hr|hrs|hour|hours)?\s*(?:double|[*x×]\s*2|\+\s*12)|day.*night|night.*day|dual/.test(lower)) {
    return "12hr_day_night";
  }
  if (/24\s*(?:hr|hrs|hour|hours)?\b|full\s*day/.test(lower)) {
    return "24hr";
  }
  if (/12\s*(?:hr|hrs|hour|hours)?\s*(?:single|[*x×]\s*1)?\b/.test(lower)) {
    return "12hr";
  }
  if (hasDayAndNightStaff) return "12hr_day_night";
  return "24hr";
}

function parsePaymentMode(raw: string | undefined): PaymentMode {
  if (!raw) return "Online";
  return raw.trim().toLowerCase() === "cash" ? "Cash" : "Online";
}

const TRANSPOSED_FIELD_SIGNATURES = new Set([
  "sno",
  "slno",
  "customername",
  "clientname",
  "address",
  "phonenumber",
  "dutytype",
  "modeofpayment",
  "@staffday",
  "@commday",
  "@daytotal",
  "dayduties",
  "daygross",
  "daycommission",
  "staffnameday",
  "daygrosspay",
  "daystaffnet",
  "@staffnight",
  "nightduties",
  "nightgross",
  "staffnamenight",
  "nightstaffnet",
  "clientgross",
  "clientadvances",
  "netpayableclient",
  "totalcommission",
  "bureauadvances",
  "payabletobureau",
  "payabletodaystaff",
  "payabletonightstaff",
  "account",
  "accountname",
]);

function normalizeCellKey(raw: string | undefined): string {
  return (raw ?? "").toLowerCase().replace(/[^a-z0-9@]/g, "");
}

/**
 * Detects a transposed ledger (rows = fields like S.No./Customer Name/@Staff Day,
 * columns = Client 1, Client 2, ..., Total) and transposes it back to standard
 * row-per-customer format. Returns null if the sheet is already horizontal.
 */
function transposeIfNeeded(rows: string[][]): string[][] | null {
  if (rows.length < 4) return null;

  let fieldCol = -1;
  let customerRowIdx = -1;

  for (const candidateCol of [1, 0]) {
    let matches = 0;
    let foundCustomerRow = -1;
    for (let r = 0; r < rows.length; r++) {
      const key = normalizeCellKey(rows[r][candidateCol]);
      if (!key) continue;
      if (TRANSPOSED_FIELD_SIGNATURES.has(key)) {
        matches++;
        if (key === "customername" || key === "clientname") {
          foundCustomerRow = r;
        }
      }
    }
    if (foundCustomerRow >= 0 && matches >= 4) {
      fieldCol = candidateCol;
      customerRowIdx = foundCustomerRow;
      break;
    }
  }

  if (fieldCol === -1 || customerRowIdx === -1) return null;

  // Locate optional header row containing "Field | Client 1 | Client 2 | ... | Total"
  let metaHeaderRowIdx = -1;
  for (let r = 0; r < Math.min(rows.length, customerRowIdx); r++) {
    const key = normalizeCellKey(rows[r][fieldCol]);
    const hasClientCols = rows[r].slice(fieldCol + 1).some((c) => /^client\s*\d+$/i.test(c.trim()));
    if (key === "field" || hasClientCols) {
      metaHeaderRowIdx = r;
      break;
    }
  }

  const fieldRowIndices: number[] = [];
  const noteRowIndices: number[] = [];
  let lastFieldRow = -1;

  for (let r = 0; r < rows.length; r++) {
    if (r === metaHeaderRowIdx) continue;
    const rawField = (rows[r][fieldCol] ?? "").trim();
    const key = normalizeCellKey(rawField);
    if (rawField && (TRANSPOSED_FIELD_SIGNATURES.has(key) || (lastFieldRow >= 0 && r <= lastFieldRow + 2 && !/ledger|transposed/i.test(rawField)))) {
      fieldRowIndices.push(r);
      lastFieldRow = r;
    } else if (lastFieldRow >= 0 && !rawField && rows[r].slice(fieldCol + 1).some((c) => c.trim() !== "")) {
      noteRowIndices.push(r);
    }
  }

  if (fieldRowIndices.length === 0) return null;

  let maxCols = 0;
  for (const r of fieldRowIndices) {
    if (rows[r].length > maxCols) maxCols = rows[r].length;
  }
  if (metaHeaderRowIdx >= 0 && rows[metaHeaderRowIdx].length > maxCols) {
    maxCols = rows[metaHeaderRowIdx].length;
  }

  const headerRow = fieldRowIndices.map((r) => (rows[r][fieldCol] ?? "").trim());
  const transposed: string[][] = [headerRow];

  for (let c = fieldCol + 1; c < maxCols; c++) {
    if (metaHeaderRowIdx >= 0) {
      const colLabel = (rows[metaHeaderRowIdx][c] ?? "").trim();
      if (/^total$/i.test(colLabel)) continue;
    }

    const rowValues = fieldRowIndices.map((r) => (rows[r][c] ?? "").trim());
    const colNotes = noteRowIndices
      .map((r) => (rows[r][c] ?? "").trim())
      .filter(Boolean);
    if (colNotes.length > 0) {
      rowValues.push(...colNotes);
    }

    transposed.push(rowValues);
  }

  return transposed;
}

export function parseCustomerBillsCsv(input: string, defaults: ParseDefaults): ParsedCsvResult {
  const { rows: rawRows, delimiter } = parseDelimitedRows(input);
  if (rawRows.length === 0) return { bills: [], skippedRows: 0, delimiter };

  const rows = transposeIfNeeded(rawRows) ?? rawRows;

  let headerIdx = -1;
  let cols: ColumnMap | null = null;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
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
    accountName: -1,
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
    atStaffDay: -1,
    atCommDay: -1,
    atDayTotal: -1,
    atStaffNight: -1,
    atCommNight: -1,
    atNightTotal: -1,
    dayDuties: -1,
    nightDuties: -1,
    dayGross: -1,
    nightGross: -1,
    clientGross: -1,
    clientAdvances: -1,
    netPayableClient: -1,
    dayCommission: -1,
    nightCommission: -1,
    totalCommission: -1,
    bureauAdvances: -1,
    payableToBureau: -1,
    payableToStaff: -1,
    staffNameDay: -1,
    dayGrossPay: -1,
    dayAdvClient: -1,
    dayAdvBureau: -1,
    dayStaffNet: -1,
    staffNameNight: -1,
    nightGrossPay: -1,
    nightAdvClient: -1,
    nightAdvBureau: -1,
    nightStaffNet: -1,
    isStructuredAccountFormat: false,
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
    const modeRaw = map.paymentMode >= 0 ? row[map.paymentMode] : "";
    const accountNameRaw = map.accountName >= 0 ? (row[map.accountName] ?? "").trim() : "";
    const dutyTypeRaw = map.dutyType >= 0 ? (row[map.dutyType] ?? "").trim() : "";

    const extraNotes = [
      ...row
        .slice(map.maxKnownIndex + 1)
        .map((s) => s.trim())
        .filter(Boolean),
    ];

    if (map.isStructuredAccountFormat) {
      const readNum = (idx: number) => (idx >= 0 ? parseIndianNumber(row[idx]) : null);
      const readStr = (idx: number) => (idx >= 0 ? (row[idx] ?? "").trim() : "");

      const dDuties = readNum(map.dayDuties) ?? 0;
      const dStaffRate = readNum(map.atStaffDay) ?? 0;
      const dCommRate = readNum(map.atCommDay) ?? 0;
      const dTotalRateRaw = readNum(map.atDayTotal);
      const dTotalRate = dTotalRateRaw !== null && dTotalRateRaw > 0 ? dTotalRateRaw : (dStaffRate + dCommRate);
      const dGrossRaw = readNum(map.dayGross);
      const dGross = dGrossRaw !== null && dGrossRaw > 0 ? dGrossRaw : (dDuties * dTotalRate);
      const dStaffName = readStr(map.staffNameDay) || readStr(map.staffDay);
      const dGrossPayRaw = readNum(map.dayGrossPay);
      const dGrossPay = dGrossPayRaw !== null && dGrossPayRaw > 0 ? dGrossPayRaw : (dDuties * dStaffRate);
      const dCommTotalRaw = readNum(map.dayCommission);
      const dCommTotal = dCommTotalRaw !== null && dCommTotalRaw > 0 ? dCommTotalRaw : (dDuties * dCommRate);
      const dAdvClient = readNum(map.dayAdvClient) ?? 0;
      const dAdvBureau = readNum(map.dayAdvBureau) ?? 0;
      const dStaffNetRaw = readNum(map.dayStaffNet);
      const dStaffNet = dStaffNetRaw !== null && dStaffNetRaw > 0 ? dStaffNetRaw : (dGrossPay - dAdvClient - dAdvBureau);

      const nDuties = readNum(map.nightDuties) ?? 0;
      const nStaffRate = readNum(map.atStaffNight) ?? 0;
      const nCommRate = readNum(map.atCommNight) ?? 0;
      const nTotalRateRaw = readNum(map.atNightTotal);
      const nTotalRate = nTotalRateRaw !== null && nTotalRateRaw > 0 ? nTotalRateRaw : (nStaffRate + nCommRate);
      const nGrossRaw = readNum(map.nightGross);
      const nGross = nGrossRaw !== null && nGrossRaw > 0 ? nGrossRaw : (nDuties * nTotalRate);
      const nStaffName = readStr(map.staffNameNight) || readStr(map.staffNight);
      const nGrossPayRaw = readNum(map.nightGrossPay);
      const nGrossPay = nGrossPayRaw !== null && nGrossPayRaw > 0 ? nGrossPayRaw : (nDuties * nStaffRate);
      const nCommTotalRaw = readNum(map.nightCommission);
      const nCommTotal = nCommTotalRaw !== null && nCommTotalRaw > 0 ? nCommTotalRaw : (nDuties * nCommRate);
      const nAdvClient = readNum(map.nightAdvClient) ?? 0;
      const nAdvBureau = readNum(map.nightAdvBureau) ?? 0;
      const nStaffNetRaw = readNum(map.nightStaffNet);
      const nStaffNet = nStaffNetRaw !== null && nStaffNetRaw > 0 ? nStaffNetRaw : (nGrossPay - nAdvClient - nAdvBureau);

      const csvClientAdv = readNum(map.clientAdvances) ?? (dAdvClient + nAdvClient);
      const csvBureauAdv = readNum(map.bureauAdvances) ?? (dAdvBureau + nAdvBureau);

      const isRealName = (s: string) => Boolean(s) && !/^(-+|\.+|0+|n\/?a|nil|none)$/i.test(s);
      const hasDay = dTotalRate > 0 || dGross > 0 || dGrossPay > 0 || dCommTotal > 0 || isRealName(dStaffName);
      const hasNight = nTotalRate > 0 || nGross > 0 || nGrossPay > 0 || nCommTotal > 0 || isRealName(nStaffName);

      const dayAccount: ShiftAccount | undefined = hasDay
        ? {
            staffName: isRealName(dStaffName) ? dStaffName : "",
            staffDailyRate: dStaffRate,
            commissionDailyRate: dCommRate,
            totalDailyRate: dTotalRate,
            duties: dDuties,
            grossAmount: dGross,
            staffGrossPay: dGrossPay,
            commissionTotal: dCommTotal,
            clientAdvance: dAdvClient,
            bureauAdvance: dAdvBureau,
            staffNetPay: dStaffNet,
          }
        : undefined;

      const nightAccount: ShiftAccount | undefined = hasNight
        ? {
            staffName: isRealName(nStaffName) ? nStaffName : "",
            staffDailyRate: nStaffRate,
            commissionDailyRate: nCommRate,
            totalDailyRate: nTotalRate,
            duties: nDuties,
            grossAmount: nGross,
            staffGrossPay: nGrossPay,
            commissionTotal: nCommTotal,
            clientAdvance: nAdvClient,
            bureauAdvance: nAdvBureau,
            staffNetPay: nStaffNet,
          }
        : undefined;

      const dutyType = parseDutyType(dutyTypeRaw, hasDay && hasNight);

      // Enforce staff account rules per duty type:
      // - 24hr: day staff works 24 hrs (drop empty/0-gross night columns, keep night if it has real billable gross)
      // - 12hr (single): pick whichever shift has data (keep both only if both shifts have real billable gross)
      // - 12hr_day_night (double): both day and night staff
      let activeDayAccount = dayAccount;
      let activeNightAccount = nightAccount;
      const bothHaveBillableGross = Boolean(
        activeDayAccount &&
        activeNightAccount &&
        (activeDayAccount.grossAmount > 0 || activeDayAccount.staffGrossPay > 0) &&
        (activeNightAccount.grossAmount > 0 || activeNightAccount.staffGrossPay > 0),
      );
      if (dutyType === "24hr" && !bothHaveBillableGross) {
        activeNightAccount = undefined;
      } else if (dutyType === "12hr" && activeDayAccount && activeNightAccount && !bothHaveBillableGross) {
        const scoreAccount = (acc: ShiftAccount) =>
          (acc.staffName ? 100 : 0) +
          (acc.totalDailyRate > 0 ? 50 : 0) +
          (acc.grossAmount > 0 ? 30 : 0) +
          (acc.staffGrossPay > 0 ? 20 : 0) +
          (acc.commissionTotal > 0 ? 10 : 0) +
          (acc.duties > 0 ? 5 : 0);
        if (scoreAccount(activeNightAccount) > scoreAccount(activeDayAccount)) {
          activeDayAccount = undefined;
        } else {
          activeNightAccount = undefined;
        }
      }

      const staffEntries: { name: string; rate: number; days: number; grossAmount: number }[] = [];
      if (activeDayAccount) {
        staffEntries.push({
          name: activeDayAccount.staffName || "Day Staff",
          rate: activeDayAccount.totalDailyRate,
          days: activeDayAccount.duties,
          grossAmount: activeDayAccount.grossAmount,
        });
      }
      if (activeNightAccount) {
        staffEntries.push({
          name: activeNightAccount.staffName || "Night Staff",
          rate: activeNightAccount.totalDailyRate,
          days: activeNightAccount.duties,
          grossAmount: activeNightAccount.grossAmount,
        });
      }

      const staffNameCombined = [activeDayAccount?.staffName, activeNightAccount?.staffName].filter(Boolean).join(" / ");
      const maxDuties = Math.max(activeDayAccount?.duties ?? 0, activeNightAccount?.duties ?? 0, 0);
      const primaryStartDate = defaults.primaryStartDate;
      const primaryEndDate = maxDuties > 0 ? addDays(primaryStartDate, maxDuties - 1) : defaults.primaryEndDate;

      const warnings: string[] = [];
      if (!activeDayAccount && !activeNightAccount) {
        warnings.push("No day or night duty values found in CSV row.");
      }

      const effClientAdv =
        activeDayAccount || activeNightAccount
          ? (activeDayAccount?.clientAdvance ?? 0) + (activeNightAccount?.clientAdvance ?? 0) || csvClientAdv
          : csvClientAdv;
      const effBureauAdv =
        activeDayAccount || activeNightAccount
          ? (activeDayAccount?.bureauAdvance ?? 0) + (activeNightAccount?.bureauAdvance ?? 0) || csvBureauAdv
          : csvBureauAdv;

      bills.push({
        id: `bill-${r}-${bills.length + 1}`,
        serialNo: serialRaw || String(bills.length + 1),
        bureauName: defaults.bureauName,
        paymentMode: parsePaymentMode(modeRaw),
        accountName: accountNameRaw || undefined,
        primaryStartDate,
        primaryEndDate,
        billingMonth: deriveBillingMonth(primaryStartDate),
        clientName: customerName,
        clientAddress: address,
        clientContact: phone,
        dutyType,
        primaryStaffName: staffNameCombined || "Assigned Staff",
        primaryStaffContact: "",
        totalDailyFee:
          dutyType === "12hr_day_night"
            ? (activeDayAccount?.totalDailyRate ?? 0) + (activeNightAccount?.totalDailyRate ?? 0)
            : activeDayAccount?.totalDailyRate || activeNightAccount?.totalDailyRate || 0,
        bureauCommissionPerDay:
          dutyType === "12hr_day_night"
            ? (activeDayAccount?.commissionDailyRate ?? 0) + (activeNightAccount?.commissionDailyRate ?? 0)
            : activeDayAccount?.commissionDailyRate || activeNightAccount?.commissionDailyRate || 0,
        leaveStartDate: "",
        leaveEndDate: "",
        leaveDays: 0,
        replacementStaffName: "",
        replacementStartDate: "",
        replacementEndDate: "",
        replacementDays: 0,
        adjustments: effClientAdv > 0 ? -Math.abs(effClientAdv) : 0,
        dayAccount: activeDayAccount,
        nightAccount: activeNightAccount,
        clientAdvances: effClientAdv,
        bureauAdvances: effBureauAdv,
        staffEntries: staffEntries.length > 0 ? staffEntries : undefined,
        notes: extraNotes,
        warnings,
      });
      continue;
    }

    const rateRaw = map.rate >= 0 ? row[map.rate] : "";
    const numDaysRaw = map.numDays >= 0 ? row[map.numDays] : "";
    const numLeavesRaw = map.numLeaves >= 0 ? row[map.numLeaves] : "";
    const totalRaw = map.totalAmount >= 0 ? row[map.totalAmount] : "";
    const advanceClientRaw = map.advanceByClient >= 0 ? row[map.advanceByClient] : "";
    const staffAmountRaw = map.staffAmount >= 0 ? row[map.staffAmount] : "";
    const commissionRaw = map.commission >= 0 ? row[map.commission] : "";
    const payableRaw = map.payableAmount >= 0 ? row[map.payableAmount] : "";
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
