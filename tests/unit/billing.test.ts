import { describe, expect, it } from "vitest";
import { computeBill, deriveBillingMonth, formatIndianAmount } from "@/lib/billing/bill-types";
import { parseCustomerBillsCsv, parseIndianNumber, parseRateExpression } from "@/lib/billing/csv-parser";
import { buildCustomerBillPdf } from "@/lib/billing/generate-bill-pdf";

describe("billing helpers", () => {
  it("derives mmm yyyy billing month from ISO date", () => {
    expect(deriveBillingMonth("2026-12-01")).toBe("Dec 2026");
    expect(deriveBillingMonth("2026-01-15")).toBe("Jan 2026");
    expect(deriveBillingMonth("invalid")).toBe("");
  });

  it("parses Indian-formatted numbers and currency strings", () => {
    expect(parseIndianNumber("30,000")).toBe(30000);
    expect(parseIndianNumber("8,35,000.00")).toBe(835000);
    expect(parseIndianNumber("₹2,800.00")).toBe(2800);
    expect(parseIndianNumber("")).toBeNull();
  });

  it("parses rate expressions like 700*2, 700 x 2, and 700/600", () => {
    expect(parseRateExpression("1,000")).toEqual({ totalDailyFee: 1000, rateHints: [1000] });
    expect(parseRateExpression("700*2")).toEqual({ totalDailyFee: 1400, rateHints: [700, 700] });
    expect(parseRateExpression("700 x 2")).toEqual({ totalDailyFee: 1400, rateHints: [700, 700] });
    expect(parseRateExpression("700/600")).toEqual({ totalDailyFee: 1300, rateHints: [700, 600] });
  });

  it("formats numbers using Indian digit grouping", () => {
    expect(formatIndianAmount(30000)).toBe("30,000.00");
    expect(formatIndianAmount(835000, 0)).toBe("8,35,000");
  });
});

describe("parseCustomerBillsCsv", () => {
  const sampleTsv = [
    "S.No.\tCustomer Name\tPhone Number\tAddress\t@\tTotal Amount\tStaff\tCommision\tMode of Payment\tStaff Name",
    "1\tRakshit Jain \t9899224806\t111, Jainveer Colony, Delhi - 110007\t1,000\t30,000\t27,000\t3,000\tOnline\tRajan",
    "4\tNeeraj Aggarwal\t9811160035\tK 5/32 model town Part 2\t700/600\t33,000\t33000\t0\tOnline\tSunita/Geeta",
    "9\tRama Arora\t9811090338\t5/2B 2nd floor Roop Nagar\t700*2\t42,000\t36000\t6,000\tOnline\tBeena/Sunita",
    "\tTotal\t\t\t\t8,35,000.00\t7,02,000.00\t1,15,500.00\t\t",
    "\t\t\t\t\t\t\t\t\t",
    "\tVandana\t9811805930\tAM 139, Shalimar Bagh\t700 x 2\t₹600.00\t\t\tCash\t",
  ].join("\n");

  it("parses customer rows, skips Total and blank rows, and computes bill totals accurately", () => {
    const result = parseCustomerBillsCsv(sampleTsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });

    expect(result.delimiter).toBe("tab");
    expect(result.bills).toHaveLength(4);
    expect(result.skippedRows).toBe(2);

    const rakshit = result.bills[0];
    const rakshitCalc = computeBill(rakshit);
    expect(rakshit.clientName).toBe("Rakshit Jain");
    expect(rakshit.billingMonth).toBe("Dec 2026");
    expect(rakshitCalc.netWorkingDays).toBe(30);
    expect(rakshitCalc.staffDailyRate).toBe(900);
    expect(rakshitCalc.primaryStaffFees).toBe(27000);
    expect(rakshitCalc.bureauCommissionTotal).toBe(3000);
    expect(rakshitCalc.grandTotalPayable).toBe(30000);

    const neeraj = result.bills[1];
    const neerajCalc = computeBill(neeraj);
    expect(neerajCalc.staffBreakdown).toHaveLength(2);
    expect(neerajCalc.staffBreakdown[0].name).toBe("Sunita");
    expect(neerajCalc.staffBreakdown[1].name).toBe("Geeta");

    const rama = result.bills[2];
    const ramaCalc = computeBill(rama);
    expect(ramaCalc.grandTotalPayable).toBe(42000);
    expect(ramaCalc.bureauCommissionTotal).toBe(6000);
    expect(ramaCalc.totalStaffShare).toBe(36000);

    const vandana = result.bills[3];
    const vandanaCalc = computeBill(vandana);
    expect(vandana.paymentMode).toBe("Cash");
    expect(vandanaCalc.grandTotalPayable).toBe(600);
  });

  it("generates a valid PDF document for each customer bill", () => {
    const result = parseCustomerBillsCsv(sampleTsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });
    const doc = buildCustomerBillPdf(result.bills[0]);
    const pdfBytes = doc.output("arraybuffer");
    expect(pdfBytes.byteLength).toBeGreaterThan(1000);
  });
});
