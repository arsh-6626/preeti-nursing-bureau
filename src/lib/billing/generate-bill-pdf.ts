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
    accent: [30, 64, 175], // Royal Blue
    tintBg: [239, 246, 255],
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
  const isDualShift = bill.dutyType === "12hr_day_night";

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

  // Right-aligned invoice badge & metadata
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...accent);
  doc.text(template.title, pageWidth - margin, 16, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...ink);
  doc.text(`Bill No: #${bill.serialNo || "1"}`, pageWidth - margin, 22, { align: "right" });
  doc.text(`Billing Month: ${bill.billingMonth || "-"}`, pageWidth - margin, 27, { align: "right" });
  doc.text(`Payment Mode: ${bill.paymentMode}`, pageWidth - margin, 32, { align: "right" });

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
  doc.text("DUTY & RATE DETAILS", colRightX, infoY);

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

  if (isStructured) {
    if (isDualShift) {
      const d = bill.dayAccount;
      const n = bill.nightAccount;
      doc.text(
        `Day Rate: ${rs(d?.totalDailyRate ?? 0)} (Staff ${rs(d?.staffDailyRate ?? 0)} + Comm ${rs(d?.commissionDailyRate ?? 0)})`,
        colRightX,
        rateY,
      );
      rateY += 4.6;
      doc.text(
        `Night Rate: ${rs(n?.totalDailyRate ?? 0)} (Staff ${rs(n?.staffDailyRate ?? 0)} + Comm ${rs(n?.commissionDailyRate ?? 0)})`,
        colRightX,
        rateY,
      );
      rateY += 4.6;
    } else {
      const shift = bill.dayAccount ?? bill.nightAccount;
      const shiftLabel = bill.dayAccount ? "Day" : "Night";
      doc.text(
        `${shiftLabel} Total Rate: ${rs(shift?.totalDailyRate ?? 0)}/day (Staff ${rs(shift?.staffDailyRate ?? 0)} + Comm ${rs(shift?.commissionDailyRate ?? 0)})`,
        colRightX,
        rateY,
      );
      rateY += 4.6;
    }
  } else {
    if (bill.primaryStaffContact) {
      doc.text(`Staff Contact: ${bill.primaryStaffContact}`, colRightX, rateY);
      rateY += 4.6;
    }
    doc.text(`Total Daily Fee: ${rs(bill.totalDailyFee)}`, colRightX, rateY);
    rateY += 4.6;
    doc.text(`Bureau Commission / Day: ${rs(bill.bureauCommissionPerDay)}  |  Staff / Day: ${rs(calc.staffDailyRate)}`, colRightX, rateY);
    rateY += 4.6;
  }

  const afterInfoY = Math.max(afterAddressY + 5.5, rateY + 1.5);
  doc.setDrawColor(...rule);
  doc.line(margin, afterInfoY, pageWidth - margin, afterInfoY);

  // 3. Duty & Attendance Log (distinct structure for 12hr x1, 12hr x2, and 24hr)
  let y = afterInfoY + 6.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...ink);
  doc.text(
    isDualShift
      ? "DUTY & ATTENDANCE LOG (12 HRS × 2 — DAY & NIGHT)"
      : bill.dutyType === "12hr"
        ? "DUTY & ATTENDANCE LOG (12 HRS × 1)"
        : "DUTY & ATTENDANCE LOG (24 HRS)",
    margin,
    y,
  );

  if (isStructured) {
    const dutyRows: string[][] = [];
    const activeSingleShift =
      bill.dutyType === "24hr"
        ? bill.dayAccount ?? bill.nightAccount
        : bill.dayAccount ?? bill.nightAccount;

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
      const isNightOnly = bill.dutyType === "12hr" && !bill.dayAccount && Boolean(bill.nightAccount);
      const shiftTitle =
        bill.dutyType === "24hr"
          ? "24 hrs Duty"
          : isNightOnly
            ? "Night Shift (12 hrs)"
            : "Day Shift (12 hrs)";
      const dutiesCount = isNightOnly ? calc.nightDuties : calc.dayDuties;
      const shiftGross = isNightOnly ? calc.nightGross : calc.dayGross;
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
      startY: y + 2.5,
      margin: { left: margin, right: margin },
      theme: "plain",
      styles: {
        font: "helvetica",
        fontSize: 9,
        cellPadding: { top: 2.6, right: 1.8, bottom: 2.6, left: 1.8 },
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
        0: { cellWidth: 34, fontStyle: "bold" },
        1: { cellWidth: 30 },
        2: { cellWidth: 16, halign: "right" },
        3: { cellWidth: 24, halign: "right" },
        4: { cellWidth: 24, halign: "right" },
        5: { cellWidth: 26, halign: "right" },
        6: { cellWidth: 28, halign: "right", fontStyle: "bold", textColor: ink },
      },
      head: [["Shift", "Staff Name", "Duties", "@ Staff", "@ Comm.", "@ Total", "Shift Gross"]],
      body: dutyRows,
      foot: [["Total", "", String(calc.dayDuties + calc.nightDuties), "", "", "Gross Due", rs(calc.totalDueAmount)]],
      footStyles: {
        fillColor: surface,
        textColor: ink,
        fontStyle: "bold",
        fontSize: 9,
        lineWidth: { top: 0.3, bottom: 0.4 },
        lineColor: rule,
      },
    });

    // Double-staff bill (12 hrs × 2) includes separate Day & Night Staff Account Breakdown
    if (isDualShift) {
      y = getLastTableY(doc, 110) + 6.5;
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
          rs(calc.dayAdvClient),
          rs(calc.dayAdvBureau),
          rs(calc.payableToDayStaff),
        ]);
      }
      if (bill.nightAccount) {
        staffAccRows.push([
          "Night Staff",
          bill.nightAccount.staffName || "-",
          rs(calc.nightStaffGrossPay),
          rs(calc.nightAdvClient),
          rs(calc.nightAdvBureau),
          rs(calc.payableToNightStaff),
        ]);
      }

      autoTable(doc, {
        startY: y + 2.5,
        margin: { left: margin, right: margin },
        theme: "plain",
        styles: {
          font: "helvetica",
          fontSize: 8.8,
          cellPadding: { top: 2.3, right: 1.8, bottom: 2.3, left: 1.8 },
          textColor: bodyInk,
          lineColor: rule,
          lineWidth: { bottom: 0.25 },
        },
        headStyles: {
          fillColor: surface,
          textColor: slate,
          fontStyle: "bold",
          fontSize: 8.2,
          lineWidth: { top: 0.3, bottom: 0.3 },
          lineColor: rule,
        },
        columnStyles: {
          0: { cellWidth: 26, fontStyle: "bold" },
          1: { cellWidth: 36 },
          2: { cellWidth: 30, halign: "right" },
          3: { cellWidth: 30, halign: "right" },
          4: { cellWidth: 30, halign: "right" },
          5: { cellWidth: 30, halign: "right", fontStyle: "bold", textColor: ink },
        },
        head: [["Account", "Staff Name", "Gross Pay", "Adv (Client)", "Adv (Bureau)", "Net Payable"]],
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

  // 4. Final Bill Summary
  // - Double staff bill (12 hr double): separate Payable to Day Staff & Payable to Night Staff
  // - Single staff bill (24 hr / 12 hr single): single staff line for whoever is working
  y = getLastTableY(doc, 130) + 7.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...ink);
  doc.text("BILL SUMMARY", margin, y);

  const dayStaffLabel = bill.dayAccount?.staffName ? ` (${bill.dayAccount.staffName})` : "";
  const nightStaffLabel = bill.nightAccount?.staffName ? ` (${bill.nightAccount.staffName})` : "";
  const isNightOnlySingle = !isDualShift && bill.dutyType === "12hr" && !bill.dayAccount && Boolean(bill.nightAccount);

  const billSummaryRows: [string, string, string][] = [
    [
      "Total Due Amount",
      isDualShift
        ? `Day Gross ${rs(calc.dayGross)} + Night Gross ${rs(calc.nightGross)}`
        : "Gross amount before advances",
      rs(calc.totalDueAmount),
    ],
    [
      "Advances Paid by Client",
      calc.advancesPaidByClient > 0
        ? isDualShift
          ? `Day ${rs(calc.dayAdvClient)} + Night ${rs(calc.nightAdvClient)}`
          : "Advance received from client"
        : "None",
      rs(calc.advancesPaidByClient),
    ],
    [
      "Balance",
      "Total Due Amount - Advances Paid by Client",
      rs(calc.balance),
    ],
  ];

  if (isDualShift) {
    billSummaryRows.push(
      [
        `Payable to Day Staff${dayStaffLabel}`,
        isStructured ? `Gross ${rs(calc.dayStaffGrossPay)} - Client Adv ${rs(calc.dayAdvClient)} - Bureau Adv ${rs(calc.dayAdvBureau)}` : "Day staff share",
        rs(calc.payableToDayStaff),
      ],
      [
        `Payable to Night Staff${nightStaffLabel}`,
        isStructured ? `Gross ${rs(calc.nightStaffGrossPay)} - Client Adv ${rs(calc.nightAdvClient)} - Bureau Adv ${rs(calc.nightAdvBureau)}` : "Night staff share",
        rs(calc.payableToNightStaff),
      ],
    );
  } else if (isNightOnlySingle) {
    billSummaryRows.push([
      `Payable to Night Staff${nightStaffLabel}`,
      isStructured
        ? `Gross ${rs(calc.nightStaffGrossPay)} - Client Adv ${rs(calc.nightAdvClient)} - Bureau Adv ${rs(calc.nightAdvBureau)}`
        : "Staff share",
      rs(calc.payableToNightStaff),
    ]);
  } else {
    billSummaryRows.push([
      `Payable to ${bill.dutyType === "24hr" ? "Staff" : "Day Staff"}${dayStaffLabel || (bill.primaryStaffName ? ` (${bill.primaryStaffName})` : "")}`,
      isStructured
        ? `Gross ${rs(calc.dayStaffGrossPay)} - Client Adv ${rs(calc.dayAdvClient)} - Bureau Adv ${rs(calc.dayAdvBureau)}`
        : "Staff share",
      rs(calc.payableToDayStaff),
    ]);
  }

  billSummaryRows.push(
    [
      "Bureau Commission",
      isDualShift
        ? `Day ${rs(calc.dayCommissionTotal)} + Night ${rs(calc.nightCommissionTotal)}`
        : "Total commission earned",
      rs(calc.bureauCommission),
    ],
    [
      "Bureau Advances",
      calc.bureauAdvances > 0
        ? isDualShift
          ? `Day ${rs(calc.dayAdvBureau)} + Night ${rs(calc.nightAdvBureau)}`
          : "Advance paid by bureau"
        : "None",
      rs(calc.bureauAdvances),
    ],
    [
      "Total Payable by Bureau",
      "Bureau Commission + Bureau Advances",
      rs(calc.totalPayableByBureau),
    ],
  );

  const lastRowIndex = billSummaryRows.length - 1;

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: margin, right: margin },
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 9.2,
      cellPadding: { top: 2.6, right: 2, bottom: 2.6, left: 2 },
      textColor: bodyInk,
      lineColor: rule,
      lineWidth: { bottom: 0.25 },
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 8.5,
      lineWidth: { top: 0.35, bottom: 0.35 },
      lineColor: rule,
    },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: "bold" },
      1: { cellWidth: 80, textColor: slate, fontSize: 8.5 },
      2: { cellWidth: 40, halign: "right", fontStyle: "bold", textColor: ink },
    },
    head: [["Summary Item", "Details", "Amount (INR)"]],
    body: billSummaryRows,
    didParseCell(hookData) {
      if (hookData.section === "body" && (hookData.row.index === 2 || hookData.row.index === lastRowIndex)) {
        hookData.cell.styles.fillColor = template.tintBg;
        hookData.cell.styles.textColor = accent;
        hookData.cell.styles.fontStyle = "bold";
      }
    },
  });

  // Highlighted Balance Bar
  const totalBarY = getLastTableY(doc, 210) + 3.5;
  doc.setFillColor(...template.tintBg);
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.55);
  doc.roundedRect(margin, totalBarY, contentWidth, 13.5, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.5);
  doc.setTextColor(...ink);
  doc.text("Balance Payable (Client)", margin + 5, totalBarY + 8.6);

  doc.setFontSize(14);
  doc.setTextColor(...accent);
  doc.text(rs(calc.balance), pageWidth - margin - 5, totalBarY + 8.9, { align: "right" });

  if (bill.notes.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...slate);
    doc.text(`Remarks: ${bill.notes.join(" | ")}`, margin, totalBarY + 18);
  }

  // 5. Payment Footer & Signatory anchored to bottom of A4 page
  const hasQr = bill.paymentMode === "Online" && Boolean(paymentFooter.qrCodeDataUrl);
  const paymentBoxHeight = bill.paymentMode === "Online" ? (hasQr ? 44 : 38) : 18;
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

  if (bill.paymentMode === "Online") {
    const textMaxWidth = hasQr ? contentWidth - 44 : contentWidth - 12;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...ink);
    doc.text("Payment Details (Online Transfer)", margin + 6, footerStartY + 7);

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
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...ink);
    doc.text("Payment Mode: Cash", margin + 6, footerStartY + 7);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.2);
    doc.setTextColor(...slate);
    doc.text("Cash payment receipt — thank you for choosing Preeti Nursing Bureau.", margin + 6, footerStartY + 13);
  }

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
