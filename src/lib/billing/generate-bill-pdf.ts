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

interface BillTemplateStyle {
  title: string;
  dutyLabel: string;
  fileSlug: string;
  accent: [number, number, number];
  tintBg: [number, number, number];
}

const BILL_TEMPLATES: Record<BillDutyType, BillTemplateStyle> = {
  "12hr": {
    title: "MONTHLY BILL — 12 HRS × 1",
    dutyLabel: "12 hrs × 1",
    fileSlug: "12hr-x1",
    accent: [15, 118, 110], // Teal
    tintBg: [240, 253, 250],
  },
  "12hr_day_night": {
    title: "MONTHLY BILL — 12 HRS × 2",
    dutyLabel: "12 hrs × 2 (Day + Night)",
    fileSlug: "12hr-x2",
    accent: [21, 128, 61], // Forest Green
    tintBg: [240, 253, 244],
  },
  "24hr": {
    title: "MONTHLY BILL — 24 HRS",
    dutyLabel: "24 hrs (Full Day)",
    fileSlug: "24hr",
    accent: [6, 95, 70], // Deep Emerald
    tintBg: [236, 253, 245],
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

function rs(amount: number): string {
  return `Rs. ${formatIndianAmount(amount)}`;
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

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  const ink: [number, number, number] = [15, 23, 42];
  const bodyInk: [number, number, number] = [30, 41, 59];
  const slate: [number, number, number] = [71, 85, 105];
  const accent = template.accent;
  const surface: [number, number, number] = [248, 250, 252];
  const rule: [number, number, number] = [214, 222, 232];

  // Top accent bar (distinct color per duty type)
  doc.setFillColor(...accent);
  doc.rect(0, 0, pageWidth, 4, "F");

  // 1. Invoice Header
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(24);
  doc.text(bill.bureauName || "Preeti Nursing Bureau", margin, 19.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...slate);
  doc.text("Home Nursing & Patient Care Services", margin, 26);

  // Right-aligned invoice title & bill number
  const monthText = bill.billingMonth?.trim();
  const headerTitle = monthText ? `MONTHLY BILL - ${monthText.toUpperCase()}` : "MONTHLY BILL";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(...accent);
  doc.text(headerTitle, pageWidth - margin, 18, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...ink);
  doc.text(`Bill No: #${bill.serialNo || "1"}`, pageWidth - margin, 25, { align: "right" });

  doc.setDrawColor(...rule);
  doc.setLineWidth(0.4);
  doc.line(margin, 36.5, pageWidth - margin, 36.5);

  // 2. Billed To & Duty / Rates Info
  const colRightX = margin + contentWidth * 0.5;
  const colLeftW = contentWidth * 0.46;
  const colRightW = contentWidth * 0.5;
  let infoY = 42.5;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...slate);
  doc.text("BILLED TO", margin, infoY);
  doc.text("STAFF DETAILS", colRightX, infoY);

  infoY += 5.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  doc.text(bill.clientName, margin, infoY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...bodyInk);
  const addressLines = doc.splitTextToSize(bill.clientAddress || "-", colLeftW);
  doc.text(addressLines, margin, infoY + 5);
  const afterAddressY = infoY + 5 + addressLines.length * 4.5;
  doc.setTextColor(...ink);
  doc.text(`Phone: ${bill.clientContact || "-"}`, margin, afterAddressY + 1);

  // Right column details tailored per duty type
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  const staffLines = doc.splitTextToSize(bill.primaryStaffName || "-", colRightW);
  doc.text(staffLines, colRightX, infoY);
  let rateY = infoY + staffLines.length * 4.8 + 0.8;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...bodyInk);
  doc.text(`Duty Type: ${template.dutyLabel}`, colRightX, rateY);
  rateY += 4.6;
  if (!isStructured && bill.primaryStaffContact) {
    doc.text(`Staff Contact: ${bill.primaryStaffContact}`, colRightX, rateY);
    rateY += 4.6;
  }

  const afterInfoY = Math.max(afterAddressY + 5.5, rateY + 1.5);
  doc.setDrawColor(...rule);
  doc.line(margin, afterInfoY, pageWidth - margin, afterInfoY);

  // 3. Particulars (distinct structure for 12hr x1, 12hr x2, and 24hr)
  let y = afterInfoY + 6.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...ink);
  doc.text("PARTICULARS", margin, y);

  const isNightOnlySingle =
    !isDualShift &&
    bill.dutyType === "12hr" &&
    Boolean(bill.nightAccount) &&
    ((calc.nightDuties > 0 || calc.nightGross > 0) && !(calc.dayDuties > 0 || calc.dayGross > 0) || !bill.dayAccount);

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
      const dutiesCount = isNightOnlySingle ? calc.nightDuties : calc.dayDuties;
      const shiftGross = isNightOnlySingle ? calc.nightGross : calc.dayGross;
      dutyRows.push([
        shiftTitle,
        activeSingleShift.staffName || "-",
        String(dutiesCount),
        rs(activeSingleShift.staffDailyRate),
        rs(activeSingleShift.commissionDailyRate),
        rs(activeSingleShift.totalDailyRate || activeSingleShift.staffDailyRate + activeSingleShift.commissionDailyRate),
        rs(shiftGross),
      ]);
    }

    autoTable(doc, {
      startY: y + 3,
      margin: { left: margin, right: margin },
      theme: "plain",
      styles: {
        font: "helvetica",
        fontSize: 9.2,
        cellPadding: { top: 3.2, right: 2.5, bottom: 3.2, left: 2.5 },
        textColor: bodyInk,
        lineColor: rule,
        lineWidth: { bottom: 0.25 },
        valign: "middle",
      },
      headStyles: {
        fillColor: template.tintBg,
        textColor: accent,
        fontStyle: "bold",
        fontSize: 8.4,
        cellPadding: { top: 2.8, right: 2.5, bottom: 2.8, left: 2.5 },
        lineWidth: { top: 0.4, bottom: 0.4 },
        lineColor: accent,
      },
      columnStyles: {
        0: { cellWidth: 34, fontStyle: "bold", textColor: ink },
        1: { cellWidth: 30 },
        2: { cellWidth: 16, halign: "right" },
        3: { cellWidth: 24, halign: "right" },
        4: { cellWidth: 24, halign: "right" },
        5: { cellWidth: 26, halign: "right" },
        6: { cellWidth: 28, halign: "right", fontStyle: "bold", textColor: ink },
      },
      head: [[
        "Shift",
        "Staff Name",
        { content: "Duties", styles: { halign: "right" } },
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
        fillColor: surface,
        textColor: ink,
        fontStyle: "bold",
        fontSize: 9.2,
        cellPadding: { top: 3, right: 2.5, bottom: 3, left: 2.5 },
        lineWidth: { top: 0.35, bottom: 0.45 },
        lineColor: rule,
      },
      didParseCell(hookData) {
        if (hookData.section === "foot" && hookData.column.index >= 2) {
          hookData.cell.styles.halign = "right";
        }
      },
    });

    // Double-staff bill (12 hrs × 2) includes separate Day & Night Staff Account Breakdown
    if (isDualShift) {
      y = getLastTableY(doc, 110) + 7.5;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(...ink);
      doc.text("STAFF ACCOUNT BREAKDOWN", margin, y);

      const staffAccRows: string[][] = [];
      if (bill.dayAccount) {
        staffAccRows.push([
          "Day Staff",
          bill.dayAccount.staffName || "-",
          rs(calc.dayStaffGrossPay),
          `- ${rs(calc.dayAdvClient)}`,
          `- ${rs(calc.dayAdvBureau)}`,
          rs(calc.payableToDayStaff),
        ]);
      }
      if (bill.nightAccount) {
        staffAccRows.push([
          "Night Staff",
          bill.nightAccount.staffName || "-",
          rs(calc.nightStaffGrossPay),
          `- ${rs(calc.nightAdvClient)}`,
          `- ${rs(calc.nightAdvBureau)}`,
          rs(calc.payableToNightStaff),
        ]);
      }

      autoTable(doc, {
        startY: y + 3,
        margin: { left: margin, right: margin },
        theme: "plain",
        styles: {
          font: "helvetica",
          fontSize: 9,
          cellPadding: { top: 3, right: 2.5, bottom: 3, left: 2.5 },
          textColor: bodyInk,
          lineColor: rule,
          lineWidth: { bottom: 0.25 },
          valign: "middle",
        },
        headStyles: {
          fillColor: surface,
          textColor: slate,
          fontStyle: "bold",
          fontSize: 8.3,
          cellPadding: { top: 2.6, right: 2.5, bottom: 2.6, left: 2.5 },
          lineWidth: { top: 0.35, bottom: 0.35 },
          lineColor: rule,
        },
        columnStyles: {
          0: { cellWidth: 26, fontStyle: "bold", textColor: ink },
          1: { cellWidth: 36 },
          2: { cellWidth: 30, halign: "right" },
          3: { cellWidth: 30, halign: "right" },
          4: { cellWidth: 30, halign: "right" },
          5: { cellWidth: 30, halign: "right", fontStyle: "bold", textColor: ink },
        },
        head: [[
          "Account",
          "Staff Name",
          { content: "Gross Pay", styles: { halign: "right" } },
          { content: "Adv (Client)", styles: { halign: "right" } },
          { content: "Adv (Bureau)", styles: { halign: "right" } },
          { content: "Net Payable", styles: { halign: "right" } },
        ]],
        body: staffAccRows,
      });
    }
  } else {
    // Legacy format duty log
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
      startY: y + 2.5,
      margin: { left: margin, right: margin },
      theme: "plain",
      styles: {
        font: "helvetica",
        fontSize: 9.2,
        cellPadding: { top: 2.5, right: 2, bottom: 2.5, left: 2 },
        textColor: bodyInk,
        lineColor: rule,
        lineWidth: { bottom: 0.25 },
      },
      headStyles: {
        fillColor: template.tintBg,
        textColor: accent,
        fontStyle: "bold",
        fontSize: 8.5,
        lineWidth: { top: 0.35, bottom: 0.35 },
        lineColor: accent,
      },
      columnStyles: {
        0: { cellWidth: 44, fontStyle: "bold" },
        1: { cellWidth: 36 },
        2: { cellWidth: 27 },
        3: { cellWidth: 27 },
        4: { cellWidth: 16, halign: "right" },
        5: { cellWidth: 32, halign: "right", textColor: slate },
      },
      head: [["Category", "Staff", "Start Date", "End Date", "Days", "Status"]],
      body: dutyLogRows,
      foot: [["Net Working Days", "", "", "Primary - Leave", String(calc.netWorkingDays), "Billable"]],
      footStyles: {
        fillColor: surface,
        textColor: ink,
        fontStyle: "bold",
        fontSize: 9.2,
        lineWidth: { top: 0.3, bottom: 0.4 },
        lineColor: rule,
      },
    });
  }

  // 4. Final Bill Summary (separate Day/Night rows for 12 hr × 2, Bureau subfields, explicit +/- signs)
  y = getLastTableY(doc, 130) + 8.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...ink);
  doc.text("BILL SUMMARY", margin, y);

  const clientAdvDetail =
    calc.advancesPaidByClient > 0
      ? isDualShift
        ? `Day ${rs(calc.dayAdvClient)} + Night ${rs(calc.nightAdvClient)} (deducted)`
        : "Advance received from client (deducted)"
      : "None";

  const commDetail = isDualShift
    ? `Day ${rs(calc.dayCommissionTotal)} + Night ${rs(calc.nightCommissionTotal)}`
    : "Total bureau commission";

  const bureauAdvDetail =
    calc.bureauAdvances > 0
      ? isDualShift
        ? `Day ${rs(calc.dayAdvBureau)} + Night ${rs(calc.nightAdvBureau)}`
        : "Advance paid by bureau"
      : "None";

  interface SummaryRowMeta {
    cells: [string, string, string];
    kind: "normal" | "deduct" | "group" | "sub";
  }

  const summaryRowsMeta: SummaryRowMeta[] = [];

  if (isDualShift) {
    const dayName = bill.dayAccount?.staffName ? `${bill.dayAccount.staffName} — ` : "";
    const nightName = bill.nightAccount?.staffName ? `${bill.nightAccount.staffName} — ` : "";
    summaryRowsMeta.push(
      {
        cells: [
          "1. Payable to Day Staff",
          `${dayName}Gross ${rs(calc.dayStaffGrossPay)} - Adv ${rs(calc.dayAdvClient + calc.dayAdvBureau)}`,
          `+ ${rs(calc.payableToDayStaff)}`,
        ],
        kind: "normal",
      },
      {
        cells: [
          "2. Payable to Night Staff",
          `${nightName}Gross ${rs(calc.nightStaffGrossPay)} - Adv ${rs(calc.nightAdvClient + calc.nightAdvBureau)}`,
          `+ ${rs(calc.payableToNightStaff)}`,
        ],
        kind: "normal",
      },
      {
        cells: ["3. Advances Paid by Client", clientAdvDetail, `- ${rs(calc.advancesPaidByClient)}`],
        kind: "deduct",
      },
      {
        cells: ["4. Payable to Bureau", "Commission + Bureau Advances", `+ ${rs(calc.totalPayableToBureau)}`],
        kind: "group",
      },
      {
        cells: ["    • Commission", commDetail, `+ ${rs(calc.bureauCommission)}`],
        kind: "sub",
      },
      {
        cells: ["    • Advances Paid by Bureau", bureauAdvDetail, `+ ${rs(calc.bureauAdvances)}`],
        kind: "sub",
      },
    );
  } else {
    const singleName = isNightOnlySingle
      ? bill.nightAccount?.staffName || "Night shift staff"
      : bill.dayAccount?.staffName || bill.primaryStaffName || "Assigned staff";
    const singleGross = isNightOnlySingle ? calc.nightStaffGrossPay : calc.dayStaffGrossPay;
    const singleAdv = isNightOnlySingle
      ? calc.nightAdvClient + calc.nightAdvBureau
      : calc.dayAdvClient + calc.dayAdvBureau;
    const singleNet = isNightOnlySingle ? calc.payableToNightStaff : calc.payableToDayStaff;

    summaryRowsMeta.push(
      {
        cells: [
          "1. Payable to Staff",
          `${singleName} — Gross ${rs(singleGross)} - Adv ${rs(singleAdv)}`,
          `+ ${rs(singleNet)}`,
        ],
        kind: "normal",
      },
      {
        cells: ["2. Advances Paid by Client", clientAdvDetail, `- ${rs(calc.advancesPaidByClient)}`],
        kind: "deduct",
      },
      {
        cells: ["3. Payable to Bureau", "Commission + Bureau Advances", `+ ${rs(calc.totalPayableToBureau)}`],
        kind: "group",
      },
      {
        cells: ["    • Commission", commDetail, `+ ${rs(calc.bureauCommission)}`],
        kind: "sub",
      },
      {
        cells: ["    • Advances Paid by Bureau", bureauAdvDetail, `+ ${rs(calc.bureauAdvances)}`],
        kind: "sub",
      },
    );
  }

  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 9.4,
      cellPadding: { top: 3.1, right: 2.5, bottom: 3.1, left: 2.5 },
      textColor: bodyInk,
      lineColor: rule,
      lineWidth: { bottom: 0.25 },
      valign: "middle",
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 8.5,
      cellPadding: { top: 2.8, right: 2.5, bottom: 2.8, left: 2.5 },
      lineWidth: { top: 0.35, bottom: 0.35 },
      lineColor: rule,
    },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: "bold", textColor: ink },
      1: { cellWidth: 82, textColor: slate, fontSize: 8.4 },
      2: { cellWidth: 38, halign: "right", fontStyle: "bold", textColor: ink },
    },
    head: [[
      "Particular",
      "Details",
      { content: "Amount (INR)", styles: { halign: "right" } },
    ]],
    body: summaryRowsMeta.map((row) => row.cells),
    didParseCell(hookData) {
      if (hookData.section !== "body") return;
      const meta = summaryRowsMeta[hookData.row.index];
      if (!meta) return;
      if (meta.kind === "group") {
        hookData.cell.styles.fillColor = surface;
        hookData.cell.styles.textColor = ink;
        hookData.cell.styles.fontStyle = "bold";
      } else if (meta.kind === "sub") {
        hookData.cell.styles.fontSize = 8.6;
        hookData.cell.styles.cellPadding = { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 };
        hookData.cell.styles.textColor = slate;
        if (hookData.column.index === 0) {
          hookData.cell.styles.fontStyle = "normal";
        }
        if (hookData.column.index === 2) {
          hookData.cell.styles.fontStyle = "normal";
          hookData.cell.styles.textColor = bodyInk;
        }
      } else if (meta.kind === "deduct" && hookData.column.index === 2) {
        hookData.cell.styles.textColor = [180, 83, 9];
      }
    },
  });

  // Highlighted Net Payable Bar (Balance = final payable amount)
  const totalBarY = getLastTableY(doc, 210) + 4;

  doc.setFillColor(...template.tintBg);
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.6);
  doc.roundedRect(margin, totalBarY, contentWidth, 14, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  doc.text("Net Payable", margin + 5, totalBarY + 8.9);

  doc.setFontSize(14.5);
  doc.setTextColor(...accent);
  doc.text(rs(calc.balance), pageWidth - margin - 5, totalBarY + 9.2, { align: "right" });

  if (bill.notes.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...slate);
    doc.text(`Remarks: ${bill.notes.join(" | ")}`, margin, totalBarY + 18);
  }

  // 5. Payment Footer & Signatory anchored to bottom of A4 page (unified layout for Cash & Online)
  const hasQr = Boolean(paymentFooter.qrCodeDataUrl);
  const paymentBoxHeight = hasQr ? 44 : 38;
  const sigBlockHeight = 13;
  const footerStartY = Math.max(
    totalBarY + (bill.notes.length > 0 ? 22 : 17),
    pageHeight - 12 - paymentBoxHeight - sigBlockHeight - 3,
  );

  doc.setFillColor(...surface);
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, footerStartY, contentWidth, paymentBoxHeight, 2, 2, "FD");

  doc.setFillColor(...accent);
  doc.rect(margin, footerStartY, 1.8, paymentBoxHeight, "F");

  const textMaxWidth = hasQr ? contentWidth - 44 : contentWidth - 12;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...ink);
  doc.text("Payment Details", margin + 6, footerStartY + 7);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.2);
  doc.setTextColor(...bodyInk);
  doc.text(`UPI (GPay / PhonePe / Paytm): ${paymentFooter.upi}`, margin + 6, footerStartY + 13.5);
  doc.text(`Account Holder: ${paymentFooter.accountHolder}`, margin + 6, footerStartY + 19);
  doc.text(`Account Number: ${paymentFooter.accountNumber}`, margin + 6, footerStartY + 24.5);

  if (hasQr) {
    doc.text(`Bank: ${paymentFooter.bankAndBranch}`, margin + 76, footerStartY + 13.5);
    doc.text(`IFSC: ${paymentFooter.ifsc}`, margin + 76, footerStartY + 19);
    doc.text(`MICR: ${paymentFooter.micrCode}`, margin + 76, footerStartY + 24.5);

    const qrSize = 28;
    const qrX = pageWidth - margin - qrSize - 5;
    const qrY = footerStartY + 4;
    const qrData = paymentFooter.qrCodeDataUrl!;
    const imgFormat = qrData.startsWith("data:image/jpeg") || qrData.startsWith("data:image/jpg")
      ? "JPEG"
      : qrData.startsWith("data:image/webp")
        ? "WEBP"
        : "PNG";
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(qrX - 1.5, qrY - 1.5, qrSize + 3, qrSize + 3, 1.5, 1.5, "F");
    doc.addImage(qrData, imgFormat, qrX, qrY, qrSize, qrSize);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...slate);
    doc.text("Scan to Pay", qrX + qrSize / 2, qrY + qrSize + 5, { align: "center" });
  } else {
    doc.text(`Bank & Branch: ${paymentFooter.bankAndBranch}`, margin + 90, footerStartY + 13.5);
    doc.text(`IFSC: ${paymentFooter.ifsc}  |  MICR: ${paymentFooter.micrCode}`, margin + 90, footerStartY + 19);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.8);
  doc.setTextColor(...accent);
  const noteLines = doc.splitTextToSize(`Note: ${paymentFooter.note}`, textMaxWidth);
  doc.text(noteLines, margin + 6, footerStartY + 32);

  const sigY = footerStartY + paymentBoxHeight + 7;
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.35);
  doc.line(margin, sigY, pageWidth - margin, sigY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.8);
  doc.setTextColor(...slate);
  doc.text("Thank you for trusting Preeti Nursing Bureau with your care.", margin, sigY + 5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...ink);
  doc.text("Authorized Signatory — Preeti Nursing Bureau", pageWidth - margin, sigY + 5, { align: "right" });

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
