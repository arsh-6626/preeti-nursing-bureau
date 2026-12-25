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

/** Generates and returns a jsPDF document for a single customer bill. */
export function buildCustomerBillPdf(
  bill: BillRecord,
  paymentFooter: PaymentFooterDetails = DEFAULT_PAYMENT_FOOTER,
): jsPDF {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const calc = computeBill(bill);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Brand colors matching Preeti Nursing Bureau theme
  const navy: [number, number, number] = [15, 34, 55];
  const teal: [number, number, number] = [15, 118, 110];
  const mist: [number, number, number] = [244, 247, 250];
  const lineGray: [number, number, number] = [214, 222, 230];
  const muted: [number, number, number] = [90, 104, 120];

  // Subtle full-page outer frame
  doc.setDrawColor(...lineGray);
  doc.setLineWidth(0.35);
  doc.rect(margin - 3, 9, contentWidth + 6, pageHeight - 18);

  // 1. Header & Billing Info
  doc.setFillColor(...navy);
  doc.rect(margin, 12, contentWidth, 30, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(19);
  doc.text(bill.bureauName || "Preeti Nursing Bureau", margin + 6, 24);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("Home Nursing & Patient Care Services — Monthly Statement", margin + 6, 33);

  // Right-side billing metadata box inside header
  const metaX = pageWidth - margin - 60;
  doc.setFontSize(9.5);
  doc.setFont("helvetica", "bold");
  doc.text(`Bill No: #${bill.serialNo || "1"}`, metaX, 20);
  doc.text(`Billing Month: ${bill.billingMonth || "-"}`, metaX, 27);
  doc.text(`Payment Mode: ${bill.paymentMode}`, metaX, 34);

  // 2. Client Details & 3. Staff / Daily Rates (side-by-side table)
  autoTable(doc, {
    startY: 48,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 9.5,
      cellPadding: 4,
      lineColor: lineGray,
      lineWidth: 0.3,
      textColor: [25, 35, 48],
    },
    headStyles: {
      fillColor: mist,
      textColor: navy,
      fontStyle: "bold",
      fontSize: 10,
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.5 },
      1: { cellWidth: contentWidth * 0.5 },
    },
    head: [["Client Details", "Staff & Daily Rates"]],
    body: [
      [
        [
          `Client Name: ${bill.clientName}`,
          `Address: ${bill.clientAddress || "-"}`,
          `Client Contact: ${bill.clientContact || "-"}`,
        ].join("\n\n"),
        [
          `Primary Staff: ${bill.primaryStaffName || "-"}`,
          `Staff Contact: ${bill.primaryStaffContact || "-"}`,
          `Total Daily Fee: Rs. ${formatIndianAmount(bill.totalDailyFee)}`,
          `Bureau Commission / Day: Rs. ${formatIndianAmount(bill.bureauCommissionPerDay)}`,
          `Staff Daily Rate: Rs. ${formatIndianAmount(calc.staffDailyRate)}`,
        ].join("\n"),
      ],
    ],
  });

  // 4. Duty & Attendance Log
  let y = getLastTableY(doc, 96) + 9;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...navy);
  doc.text("Duty & Attendance Log", margin, y);

  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 9.5,
      cellPadding: 3.6,
      lineColor: lineGray,
      lineWidth: 0.3,
      textColor: [25, 35, 48],
    },
    headStyles: {
      fillColor: navy,
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 40, fontStyle: "bold" },
      1: { cellWidth: 40 },
      2: { cellWidth: 26 },
      3: { cellWidth: 26 },
      4: { cellWidth: 20, halign: "right" },
      5: { cellWidth: 30 },
    },
    head: [["Category", "Staff Name", "Start Date", "End Date", "Total Days", "Status"]],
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
        "Leave Period / Days Off",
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
        "Standby / As Needed",
      ],
    ],
    foot: [["Net Working Days", "", "", "Primary - Leave", String(calc.netWorkingDays), "Billable Days"]],
    footStyles: {
      fillColor: mist,
      textColor: navy,
      fontStyle: "bold",
    },
  });

  // 5. Billable Line Items
  y = getLastTableY(doc, 155) + 9;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...navy);
  doc.text("Billable Line Items", margin, y);

  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 9.5,
      cellPadding: 4,
      lineColor: lineGray,
      lineWidth: 0.3,
      textColor: [25, 35, 48],
    },
    headStyles: {
      fillColor: navy,
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 52, fontStyle: "bold" },
      1: { cellWidth: 90 },
      2: { cellWidth: 40, halign: "right", fontStyle: "bold" },
    },
    head: [["Description", "Calculation", "Amount (INR)"]],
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
    foot: [["Total Amount Payable", "", `Rs. ${formatIndianAmount(calc.totalAmountPayable)}`]],
    footStyles: {
      fillColor: teal,
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 10.5,
    },
  });

  // 6. Payment Footer & Signatory anchored to fill the bottom of the A4 page cleanly
  const afterItemsY = getLastTableY(doc, 215);
  if (bill.notes.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    doc.text(`Remarks: ${bill.notes.join(" | ")}`, margin, afterItemsY + 7);
  }

  const paymentBoxHeight = bill.paymentMode === "Online" ? 38 : 20;
  const signatoryHeight = 16;
  const footerStartY = Math.max(
    afterItemsY + (bill.notes.length > 0 ? 12 : 8),
    pageHeight - 13 - paymentBoxHeight - signatoryHeight - 6,
  );

  if (bill.paymentMode === "Online") {
    doc.setFillColor(...mist);
    doc.setDrawColor(...lineGray);
    doc.roundedRect(margin, footerStartY, contentWidth, paymentBoxHeight, 2, 2, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...navy);
    doc.text("Payment Details (Online Transfer)", margin + 5, footerStartY + 7);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(35, 45, 60);
    doc.text(`UPI (GPay / PhonePe / Paytm): ${paymentFooter.upi}`, margin + 5, footerStartY + 14);
    doc.text(`Account Holder: ${paymentFooter.accountHolder}`, margin + 5, footerStartY + 20);
    doc.text(`Account Number: ${paymentFooter.accountNumber}`, margin + 5, footerStartY + 26);
    doc.text(`Bank & Branch: ${paymentFooter.bankAndBranch}`, margin + 94, footerStartY + 14);
    doc.text(`IFSC: ${paymentFooter.ifsc}   |   MICR: ${paymentFooter.micrCode}`, margin + 94, footerStartY + 20);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...teal);
    doc.text(`Note: ${paymentFooter.note}`, margin + 5, footerStartY + 33);
  } else {
    doc.setFillColor(...mist);
    doc.setDrawColor(...lineGray);
    doc.roundedRect(margin, footerStartY, contentWidth, paymentBoxHeight, 2, 2, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...navy);
    doc.text("Payment Mode: Cash", margin + 5, footerStartY + 8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    doc.text("Cash payment receipt — thank you for choosing Preeti Nursing Bureau.", margin + 5, footerStartY + 15);
  }

  // Bottom signatory / billing footer bar
  const sigY = footerStartY + paymentBoxHeight + 10;
  doc.setDrawColor(...lineGray);
  doc.line(margin, sigY, margin + contentWidth, sigY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...muted);
  doc.text("Thank you for trusting Preeti Nursing Bureau with your care.", margin, sigY + 6);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(...navy);
  doc.text("Authorized Signatory — Preeti Nursing Bureau", pageWidth - margin, sigY + 6, { align: "right" });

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
