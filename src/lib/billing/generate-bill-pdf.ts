import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  computeBill,
  DEFAULT_PAYMENT_FOOTER,
  formatIndianAmount,
  type BillRecord,
  type PaymentFooterDetails,
} from "./bill-types";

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
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;

  // Minimal modern palette: deep ink, muted slate, hairline border, single accent
  const ink: [number, number, number] = [15, 23, 42];
  const slate: [number, number, number] = [100, 116, 139];
  const accent: [number, number, number] = [15, 118, 110];
  const surface: [number, number, number] = [248, 250, 252];
  const rule: [number, number, number] = [226, 232, 240];

  // Top accent bar
  doc.setFillColor(...accent);
  doc.rect(0, 0, pageWidth, 3, "F");

  // 1. Clean Invoice Header
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(25);
  doc.text(bill.bureauName || "Preeti Nursing Bureau", margin, 21);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...slate);
  doc.text("Home Nursing & Patient Care Services", margin, 28.5);

  // Right-aligned invoice meta
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...accent);
  doc.text("MONTHLY BILL", pageWidth - margin, 17, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...ink);
  doc.text(`Bill No: #${bill.serialNo || "1"}`, pageWidth - margin, 23.5, { align: "right" });
  doc.text(`Billing Month: ${bill.billingMonth || "-"}`, pageWidth - margin, 29, { align: "right" });
  doc.text(`Payment Mode: ${bill.paymentMode}`, pageWidth - margin, 34.5, { align: "right" });

  // Header divider
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.4);
  doc.line(margin, 41, pageWidth - margin, 41);

  // 2. Billed To & Caregiver / Rates (clean borderless two-column layout)
  const colRightX = margin + contentWidth * 0.54;
  const colLeftW = contentWidth * 0.48;
  const colRightW = contentWidth * 0.46;
  let infoY = 49;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(...slate);
  doc.text("BILLED TO", margin, infoY);
  doc.text("CAREGIVER & DAILY RATES", colRightX, infoY);

  infoY += 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.5);
  doc.setTextColor(...ink);
  doc.text(bill.clientName, margin, infoY);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  const addressLines = doc.splitTextToSize(bill.clientAddress || "-", colLeftW);
  doc.text(addressLines, margin, infoY + 6);
  const afterAddressY = infoY + 6 + addressLines.length * 4.8;
  doc.setTextColor(...slate);
  doc.text(`Phone: ${bill.clientContact || "-"}`, margin, afterAddressY + 1);

  // Right column details
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  const staffLines = doc.splitTextToSize(bill.primaryStaffName || "-", colRightW);
  doc.text(staffLines, colRightX, infoY);
  let rateY = infoY + staffLines.length * 5 + 1;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  if (bill.primaryStaffContact) {
    doc.text(`Staff Contact: ${bill.primaryStaffContact}`, colRightX, rateY);
    rateY += 5.2;
  }
  doc.text(`Total Daily Fee: Rs. ${formatIndianAmount(bill.totalDailyFee)}`, colRightX, rateY);
  doc.text(`Bureau Commission / Day: Rs. ${formatIndianAmount(bill.bureauCommissionPerDay)}`, colRightX, rateY + 5.2);
  doc.text(`Staff Daily Rate: Rs. ${formatIndianAmount(calc.staffDailyRate)}`, colRightX, rateY + 10.4);

  const afterInfoY = Math.max(afterAddressY + 7, rateY + 16) + 4;
  doc.setDrawColor(...rule);
  doc.line(margin, afterInfoY, pageWidth - margin, afterInfoY);

  // 3. Duty & Attendance Log (horizontal-rule modern table, no Excel grid)
  let y = afterInfoY + 9;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...slate);
  doc.text("DUTY & ATTENDANCE LOG", margin, y);

  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 9.5,
      cellPadding: { top: 3.5, right: 2, bottom: 3.5, left: 2 },
      textColor: [30, 41, 59],
      lineColor: rule,
      lineWidth: { bottom: 0.25 },
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 8.5,
      lineWidth: { top: 0.3, bottom: 0.3 },
      lineColor: rule,
    },
    columnStyles: {
      0: { cellWidth: 40, fontStyle: "bold" },
      1: { cellWidth: 38 },
      2: { cellWidth: 26 },
      3: { cellWidth: 26 },
      4: { cellWidth: 18, halign: "right" },
      5: { cellWidth: 30, halign: "right", textColor: slate },
    },
    head: [["Category", "Staff", "Start Date", "End Date", "Days", "Status"]],
    body: [
      [
        "Primary Duty",
        bill.primaryStaffName || "-",
        formatDisplayDate(bill.primaryStartDate),
        formatDisplayDate(bill.primaryEndDate),
        String(calc.primaryDutyDays),
        "Active",
      ],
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
    ],
    foot: [["Net Working Days", "", "", "Primary - Leave", String(calc.netWorkingDays), "Billable"]],
    footStyles: {
      fillColor: surface,
      textColor: ink,
      fontStyle: "bold",
      lineWidth: { top: 0.3, bottom: 0.4 },
      lineColor: rule,
    },
  });

  // 4. Billable Line Items (clean invoice breakdown)
  y = getLastTableY(doc, 150) + 12;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...slate);
  doc.text("BILL SUMMARY", margin, y);

  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 9.5,
      cellPadding: { top: 4, right: 2, bottom: 4, left: 2 },
      textColor: [30, 41, 59],
      lineColor: rule,
      lineWidth: { bottom: 0.25 },
    },
    headStyles: {
      fillColor: surface,
      textColor: slate,
      fontStyle: "bold",
      fontSize: 8.5,
      lineWidth: { top: 0.3, bottom: 0.3 },
      lineColor: rule,
    },
    columnStyles: {
      0: { cellWidth: 52, fontStyle: "bold" },
      1: { cellWidth: 86, textColor: slate },
      2: { cellWidth: 40, halign: "right", fontStyle: "bold" },
    },
    head: [["Description", "Details", "Amount (INR)"]],
    body: [
      [
        "Primary Staff Fees",
        `${calc.netWorkingDays} days x Rs. ${formatIndianAmount(calc.staffDailyRate)}/day`,
        `Rs. ${formatIndianAmount(calc.primaryStaffFees)}`,
      ],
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
    ],
  });

  // Highlighted Total Payable Bar
  const totalBarY = getLastTableY(doc, 210) + 4;
  doc.setFillColor(...surface);
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, totalBarY, contentWidth, 14, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...ink);
  doc.text("Total Amount Payable", margin + 5, totalBarY + 9);

  doc.setFontSize(13);
  doc.setTextColor(...accent);
  doc.text(`Rs. ${formatIndianAmount(calc.totalAmountPayable)}`, pageWidth - margin - 5, totalBarY + 9.2, { align: "right" });

  if (bill.notes.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(...slate);
    doc.text(`Remarks: ${bill.notes.join(" | ")}`, margin, totalBarY + 20);
  }

  // 5. Payment Footer & Signatory anchored to bottom of A4 page
  const hasQr = bill.paymentMode === "Online" && Boolean(paymentFooter.qrCodeDataUrl);
  const paymentBoxHeight = bill.paymentMode === "Online" ? (hasQr ? 44 : 40) : 18;
  const sigBlockHeight = 14;
  const footerStartY = Math.max(
    totalBarY + (bill.notes.length > 0 ? 25 : 18),
    pageHeight - 14 - paymentBoxHeight - sigBlockHeight - 4,
  );

  doc.setFillColor(...surface);
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, footerStartY, contentWidth, paymentBoxHeight, 2, 2, "FD");

  // Subtle left accent stripe on payment card
  doc.setFillColor(...accent);
  doc.rect(margin, footerStartY, 1.5, paymentBoxHeight, "F");

  if (bill.paymentMode === "Online") {
    const textMaxWidth = hasQr ? contentWidth - 46 : contentWidth - 12;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...ink);
    doc.text("Payment Details (Online Transfer)", margin + 6, footerStartY + 7);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(`UPI (GPay / PhonePe / Paytm): ${paymentFooter.upi}`, margin + 6, footerStartY + 13.5);
    doc.text(`Account Holder: ${paymentFooter.accountHolder}`, margin + 6, footerStartY + 19);
    doc.text(`Account Number: ${paymentFooter.accountNumber}`, margin + 6, footerStartY + 24.5);

    if (hasQr) {
      doc.text(`Bank: ${paymentFooter.bankAndBranch}`, margin + 74, footerStartY + 13.5);
      doc.text(`IFSC: ${paymentFooter.ifsc}`, margin + 74, footerStartY + 19);
      doc.text(`MICR: ${paymentFooter.micrCode}`, margin + 74, footerStartY + 24.5);

      // Render uploaded QR code on the right side of the payment card
      const qrSize = 29;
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
      doc.setFontSize(7.5);
      doc.setTextColor(...slate);
      doc.text("Scan to Pay", qrX + qrSize / 2, qrY + qrSize + 5, { align: "center" });
    } else {
      doc.text(`Bank & Branch: ${paymentFooter.bankAndBranch}`, margin + 94, footerStartY + 13.5);
      doc.text(`IFSC: ${paymentFooter.ifsc}   |   MICR: ${paymentFooter.micrCode}`, margin + 94, footerStartY + 19);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.3);
    doc.setTextColor(...accent);
    const noteLines = doc.splitTextToSize(`Note: ${paymentFooter.note}`, textMaxWidth);
    doc.text(noteLines, margin + 6, footerStartY + 32);
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...ink);
    doc.text("Payment Mode: Cash", margin + 6, footerStartY + 7.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.8);
    doc.setTextColor(...slate);
    doc.text("Cash payment receipt — thank you for choosing Preeti Nursing Bureau.", margin + 6, footerStartY + 13.5);
  }

  // Bottom footer line
  const sigY = footerStartY + paymentBoxHeight + 8;
  doc.setDrawColor(...rule);
  doc.setLineWidth(0.3);
  doc.line(margin, sigY, pageWidth - margin, sigY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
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
