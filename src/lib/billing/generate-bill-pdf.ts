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

const DUTY_TYPE_LABELS: Record<BillDutyType, string> = {
  "12hr": "12 hrs",
  "24hr": "24 hrs",
  "12hr_day_night": "12 hrs Day + Night",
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

/** Generates a clean, modern A4 invoice PDF for a single customer bill. */
export function buildCustomerBillPdf(
  bill: BillRecord,
  paymentFooter: PaymentFooterDetails = DEFAULT_PAYMENT_FOOTER,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const calc = computeBill(bill);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;

  // High-contrast, minimal palette for crisp readability
  const ink: [number, number, number] = [15, 23, 42];
  const bodyInk: [number, number, number] = [30, 41, 59];
  const slate: [number, number, number] = [71, 85, 105];
  const accent: [number, number, number] = [15, 118, 110];
  const surface: [number, number, number] = [248, 250, 252];
  const rule: [number, number, number] = [214, 222, 232];

  // Top accent bar
  doc.setFillColor(...accent);
  doc.rect(0, 0, pageWidth, 3.5, "F");

  // 1. Clean Invoice Header
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(26);
  doc.text(bill.bureauName || "Preeti Nursing Bureau", margin, 21);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...slate);
  doc.text("Home Nursing & Patient Care Services", margin, 28.5);

  // Right-aligned invoice meta
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...accent);
  doc.text("MONTHLY BILL", pageWidth - margin, 17, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  doc.text(`Bill No: #${bill.serialNo || "1"}`, pageWidth - margin, 23.5, { align: "right" });
  doc.text(`Billing Month: ${bill.billingMonth || "-"}`, pageWidth - margin, 29.5, { align: "right" });
  doc.text(`Payment Mode: ${bill.paymentMode}`, pageWidth - margin, 35.5, { align: "right" });

  // Header divider
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.45);
  doc.line(margin, 41, pageWidth - margin, 41);

  // 2. Billed To & Caregiver / Rates (clean borderless two-column layout)
  const colRightX = margin + contentWidth * 0.52;
  const colLeftW = contentWidth * 0.47;
  const colRightW = contentWidth * 0.48;
  let infoY = 48.5;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...slate);
  doc.text("BILLED TO", margin, infoY);
  doc.text("CAREGIVER & DAILY RATES", colRightX, infoY);

  infoY += 6.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...ink);
  doc.text(bill.clientName, margin, infoY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...bodyInk);
  const addressLines = doc.splitTextToSize(bill.clientAddress || "-", colLeftW);
  doc.text(addressLines, margin, infoY + 6.2);
  const afterAddressY = infoY + 6.2 + addressLines.length * 5.2;
  doc.setTextColor(...ink);
  doc.text(`Phone: ${bill.clientContact || "-"}`, margin, afterAddressY + 1.5);

  // Right column details
  const dutyLabel = DUTY_TYPE_LABELS[bill.dutyType] ?? "24 hrs";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...ink);
  const staffLines = doc.splitTextToSize(bill.primaryStaffName || "-", colRightW);
  doc.text(staffLines, colRightX, infoY);
  let rateY = infoY + staffLines.length * 5.5 + 1.5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...bodyInk);
  doc.text(`Duty Type: ${dutyLabel}`, colRightX, rateY);
  rateY += 5.5;
  if (bill.primaryStaffContact) {
    doc.text(`Staff Contact: ${bill.primaryStaffContact}`, colRightX, rateY);
    rateY += 5.5;
  }
  doc.text(`Total Daily Fee: Rs. ${formatIndianAmount(bill.totalDailyFee)}`, colRightX, rateY);
  doc.text(`Bureau Commission / Day: Rs. ${formatIndianAmount(bill.bureauCommissionPerDay)}`, colRightX, rateY + 5.5);
  doc.text(`Staff Daily Rate: Rs. ${formatIndianAmount(calc.staffDailyRate)}`, colRightX, rateY + 11);

  const afterInfoY = Math.max(afterAddressY + 7, rateY + 16.5) + 3.5;
  doc.setDrawColor(...rule);
  doc.line(margin, afterInfoY, pageWidth - margin, afterInfoY);

  // 3. Duty & Attendance Log (horizontal-rule modern table, no Excel grid)
  let y = afterInfoY + 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  doc.text("DUTY & ATTENDANCE LOG", margin, y);

  const isDualShift = bill.dutyType === "12hr_day_night";
  const dutyLogRows: string[][] = [];

  if (isDualShift) {
    const dayEntry = bill.staffEntries?.[0];
    const nightEntry = bill.staffEntries?.[1];
    const fallbackNames = splitStaffNames(bill.primaryStaffName);
    const dayName = dayEntry?.name || fallbackNames[0] || "-";
    const nightName = nightEntry?.name || fallbackNames[1] || "-";
    const dayDays = dayEntry?.days && dayEntry.days > 0 ? dayEntry.days : calc.primaryDutyDays;
    const nightDays = nightEntry?.days && nightEntry.days > 0 ? nightEntry.days : calc.primaryDutyDays;

    dutyLogRows.push(
      [
        "Day Shift (12 hrs)",
        dayName,
        formatDisplayDate(bill.primaryStartDate),
        formatDisplayDate(bill.primaryEndDate),
        String(dayDays),
        "Active",
      ],
      [
        "Night Shift (12 hrs)",
        nightName,
        formatDisplayDate(bill.primaryStartDate),
        formatDisplayDate(bill.primaryEndDate),
        String(nightDays),
        "Active",
      ],
    );
  } else {
    dutyLogRows.push([
      `Primary Duty (${dutyLabel})`,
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
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 10.5,
      cellPadding: { top: 3.2, right: 2, bottom: 3.2, left: 2 },
      textColor: bodyInk,
      lineColor: rule,
      lineWidth: { bottom: 0.25 },
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 9.5,
      lineWidth: { top: 0.35, bottom: 0.35 },
      lineColor: rule,
    },
    columnStyles: {
      0: { cellWidth: 44, fontStyle: "bold" },
      1: { cellWidth: 36 },
      2: { cellWidth: 27 },
      3: { cellWidth: 27 },
      4: { cellWidth: 16, halign: "right" },
      5: { cellWidth: 30, halign: "right", textColor: slate },
    },
    head: [["Category", "Staff", "Start Date", "End Date", "Days", "Status"]],
    body: dutyLogRows,
    foot: [["Net Working Days", "", "", "Primary - Leave", String(calc.netWorkingDays), "Billable"]],
    footStyles: {
      fillColor: surface,
      textColor: ink,
      fontStyle: "bold",
      fontSize: 10.5,
      lineWidth: { top: 0.35, bottom: 0.45 },
      lineColor: rule,
    },
  });

  // 4. Billable Line Items (clean invoice breakdown)
  y = getLastTableY(doc, 150) + 10;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  doc.text("BILL SUMMARY", margin, y);

  const billSummaryRows: [string, string, string][] = [];
  const dualNames = splitStaffNames(bill.primaryStaffName);
  if (isDualShift && ((bill.staffEntries && bill.staffEntries.length > 1) || dualNames.length > 1)) {
    const entries =
      bill.staffEntries && bill.staffEntries.length > 1
        ? bill.staffEntries
        : dualNames.map((name) => ({ name, rate: 0, days: calc.netWorkingDays, grossAmount: 0 }));
    const totalEntryGross = entries.reduce((acc, s) => acc + s.grossAmount, 0);
    let allocated = 0;
    entries.forEach((entry, idx) => {
      const isLast = idx === entries.length - 1;
      const share = isLast
        ? Math.round((calc.primaryStaffFees - allocated) * 100) / 100
        : totalEntryGross > 0
          ? Math.round(calc.primaryStaffFees * (entry.grossAmount / totalEntryGross) * 100) / 100
          : Math.round((calc.primaryStaffFees / entries.length) * 100) / 100;
      allocated += share;
      const detail =
        entry.days > 0 && entry.rate > 0
          ? `${entry.days} days @ Rs. ${formatIndianAmount(entry.rate)}/day`
          : `${calc.netWorkingDays} days`;
      billSummaryRows.push([`Staff Fees — ${entry.name}`, detail, `Rs. ${formatIndianAmount(share)}`]);
    });
  } else {
    billSummaryRows.push([
      `Primary Staff Fees (${dutyLabel})`,
      `${calc.netWorkingDays} days x Rs. ${formatIndianAmount(calc.staffDailyRate)}/day`,
      `Rs. ${formatIndianAmount(calc.primaryStaffFees)}`,
    ]);
  }

  billSummaryRows.push(
    [
      "Bureau Commission",
      `(${calc.netWorkingDays} + ${bill.replacementDays}) days x Rs. ${formatIndianAmount(bill.bureauCommissionPerDay)}/day`,
      `Rs. ${formatIndianAmount(calc.bureauCommissionTotal)}`,
    ],
    [
      "Replacement Charges",
      `${bill.replacementDays} days x Rs. ${formatIndianAmount(calc.staffDailyRate)}/day`,
      `Rs. ${formatIndianAmount(calc.replacementCharges)}`,
    ],
    [
      "Adjustments / Advance",
      bill.adjustments < 0 ? "Advance / Discount applied" : bill.adjustments > 0 ? "Additional balance / charge" : "None",
      `Rs. ${formatIndianAmount(bill.adjustments)}`,
    ],
  );

  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 10.5,
      cellPadding: { top: 3.5, right: 2, bottom: 3.5, left: 2 },
      textColor: bodyInk,
      lineColor: rule,
      lineWidth: { bottom: 0.25 },
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 9.5,
      lineWidth: { top: 0.35, bottom: 0.35 },
      lineColor: rule,
    },
    columnStyles: {
      0: { cellWidth: 54, fontStyle: "bold" },
      1: { cellWidth: 84, textColor: slate },
      2: { cellWidth: 42, halign: "right", fontStyle: "bold", textColor: ink },
    },
    head: [["Description", "Details", "Amount (INR)"]],
    body: billSummaryRows,
  });

  // Highlighted Total Payable Bar
  const totalBarY = getLastTableY(doc, 210) + 4;
  doc.setFillColor(...surface);
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.55);
  doc.roundedRect(margin, totalBarY, contentWidth, 15, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.setTextColor(...ink);
  doc.text("Total Amount Payable", margin + 5, totalBarY + 9.5);

  doc.setFontSize(15);
  doc.setTextColor(...accent);
  doc.text(`Rs. ${formatIndianAmount(calc.totalAmountPayable)}`, pageWidth - margin - 5, totalBarY + 9.8, { align: "right" });

  if (bill.notes.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...slate);
    doc.text(`Remarks: ${bill.notes.join(" | ")}`, margin, totalBarY + 21);
  }

  // 5. Payment Footer & Signatory anchored to bottom of A4 page
  const hasQr = bill.paymentMode === "Online" && Boolean(paymentFooter.qrCodeDataUrl);
  const paymentBoxHeight = bill.paymentMode === "Online" ? (hasQr ? 47 : 42) : 20;
  const sigBlockHeight = 14;
  const footerStartY = Math.max(
    totalBarY + (bill.notes.length > 0 ? 25 : 19),
    pageHeight - 13 - paymentBoxHeight - sigBlockHeight - 4,
  );

  doc.setFillColor(...surface);
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, footerStartY, contentWidth, paymentBoxHeight, 2, 2, "FD");

  // Subtle left accent stripe on payment card
  doc.setFillColor(...accent);
  doc.rect(margin, footerStartY, 1.8, paymentBoxHeight, "F");

  if (bill.paymentMode === "Online") {
    const textMaxWidth = hasQr ? contentWidth - 46 : contentWidth - 12;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...ink);
    doc.text("Payment Details (Online Transfer)", margin + 6, footerStartY + 7.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...bodyInk);
    doc.text(`UPI (GPay / PhonePe / Paytm): ${paymentFooter.upi}`, margin + 6, footerStartY + 14.5);
    doc.text(`Account Holder: ${paymentFooter.accountHolder}`, margin + 6, footerStartY + 20.5);
    doc.text(`Account Number: ${paymentFooter.accountNumber}`, margin + 6, footerStartY + 26.5);

    if (hasQr) {
      doc.text(`Bank: ${paymentFooter.bankAndBranch}`, margin + 78, footerStartY + 14.5);
      doc.text(`IFSC: ${paymentFooter.ifsc}`, margin + 78, footerStartY + 20.5);
      doc.text(`MICR: ${paymentFooter.micrCode}`, margin + 78, footerStartY + 26.5);

      const qrSize = 30;
      const qrX = pageWidth - margin - qrSize - 5;
      const qrY = footerStartY + 4.5;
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
      doc.setFontSize(8.5);
      doc.setTextColor(...slate);
      doc.text("Scan to Pay", qrX + qrSize / 2, qrY + qrSize + 5.5, { align: "center" });
    } else {
      doc.text(`Bank & Branch: ${paymentFooter.bankAndBranch}`, margin + 92, footerStartY + 14.5);
      doc.text(`IFSC: ${paymentFooter.ifsc}  |  MICR: ${paymentFooter.micrCode}`, margin + 92, footerStartY + 20.5);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...accent);
    const noteLines = doc.splitTextToSize(`Note: ${paymentFooter.note}`, textMaxWidth);
    doc.text(noteLines, margin + 6, footerStartY + 34);
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...ink);
    doc.text("Payment Mode: Cash", margin + 6, footerStartY + 8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...slate);
    doc.text("Cash payment receipt — thank you for choosing Preeti Nursing Bureau.", margin + 6, footerStartY + 14.5);
  }

  // Bottom footer line
  const sigY = footerStartY + paymentBoxHeight + 8;
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.35);
  doc.line(margin, sigY, pageWidth - margin, sigY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...slate);
  doc.text("Thank you for trusting Preeti Nursing Bureau with your care.", margin, sigY + 5.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...ink);
  doc.text("Authorized Signatory — Preeti Nursing Bureau", pageWidth - margin, sigY + 5.5, { align: "right" });

  return doc;
}

/** Triggers browser download of an individual customer bill PDF. */
export function downloadCustomerBillPdf(
  bill: BillRecord,
  paymentFooter: PaymentFooterDetails = DEFAULT_PAYMENT_FOOTER,
): void {
  const doc = buildCustomerBillPdf(bill, paymentFooter);
  const monthSlug = sanitizeFilePart(bill.billingMonth || "bill");
  const nameSlug = sanitizeFilePart(bill.clientName);
  const fileName = `${bill.serialNo ? `${bill.serialNo}-` : ""}${nameSlug}-${monthSlug}.pdf`;
  doc.save(fileName);
}
