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
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Brand colors matching Preeti Nursing Bureau theme
  const navy: [number, number, number] = [15, 34, 55];
  const teal: [number, number, number] = [15, 118, 110];
  const mist: [number, number, number] = [244, 247, 250];
  const lineGray: [number, number, number] = [214, 222, 230];
  const muted: [number, number, number] = [90, 104, 120];

  // 1. Header & Billing Info
  doc.setFillColor(...navy);
  doc.rect(margin, 12, contentWidth, 24, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(bill.bureauName || "Preeti Nursing Bureau", margin + 5, 22);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text("Home Nursing & Patient Care Services — Monthly Bill", margin + 5, 29);

  // Right-side billing metadata box inside header
  const metaX = pageWidth - margin - 58;
  doc.setFontSize(9);
  doc.setFont("helvetica", "bold");
  doc.text(`Bill No: #${bill.serialNo || "1"}`, metaX, 19);
  doc.text(`Billing Month: ${bill.billingMonth || "-"}`, metaX, 25);
  doc.text(`Payment Mode: ${bill.paymentMode}`, metaX, 31);

  // 2. Client Details & 3. Staff / Daily Rates (side-by-side table)
  autoTable(doc, {
    startY: 40,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 2.5,
      lineColor: lineGray,
      lineWidth: 0.25,
      textColor: [25, 35, 48],
    },
    headStyles: {
      fillColor: mist,
      textColor: navy,
      fontStyle: "bold",
      fontSize: 9,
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
        ].join("\n"),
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
  let y = getLastTableY(doc, 76) + 5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...navy);
  doc.text("Duty & Attendance Log", margin, y);

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 2.2,
      lineColor: lineGray,
      lineWidth: 0.25,
      textColor: [25, 35, 48],
    },
    headStyles: {
      fillColor: navy,
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 38, fontStyle: "bold" },
      1: { cellWidth: 42 },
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
  y = getLastTableY(doc, 125) + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...navy);
  doc.text("Billable Line Items", margin, y);

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 2.4,
      lineColor: lineGray,
      lineWidth: 0.25,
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
      fontSize: 9.5,
    },
  });

  // 6. Settlement Summary
  y = getLastTableY(doc, 185) + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...navy);
  doc.text("Settlement Summary", margin, y);

  const staffShareRows: [string, string, string][] = [
    [
      "Bureau Share",
      `${calc.bureauSharePercent.toFixed(2)}% of Total`,
      `Rs. ${formatIndianAmount(calc.bureauCommissionTotal)}`,
    ],
    [
      "Staff Share (Total)",
      `${calc.staffSharePercent.toFixed(2)}% of Total`,
      `Rs. ${formatIndianAmount(calc.totalStaffShare)}`,
    ],
  ];

  if (calc.staffBreakdown.length > 1) {
    for (const member of calc.staffBreakdown) {
      staffShareRows.push([
        `   - ${member.name}`,
        `${member.percentOfTotal.toFixed(2)}% of Total`,
        `Rs. ${formatIndianAmount(member.amount)}`,
      ]);
    }
  }

  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 2.2,
      lineColor: lineGray,
      lineWidth: 0.25,
      textColor: [25, 35, 48],
    },
    headStyles: {
      fillColor: mist,
      textColor: navy,
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 72 },
      1: { cellWidth: 70 },
      2: { cellWidth: 40, halign: "right", fontStyle: "bold" },
    },
    head: [["Settlement Party", "% of Total", "Amount (INR)"]],
    body: staffShareRows,
    foot: [["Grand Total Payable", "100.00%", `Rs. ${formatIndianAmount(calc.grandTotalPayable)}`]],
    footStyles: {
      fillColor: mist,
      textColor: navy,
      fontStyle: "bold",
    },
  });

  // 7. Payment Footer (Online Bills vs Cash)
  y = getLastTableY(doc, 232) + 6;
  if (bill.paymentMode === "Online") {
    doc.setFillColor(...mist);
    doc.setDrawColor(...lineGray);
    doc.roundedRect(margin, y, contentWidth, 34, 2, 2, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...navy);
    doc.text("Payment Details (Online Transfer)", margin + 4, y + 6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(35, 45, 60);
    doc.text(`UPI (GPay / PhonePe / Paytm): ${paymentFooter.upi}`, margin + 4, y + 12);
    doc.text(`Account Holder: ${paymentFooter.accountHolder}`, margin + 4, y + 17);
    doc.text(`Account Number: ${paymentFooter.accountNumber}`, margin + 4, y + 22);
    doc.text(`Bank & Branch: ${paymentFooter.bankAndBranch}`, margin + 96, y + 12);
    doc.text(`IFSC: ${paymentFooter.ifsc}   |   MICR: ${paymentFooter.micrCode}`, margin + 96, y + 17);

    doc.setFont("helvetica", "bold");
    doc.setTextColor(...teal);
    doc.text(`Note: ${paymentFooter.note}`, margin + 4, y + 29);
  } else {
    doc.setFillColor(...mist);
    doc.setDrawColor(...lineGray);
    doc.roundedRect(margin, y, contentWidth, 14, 2, 2, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...navy);
    doc.text("Payment Mode: Cash", margin + 4, y + 6);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...muted);
    doc.text("Cash payment receipt — thank you for choosing Preeti Nursing Bureau.", margin + 4, y + 11);
  }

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
