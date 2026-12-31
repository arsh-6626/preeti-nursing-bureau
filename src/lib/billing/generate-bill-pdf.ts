import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  computeBill,
  DEFAULT_PAYMENT_FOOTER,
  formatIndianAmount,
  splitStaffNames,
  type BillDutyType,
  type BillRecord,
  type PaymentFooterDetails,
} from "./bill-types";

type RgbColor = [number, number, number];

interface BillTemplateStyle {
  title: string;
  dutyLabel: string;
  fileSlug: string;
  accent: RgbColor;
  headerBg: RgbColor;
  headerText: RgbColor;
  tintBg: RgbColor;
  borderColor: RgbColor;
}

// Light, print-friendly green shades with distinct CMYK mixes (cyan-leaning,
// balanced leaf green, yellow-leaning olive) so all 3 bills differentiate clearly in print.
const BILL_TEMPLATES: Record<BillDutyType, BillTemplateStyle> = {
  "12hr": {
    title: "MONTHLY BILL — 12 HRS × 1",
    dutyLabel: "12 hrs × 1",
    fileSlug: "12hr-x1",
    accent: [20, 148, 128], // Mint/Teal Green (Cyan-heavy CMYK)
    headerBg: [204, 242, 234],
    headerText: [15, 92, 80],
    tintBg: [232, 250, 246],
    borderColor: [64, 176, 158],
  },
  "12hr_day_night": {
    title: "MONTHLY BILL — 12 HRS × 2",
    dutyLabel: "12 hrs × 2 (Day + Night)",
    fileSlug: "12hr-x2",
    accent: [34, 148, 78], // Leaf/Emerald Green (Balanced C/Y CMYK)
    headerBg: [206, 240, 214],
    headerText: [22, 92, 48],
    tintBg: [234, 248, 237],
    borderColor: [74, 176, 110],
  },
  "24hr": {
    title: "MONTHLY BILL — 24 HRS",
    dutyLabel: "24 hrs (Full Day)",
    fileSlug: "24hr",
    accent: [106, 146, 36], // Warm Olive/Lime-Sage Green (Yellow-heavy CMYK)
    headerBg: [232, 242, 198],
    headerText: [64, 92, 18],
    tintBg: [244, 249, 224],
    borderColor: [142, 176, 72],
  },
};

function formatDisplayDate(iso: string): string {
  if (!iso) return "-";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = months[Number(match[2]) - 1];
  return m ? `${match[3]} ${m} ${match[1]}` : iso;
}

function sanitizeFilePart(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "customer";
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY: number } };
  return withTable.lastAutoTable?.finalY ?? fallback;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function rs(amount: number): string {
  return `Rs. ${formatIndianAmount(amount)}`;
}

const SECTION_BANNER_HEIGHT = 7.4;

function drawSectionBanner(
  doc: jsPDF,
  title: string,
  x: number,
  y: number,
  width: number,
  template: BillTemplateStyle,
  height = SECTION_BANNER_HEIGHT,
): number {
  doc.setFillColor(...template.headerBg);
  doc.setDrawColor(...template.borderColor);
  doc.setLineWidth(0.45);
  doc.rect(x, y, width, height, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...template.headerText);
  doc.text(title, x + width / 2, y + height / 2 + 1.3, { align: "center" });

  return y + height;
}

/** Generates a tailored A4 invoice PDF for 12 hrs × 1, 12 hrs × 2, or 24 hrs customer bills. */
export function buildCustomerBillPdf(
  bill: BillRecord,
  paymentFooter: PaymentFooterDetails = DEFAULT_PAYMENT_FOOTER,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const calc = computeBill(bill);
  const template = BILL_TEMPLATES[bill.dutyType] ?? BILL_TEMPLATES["24hr"];
  const isStructured = Boolean(bill.dayAccount || bill.nightAccount);
  const hasBothActiveAccounts = Boolean(
    bill.dayAccount &&
    bill.nightAccount &&
    (calc.dayGross > 0 || calc.dayStaffGrossPay > 0) &&
    (calc.nightGross > 0 || calc.nightStaffGrossPay > 0),
  );
  const isDualShift = bill.dutyType === "12hr_day_night" || hasBothActiveAccounts;
  const isNightOnlySingle =
    !isDualShift &&
    bill.dutyType === "12hr" &&
    Boolean(bill.nightAccount) &&
    ((calc.nightDuties > 0 || calc.nightGross > 0) && !(calc.dayDuties > 0 || calc.dayGross > 0) || !bill.dayAccount);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 11;
  const contentWidth = pageWidth - margin * 2; // 188mm on A4

  const ink: RgbColor = [15, 23, 42];
  const bodyInk: RgbColor = [30, 41, 59];
  const slate: RgbColor = [71, 85, 105];
  const accent = template.accent;
  const border = template.borderColor;
  const surface: RgbColor = [248, 250, 252];
  const rule: RgbColor = [203, 213, 225];

  // Top accent bar
  doc.setFillColor(...accent);
  doc.rect(0, 0, pageWidth, 4, "F");

  // 1. Invoice Header
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(25);
  doc.text(bill.bureauName || "Preeti Nursing Bureau", margin, 18.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...slate);
  doc.text("Home Nursing & Patient Care Services", margin, 25);

  // Right-aligned invoice title & bill number
  const monthText = bill.billingMonth?.trim();
  const headerTitle = monthText ? `MONTHLY BILL - ${monthText.toUpperCase()}` : "MONTHLY BILL";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15.5);
  doc.setTextColor(...accent);
  doc.text(headerTitle, pageWidth - margin, 17, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11.5);
  doc.setTextColor(...ink);
  doc.text(`Bill No: #${bill.serialNo || "1"}`, pageWidth - margin, 24.5, { align: "right" });

  doc.setDrawColor(...rule);
  doc.setLineWidth(0.4);
  doc.line(margin, 30.5, pageWidth - margin, 30.5);

  // 2. Bordered Billed To | Staff Details Box with centered headers
  const infoBoxY = 34.5;
  const halfWidth = contentWidth / 2;
  const infoHeaderHeight = 7.2;
  const colTextPad = 4;
  const colLeftW = halfWidth - colTextPad * 2;
  const colRightX = margin + halfWidth + colTextPad;
  const colRightW = halfWidth - colTextPad * 2;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  const addressLines = doc.splitTextToSize(bill.clientAddress || "-", colLeftW);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  const staffLines = doc.splitTextToSize(bill.primaryStaffName || "-", colRightW);

  const leftContentH = 6 + 5.2 + addressLines.length * 4.7 + 5.6;
  const rightContentH =
    6 +
    staffLines.length * 5.2 +
    5.6 +
    (!isStructured && bill.primaryStaffContact ? 4.8 : 0) +
    3;
  const infoBodyHeight = Math.max(22, leftContentH, rightContentH);

  // Draw banner headers (centered inside each half)
  drawSectionBanner(doc, "BILLED TO", margin, infoBoxY, halfWidth, template, infoHeaderHeight);
  drawSectionBanner(doc, "STAFF DETAILS", margin + halfWidth, infoBoxY, halfWidth, template, infoHeaderHeight);

  // Outer border for body + center divider
  doc.setDrawColor(...border);
  doc.setLineWidth(0.45);
  doc.rect(margin, infoBoxY + infoHeaderHeight, contentWidth, infoBodyHeight, "S");
  doc.line(margin + halfWidth, infoBoxY + infoHeaderHeight, margin + halfWidth, infoBoxY + infoHeaderHeight + infoBodyHeight);

  const infoContentY = infoBoxY + infoHeaderHeight + 6;

  // Left: Client Details
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...ink);
  doc.text(bill.clientName, margin + colTextPad, infoContentY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...bodyInk);
  doc.text(addressLines, margin + colTextPad, infoContentY + 5.2);
  const afterAddressY = infoContentY + 5.2 + addressLines.length * 4.7;
  doc.setTextColor(...ink);
  doc.text(`Phone: ${bill.clientContact || "-"}`, margin + colTextPad, afterAddressY + 0.8);

  // Right: Staff Details
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  doc.text(staffLines, colRightX, infoContentY);
  let staffY = infoContentY + staffLines.length * 5.2 + 0.6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...bodyInk);
  doc.text(`Duty Type: ${template.dutyLabel}`, colRightX, staffY);
  staffY += 4.8;
  if (!isStructured && bill.primaryStaffContact) {
    doc.text(`Staff Contact: ${bill.primaryStaffContact}`, colRightX, staffY);
  }

  // 3. PARTICULARS Section (bordered with centered header, "Working Days")
  let y = infoBoxY + infoHeaderHeight + infoBodyHeight + 4;
  const particularsStartY = drawSectionBanner(doc, "PARTICULARS", margin, y, contentWidth, template);

  if (isStructured) {
    const dutyRows: string[][] = [];
    const activeSingleShift = isNightOnlySingle ? bill.nightAccount : (bill.dayAccount ?? bill.nightAccount);

    if (isDualShift) {
      if (bill.dayAccount) {
        const d = bill.dayAccount;
        dutyRows.push([
          "Day Shift (12 hrs)",
          d.staffName || "-",
          String(calc.dayDuties),
          rs(d.staffDailyRate),
          rs(d.commissionDailyRate),
          rs(d.totalDailyRate || d.staffDailyRate + d.commissionDailyRate),
          rs(calc.dayGross),
        ]);
      }
      if (bill.nightAccount) {
        const n = bill.nightAccount;
        dutyRows.push([
          "Night Shift (12 hrs)",
          n.staffName || "-",
          String(calc.nightDuties),
          rs(n.staffDailyRate),
          rs(n.commissionDailyRate),
          rs(n.totalDailyRate || n.staffDailyRate + n.commissionDailyRate),
          rs(calc.nightGross),
        ]);
      }
    } else if (activeSingleShift) {
      const shiftTitle =
        bill.dutyType === "24hr"
          ? "24 hrs Duty"
          : isNightOnlySingle
            ? "Night Shift (12 hrs)"
            : "Day Shift (12 hrs)";
      const workingDaysCount = isNightOnlySingle ? calc.nightDuties : calc.dayDuties;
      const shiftGross = isNightOnlySingle ? calc.nightGross : calc.dayGross;
      dutyRows.push([
        shiftTitle,
        activeSingleShift.staffName || "-",
        String(workingDaysCount),
        rs(activeSingleShift.staffDailyRate),
        rs(activeSingleShift.commissionDailyRate),
        rs(activeSingleShift.totalDailyRate || activeSingleShift.staffDailyRate + activeSingleShift.commissionDailyRate),
        rs(shiftGross),
      ]);
    }

    autoTable(doc, {
      startY: particularsStartY,
      margin: { left: margin, right: margin },
      theme: "grid",
      tableLineColor: border,
      tableLineWidth: 0.45,
      styles: {
        font: "helvetica",
        fontSize: 10.2,
        cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
        textColor: bodyInk,
        lineColor: rule,
        lineWidth: 0.25,
        valign: "middle",
      },
      headStyles: {
        fillColor: surface,
        textColor: slate,
        fontStyle: "bold",
        fontSize: 9.5,
        cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
        lineColor: rule,
        lineWidth: 0.25,
      },
      columnStyles: {
        0: { cellWidth: 30, fontStyle: "bold", textColor: ink },
        1: { cellWidth: 26 },
        2: { cellWidth: 24, halign: "right" },
        3: { cellWidth: 26, halign: "right" },
        4: { cellWidth: 26, halign: "right" },
        5: { cellWidth: 26, halign: "right" },
        6: { cellWidth: 30, halign: "right", fontStyle: "bold", textColor: ink },
      },
      head: [[
        "Shift",
        "Staff Name",
        { content: "Working Days", styles: { halign: "right" } },
        { content: "@ Staff", styles: { halign: "right" } },
        { content: "@ Comm.", styles: { halign: "right" } },
        { content: "@ Total", styles: { halign: "right" } },
        { content: "Gross", styles: { halign: "right" } },
      ]],
      body: dutyRows,
      foot: [[
        "Total",
        "",
        String(calc.dayDuties + calc.nightDuties),
        "",
        "",
        "Gross Due",
        rs(calc.totalDueAmount),
      ]],
      footStyles: {
        fillColor: template.tintBg,
        textColor: ink,
        fontStyle: "bold",
        fontSize: 10.5,
        cellPadding: { top: 2.4, right: 1.8, bottom: 2.4, left: 1.8 },
        lineColor: rule,
        lineWidth: 0.25,
      },
      didParseCell(hookData) {
        if (hookData.section === "foot" && hookData.column.index >= 2) {
          hookData.cell.styles.halign = "right";
        }
      },
    });
  } else {
    // Legacy format particulars table
    const dutyLogRows: string[][] = [];
    if (isDualShift) {
      const dayEntry = bill.staffEntries?.[0];
      const nightEntry = bill.staffEntries?.[1];
      const fallbackNames = splitStaffNames(bill.primaryStaffName);
      dutyLogRows.push(
        [
          "Day Shift (12 hrs)",
          dayEntry?.name || fallbackNames[0] || "-",
          formatDisplayDate(bill.primaryStartDate),
          formatDisplayDate(bill.primaryEndDate),
          String(dayEntry?.days && dayEntry.days > 0 ? dayEntry.days : calc.primaryDutyDays),
          "Active",
        ],
        [
          "Night Shift (12 hrs)",
          nightEntry?.name || fallbackNames[1] || "-",
          formatDisplayDate(bill.primaryStartDate),
          formatDisplayDate(bill.primaryEndDate),
          String(nightEntry?.days && nightEntry.days > 0 ? nightEntry.days : calc.primaryDutyDays),
          "Active",
        ],
      );
    } else {
      dutyLogRows.push([
        `Primary Duty (${template.dutyLabel})`,
        bill.primaryStaffName || "-",
        formatDisplayDate(bill.primaryStartDate),
        formatDisplayDate(bill.primaryEndDate),
        String(calc.primaryDutyDays),
        "Active",
      ]);
    }
    dutyLogRows.push(
      [
        "Leave / Days Off",
        bill.primaryStaffName || "-",
        bill.leaveDays > 0 ? formatDisplayDate(bill.leaveStartDate) : "-",
        bill.leaveDays > 0 ? formatDisplayDate(bill.leaveEndDate) : "-",
        String(bill.leaveDays),
        "Days Off",
      ],
      [
        "Replacement Staff",
        bill.replacementDays > 0 ? bill.replacementStaffName || "-" : "-",
        bill.replacementDays > 0 ? formatDisplayDate(bill.replacementStartDate) : "-",
        bill.replacementDays > 0 ? formatDisplayDate(bill.replacementEndDate) : "-",
        String(bill.replacementDays),
        "Standby",
      ],
    );

    autoTable(doc, {
      startY: particularsStartY,
      margin: { left: margin, right: margin },
      theme: "grid",
      tableLineColor: border,
      tableLineWidth: 0.45,
      styles: {
        font: "helvetica",
        fontSize: 10.2,
        cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
        textColor: bodyInk,
        lineColor: rule,
        lineWidth: 0.25,
        valign: "middle",
      },
      headStyles: {
        fillColor: surface,
        textColor: slate,
        fontStyle: "bold",
        fontSize: 9.5,
        cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
        lineColor: rule,
        lineWidth: 0.25,
      },
      columnStyles: {
        0: { cellWidth: 40, fontStyle: "bold", textColor: ink },
        1: { cellWidth: 34 },
        2: { cellWidth: 28 },
        3: { cellWidth: 28 },
        4: { cellWidth: 28, halign: "right" },
        5: { cellWidth: 30, halign: "right", textColor: slate },
      },
      head: [[
        "Category",
        "Staff",
        "Start Date",
        "End Date",
        { content: "Working Days", styles: { halign: "right" } },
        { content: "Status", styles: { halign: "right" } },
      ]],
      body: dutyLogRows,
      foot: [["Net Working Days", "", "", "Primary - Leave", String(calc.netWorkingDays), "Billable"]],
      footStyles: {
        fillColor: template.tintBg,
        textColor: ink,
        fontStyle: "bold",
        fontSize: 10.5,
        cellPadding: { top: 2.4, right: 1.8, bottom: 2.4, left: 1.8 },
        lineColor: rule,
        lineWidth: 0.25,
      },
      didParseCell(hookData) {
        if (hookData.section === "foot" && hookData.column.index >= 4) {
          hookData.cell.styles.halign = "right";
        }
      },
    });
  }

  // 4. PAYABLE TO STAFF Section (all 3 bill formats; Client Advances included ONLY here)
  y = getLastTableY(doc, 108) + 4;
  const staffStartY = drawSectionBanner(doc, "PAYABLE TO STAFF", margin, y, contentWidth, template);

  const staffRows: string[][] = [];
  let totalWorkingDays = 0;
  let totalStaffGrossPay = 0;
  let totalNetPayableToStaff = 0;

  if (isStructured) {
    if (isDualShift) {
      if (bill.dayAccount) {
        const d = bill.dayAccount;
        staffRows.push([
          `Day — ${d.staffName || "Day Staff"}`,
          `${calc.dayDuties} days × ${rs(d.staffDailyRate)}`,
          rs(calc.dayStaffGrossPay),
          `- ${rs(calc.dayAdvClient)}`,
          `- ${rs(calc.dayAdvBureau)}`,
          rs(calc.payableToDayStaff),
        ]);
        totalWorkingDays += calc.dayDuties;
        totalStaffGrossPay += calc.dayStaffGrossPay;
        totalNetPayableToStaff += calc.payableToDayStaff;
      }
      if (bill.nightAccount) {
        const n = bill.nightAccount;
        staffRows.push([
          `Night — ${n.staffName || "Night Staff"}`,
          `${calc.nightDuties} days × ${rs(n.staffDailyRate)}`,
          rs(calc.nightStaffGrossPay),
          `- ${rs(calc.nightAdvClient)}`,
          `- ${rs(calc.nightAdvBureau)}`,
          rs(calc.payableToNightStaff),
        ]);
        totalWorkingDays += calc.nightDuties;
        totalStaffGrossPay += calc.nightStaffGrossPay;
        totalNetPayableToStaff += calc.payableToNightStaff;
      }
    } else {
      const activeShift = isNightOnlySingle ? bill.nightAccount : (bill.dayAccount ?? bill.nightAccount);
      const shiftPrefix = bill.dutyType === "24hr" ? "24 hrs" : isNightOnlySingle ? "Night" : "Day";
      const workingDays = isNightOnlySingle ? calc.nightDuties : calc.dayDuties;
      const staffRate = activeShift?.staffDailyRate ?? 0;
      const grossPay = isNightOnlySingle ? calc.nightStaffGrossPay : calc.dayStaffGrossPay;
      const advClient = isNightOnlySingle ? calc.nightAdvClient : calc.dayAdvClient;
      const advBureau = isNightOnlySingle ? calc.nightAdvBureau : calc.dayAdvBureau;
      const netPay = isNightOnlySingle ? calc.payableToNightStaff : calc.payableToDayStaff;
      const staffName = activeShift?.staffName || bill.primaryStaffName || "Assigned Staff";

      staffRows.push([
        `${shiftPrefix} — ${staffName}`,
        `${workingDays} days × ${rs(staffRate)}`,
        rs(grossPay),
        `- ${rs(advClient)}`,
        `- ${rs(advBureau)}`,
        rs(netPay),
      ]);
      totalWorkingDays = workingDays;
      totalStaffGrossPay = grossPay;
      totalNetPayableToStaff = netPay;
    }
  } else {
    totalWorkingDays = calc.netWorkingDays;
    totalStaffGrossPay = calc.totalStaffShare;
    totalNetPayableToStaff = round2(calc.totalStaffShare - calc.advancesPaidByClient - calc.bureauAdvances);
    staffRows.push([
      bill.primaryStaffName || "Assigned Staff",
      `${calc.netWorkingDays} days × ${rs(calc.staffDailyRate)}`,
      rs(calc.totalStaffShare),
      `- ${rs(calc.advancesPaidByClient)}`,
      `- ${rs(calc.bureauAdvances)}`,
      rs(totalNetPayableToStaff),
    ]);
  }

  totalStaffGrossPay = round2(totalStaffGrossPay);
  totalNetPayableToStaff = round2(totalNetPayableToStaff);

  autoTable(doc, {
    startY: staffStartY,
    margin: { left: margin, right: margin },
    theme: "grid",
    tableLineColor: border,
    tableLineWidth: 0.45,
    styles: {
      font: "helvetica",
      fontSize: 10.2,
      cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
      textColor: bodyInk,
      lineColor: rule,
      lineWidth: 0.25,
      valign: "middle",
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 9.5,
      cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
      lineColor: rule,
      lineWidth: 0.25,
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: "bold", textColor: ink },
      1: { cellWidth: 44, textColor: slate, fontSize: 9.5 },
      2: { cellWidth: 27, halign: "right" },
      3: { cellWidth: 28, halign: "right" },
      4: { cellWidth: 28, halign: "right" },
      5: { cellWidth: 27, halign: "right", fontStyle: "bold", textColor: ink },
    },
    head: [[
      "Shift / Staff",
      "Working Days Calc.",
      { content: "Gross Pay", styles: { halign: "right" } },
      { content: "Client Adv (-)", styles: { halign: "right" } },
      { content: "Bureau Adv (-)", styles: { halign: "right" } },
      { content: "Net Pay", styles: { halign: "right" } },
    ]],
    body: staffRows,
    foot: [[
      "Net Payable to Staff",
      `${totalWorkingDays} working days`,
      rs(totalStaffGrossPay),
      `- ${rs(calc.advancesPaidByClient)}`,
      `- ${rs(calc.bureauAdvances)}`,
      rs(totalNetPayableToStaff),
    ]],
    footStyles: {
      fillColor: template.tintBg,
      textColor: ink,
      fontStyle: "bold",
      fontSize: 10.5,
      cellPadding: { top: 2.4, right: 1.8, bottom: 2.4, left: 1.8 },
      lineColor: rule,
      lineWidth: 0.25,
    },
    didParseCell(hookData) {
      if (hookData.section === "foot" && hookData.column.index >= 2) {
        hookData.cell.styles.halign = "right";
      }
      if (hookData.section === "body" && (hookData.column.index === 3 || hookData.column.index === 4)) {
        hookData.cell.styles.textColor = [180, 83, 9];
      }
    },
  });

  // 5. PAYABLE TO BUREAU Section (Bureau Account Breakdown — no Client Advances here)
  y = getLastTableY(doc, 148) + 4;
  const bureauStartY = drawSectionBanner(doc, "PAYABLE TO BUREAU", margin, y, contentWidth, template);

  const bureauRows: [string, string, string][] = [];
  if (isStructured && isDualShift) {
    bureauRows.push(
      [
        "Day Commission",
        `${calc.dayDuties} working days × ${rs(bill.dayAccount?.commissionDailyRate ?? 0)}`,
        `+ ${rs(calc.dayCommissionTotal)}`,
      ],
      [
        "Night Commission",
        `${calc.nightDuties} working days × ${rs(bill.nightAccount?.commissionDailyRate ?? 0)}`,
        `+ ${rs(calc.nightCommissionTotal)}`,
      ],
      [
        "Bureau Advances",
        calc.bureauAdvances > 0
          ? `Day ${rs(calc.dayAdvBureau)} + Night ${rs(calc.nightAdvBureau)}`
          : "None",
        `+ ${rs(calc.bureauAdvances)}`,
      ],
    );
  } else {
    const activeShift = isStructured
      ? (isNightOnlySingle ? bill.nightAccount : (bill.dayAccount ?? bill.nightAccount))
      : undefined;
    const singleWorkingDays = isStructured
      ? (isNightOnlySingle ? calc.nightDuties : calc.dayDuties)
      : calc.netWorkingDays + bill.replacementDays;
    const singleCommRate = isStructured
      ? (activeShift?.commissionDailyRate ?? 0)
      : bill.bureauCommissionPerDay;

    bureauRows.push(
      [
        "Bureau Commission",
        `${singleWorkingDays} working days × ${rs(singleCommRate)}`,
        `+ ${rs(calc.bureauCommission)}`,
      ],
      [
        "Bureau Advances",
        calc.bureauAdvances > 0 ? "Advance paid by bureau" : "None",
        `+ ${rs(calc.bureauAdvances)}`,
      ],
    );
  }

  autoTable(doc, {
    startY: bureauStartY,
    margin: { left: margin, right: margin },
    theme: "grid",
    tableLineColor: border,
    tableLineWidth: 0.45,
    styles: {
      font: "helvetica",
      fontSize: 10.2,
      cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
      textColor: bodyInk,
      lineColor: rule,
      lineWidth: 0.25,
      valign: "middle",
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 9.5,
      cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
      lineColor: rule,
      lineWidth: 0.25,
    },
    columnStyles: {
      0: { cellWidth: 58, fontStyle: "bold", textColor: ink },
      1: { cellWidth: 88, textColor: slate, fontSize: 9.5 },
      2: { cellWidth: 42, halign: "right", fontStyle: "bold", textColor: ink },
    },
    head: [[
      "Particular",
      "Working Days / Details",
      { content: "Amount (INR)", styles: { halign: "right" } },
    ]],
    body: bureauRows,
    foot: [[
      "Net Payable to Bureau",
      "Total Commission + Bureau Advances",
      rs(calc.totalPayableToBureau),
    ]],
    footStyles: {
      fillColor: template.tintBg,
      textColor: ink,
      fontStyle: "bold",
      fontSize: 10.5,
      cellPadding: { top: 2.4, right: 1.8, bottom: 2.4, left: 1.8 },
      lineColor: rule,
      lineWidth: 0.25,
    },
    didParseCell(hookData) {
      if (hookData.section === "foot" && hookData.column.index === 2) {
        hookData.cell.styles.halign = "right";
      }
    },
  });

  // Highlighted Net Payable Bar (Balance = final payable amount)
  const totalBarY = getLastTableY(doc, 196) + 3.5;
  doc.setFillColor(...template.tintBg);
  doc.setDrawColor(...border);
  doc.setLineWidth(0.6);
  doc.roundedRect(margin, totalBarY, contentWidth, 15, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(...ink);
  doc.text("Net Payable", margin + 5, totalBarY + 7.2);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...slate);
  doc.text(
    `Staff ${rs(totalNetPayableToStaff)} + Bureau ${rs(calc.totalPayableToBureau)}`,
    margin + 5,
    totalBarY + 12.2,
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...accent);
  doc.text(rs(calc.balance), pageWidth - margin - 5, totalBarY + 9.6, { align: "right" });

  if (bill.notes.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...slate);
    doc.text(`Remarks: ${bill.notes.join(" | ")}`, margin, totalBarY + 19.5);
  }

  // 6. Payment Details Card (bordered with centered header) & Signatory
  const hasQr = Boolean(paymentFooter.qrCodeDataUrl);
  const paymentHeaderH = SECTION_BANNER_HEIGHT;
  const paymentBodyH = hasQr ? 38 : 33;
  const paymentBoxHeight = paymentHeaderH + paymentBodyH;
  const sigBlockHeight = 11;
  const footerStartY = Math.max(
    totalBarY + (bill.notes.length > 0 ? 22 : 17.5),
    pageHeight - 9 - paymentBoxHeight - sigBlockHeight - 2,
  );

  drawSectionBanner(doc, "PAYMENT DETAILS", margin, footerStartY, contentWidth, template, paymentHeaderH);

  doc.setFillColor(...surface);
  doc.setDrawColor(...border);
  doc.setLineWidth(0.45);
  doc.rect(margin, footerStartY + paymentHeaderH, contentWidth, paymentBodyH, "FD");

  const payBodyY = footerStartY + paymentHeaderH;
  const textMaxWidth = hasQr ? contentWidth - 40 : contentWidth - 10;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...bodyInk);
  doc.text(`UPI (GPay / PhonePe / Paytm): ${paymentFooter.upi}`, margin + 4.5, payBodyY + 7.5);
  doc.text(`Account Holder: ${paymentFooter.accountHolder}`, margin + 4.5, payBodyY + 13.5);
  doc.text(`Account Number: ${paymentFooter.accountNumber}`, margin + 4.5, payBodyY + 19.5);

  if (hasQr) {
    doc.text(`Bank: ${paymentFooter.bankAndBranch}`, margin + 80, payBodyY + 7.5);
    doc.text(`IFSC: ${paymentFooter.ifsc}`, margin + 80, payBodyY + 13.5);
    doc.text(`MICR: ${paymentFooter.micrCode}`, margin + 80, payBodyY + 19.5);

    const qrSize = 25;
    const qrX = pageWidth - margin - qrSize - 4;
    const qrY = payBodyY + 3.2;
    const qrData = paymentFooter.qrCodeDataUrl!;
    const imgFormat = qrData.startsWith("data:image/jpeg") || qrData.startsWith("data:image/jpg")
      ? "JPEG"
      : qrData.startsWith("data:image/webp")
        ? "WEBP"
        : "PNG";
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(qrX - 1.2, qrY - 1.2, qrSize + 2.4, qrSize + 2.4, 1.2, 1.2, "F");
    doc.addImage(qrData, imgFormat, qrX, qrY, qrSize, qrSize);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.8);
    doc.setTextColor(...slate);
    doc.text("Scan to Pay", qrX + qrSize / 2, qrY + qrSize + 4.6, { align: "center" });
  } else {
    doc.text(`Bank & Branch: ${paymentFooter.bankAndBranch}`, margin + 88, payBodyY + 7.5);
    doc.text(`IFSC: ${paymentFooter.ifsc}  |  MICR: ${paymentFooter.micrCode}`, margin + 88, payBodyY + 13.5);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(...accent);
  const noteLines = doc.splitTextToSize(`Note: ${paymentFooter.note}`, textMaxWidth);
  doc.text(noteLines, margin + 4.5, payBodyY + 26.8);

  const sigY = footerStartY + paymentBoxHeight + 5;
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.35);
  doc.line(margin, sigY, pageWidth - margin, sigY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...slate);
  doc.text("Thank you for trusting Preeti Nursing Bureau with your care.", margin, sigY + 4.8);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...ink);
  doc.text("Authorized Signatory — Preeti Nursing Bureau", pageWidth - margin, sigY + 4.8, { align: "right" });

  return doc;
}

/** Triggers browser download of an individual customer bill PDF. */
export function downloadCustomerBillPdf(
  bill: BillRecord,
  paymentFooter: PaymentFooterDetails = DEFAULT_PAYMENT_FOOTER,
): void {
  const doc = buildCustomerBillPdf(bill, paymentFooter);
  const template = BILL_TEMPLATES[bill.dutyType] ?? BILL_TEMPLATES["24hr"];
  const monthSlug = sanitizeFilePart(bill.billingMonth || "bill");
  const nameSlug = sanitizeFilePart(bill.clientName);
  const fileName = `${bill.serialNo ? `${bill.serialNo}-` : ""}${nameSlug}-${template.fileSlug}-${monthSlug}.pdf`;
  doc.save(fileName);
}
