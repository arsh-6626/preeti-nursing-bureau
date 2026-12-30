import { describe, expect, it } from "vitest";
import {
  computeBill,
  deriveBillingMonth,
  formatIndianAmount,
  resolvePaymentFooterForBill,
  type PaymentAccountOption,
} from "@/lib/billing/bill-types";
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

describe("35-column structured CSV/TSV billing format", () => {
  const structuredTsv = [
    "CLIENT\t\t\t\tCONTACT & DUTY INFO\t\tDAILY RATES (@)\t\t\t\t\t\tATTENDANCE\t\tCLIENT ACCOUNT\t\t\t\t\tBUREAU ACCOUNT\t\t\t\t\t\tDAY STAFF ACCOUNT\t\t\t\t\tNIGHT STAFF ACCOUNT\t\t\t\t",
    "S.No.\tCustomer Name\tAddress\tPhone Number\tDuty Type\tMode of Payment\t@ Staff Day\t@ Comm. Day\t@ Day Total\t@ Staff Night\t@ Comm. Night\t@ Night Total\tDay Duties\tNight Duties\tDay Gross\tNight Gross\tClient Gross\tClient Advances\tNet Payable (Client)\tDay Commission\tNight Commission\tTotal Commission\tBureau Advances\tPayable to Bureau\tPayable to Staff\tStaff Name (Day)\tDay Gross Pay\tDay Adv (Client)\tDay Adv (Bureau)\tDay Staff Net\tStaff Name (Night)\tNight Gross Pay\tNight Adv (Client)\tNight Adv (Bureau)\tNight Staff Net",
    "1\tX\tXYZ\t123\t12 hr double\tOnline\t₹500\t₹100\t₹600\t₹600\t₹100\t₹700\t30\t22\t₹18,000\t₹15,400\t₹33,400\t₹1,500\t₹31,900\t₹3,000\t₹2,200\t₹5,200\t₹5,000\t₹10,200\t₹21,700\tMNO\t₹15,000\t₹1,000\t₹5,000\t₹9,000\tPQR\t₹13,200\t₹500\t₹0\t₹12,700",
    "2\tA\tABC\t456\t12 hr single\tCash\t₹600\t₹100\t₹700\t₹0\t₹0\t₹0\t25\t0\t₹17,500\t₹0\t₹17,500\t₹1,000\t₹16,500\t₹2,500\t₹0\t₹2,500\t₹500\t₹3,000\t₹13,500\tRST\t₹15,000\t₹1,000\t₹500\t₹13,500\t\t₹0\t₹0\t₹0\t₹0",
    "3\tB\tDEF\t789\t24 hr\tOnline\t₹900\t₹100\t₹1,000\t₹0\t₹0\t₹0\t30\t0\t₹30,000\t₹0\t₹30,000\t₹0\t₹30,000\t₹3,000\t₹0\t₹3,000\t₹2,000\t₹5,000\t₹25,000\tUVW\t₹27,000\t₹0\t₹2,000\t₹25,000\t\t₹0\t₹0\t₹0\t₹0",
  ].join("\n");

  it("skips group header banner, parses 12hr x2 / 12hr x1 / 24hr duty types, and computes exact summary fields", () => {
    const result = parseCustomerBillsCsv(structuredTsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });

    expect(result.bills).toHaveLength(3);

    // Row 1: 12 hr double -> 12hr_day_night
    const doubleBill = result.bills[0];
    expect(doubleBill.dutyType).toBe("12hr_day_night");
    expect(doubleBill.clientName).toBe("X");
    expect(doubleBill.dayAccount?.staffName).toBe("MNO");
    expect(doubleBill.nightAccount?.staffName).toBe("PQR");

    const calc = computeBill(doubleBill);
    expect(calc.totalDueAmount).toBe(33400);
    expect(calc.advancesPaidByClient).toBe(1500);
    expect(calc.balance).toBe(31900);
    expect(calc.payableToDayStaff).toBe(9000);
    expect(calc.payableToNightStaff).toBe(12700);
    expect(calc.bureauCommission).toBe(5200);
    expect(calc.bureauAdvances).toBe(5000);
    expect(calc.totalPayableToBureau).toBe(10200);
    expect(calc.totalAmountPayable).toBe(31900);

    // Row 2: 12 hr single -> 12hr
    const singleBill = result.bills[1];
    expect(singleBill.dutyType).toBe("12hr");
    const singleCalc = computeBill(singleBill);
    expect(singleCalc.totalDueAmount).toBe(17500);
    expect(singleCalc.advancesPaidByClient).toBe(1000);
    expect(singleCalc.balance).toBe(16500);
    expect(singleCalc.payableToDayStaff).toBe(13500);
    expect(singleCalc.payableToNightStaff).toBe(0);
    expect(singleCalc.bureauCommission).toBe(2500);
    expect(singleCalc.bureauAdvances).toBe(500);
    expect(singleCalc.totalPayableToBureau).toBe(3000);
    expect(singleCalc.totalAmountPayable).toBe(16500);

    // Row 3: 24 hr -> 24hr (day staff works 24 hrs, no night staff)
    const fullBill = result.bills[2];
    expect(fullBill.dutyType).toBe("24hr");
    expect(fullBill.dayAccount).toBeDefined();
    expect(fullBill.nightAccount).toBeUndefined();
    const fullCalc = computeBill(fullBill);
    expect(fullCalc.totalDueAmount).toBe(30000);
    expect(fullCalc.balance).toBe(30000);
    expect(fullCalc.payableToDayStaff).toBe(25000);
    expect(fullCalc.payableToNightStaff).toBe(0);
    expect(fullCalc.bureauCommission).toBe(3000);
    expect(fullCalc.bureauAdvances).toBe(2000);
    expect(fullCalc.totalPayableToBureau).toBe(5000);
    expect(fullCalc.totalAmountPayable).toBe(30000);
  });

  it("handles 12 hr single with only night staff filled", () => {
    const nightOnlyTsv = [
      "S.No.\tCustomer Name\tAddress\tPhone Number\tDuty Type\tMode of Payment\t@ Staff Day\t@ Comm. Day\t@ Day Total\t@ Staff Night\t@ Comm. Night\t@ Night Total\tDay Duties\tNight Duties\tDay Gross\tNight Gross\tClient Gross\tClient Advances\tNet Payable (Client)\tDay Commission\tNight Commission\tTotal Commission\tBureau Advances\tPayable to Bureau\tPayable to Staff\tStaff Name (Day)\tDay Gross Pay\tDay Adv (Client)\tDay Adv (Bureau)\tDay Staff Net\tStaff Name (Night)\tNight Gross Pay\tNight Adv (Client)\tNight Adv (Bureau)\tNight Staff Net",
      "4\tN\tLMN\t999\t12 hr single\tOnline\t₹0\t₹0\t₹0\t₹600\t₹100\t₹700\t0\t20\t₹0\t₹14,000\t₹14,000\t₹1,000\t₹13,000\t₹0\t₹2,000\t₹2,000\t₹500\t₹2,500\t₹10,500\t\t₹0\t₹0\t₹0\t₹0\tKLM\t₹12,000\t₹1,000\t₹500\t₹10,500",
    ].join("\n");

    const result = parseCustomerBillsCsv(nightOnlyTsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });

    expect(result.bills).toHaveLength(1);
    const bill = result.bills[0];
    expect(bill.dutyType).toBe("12hr");
    expect(bill.dayAccount).toBeUndefined();
    expect(bill.nightAccount?.staffName).toBe("KLM");
    const calc = computeBill(bill);
    expect(calc.totalDueAmount).toBe(14000);
    expect(calc.advancesPaidByClient).toBe(1000);
    expect(calc.balance).toBe(13000);
    expect(calc.payableToDayStaff).toBe(0);
    expect(calc.payableToNightStaff).toBe(10500);
    expect(calc.bureauCommission).toBe(2000);
    expect(calc.bureauAdvances).toBe(500);
    expect(calc.totalPayableToBureau).toBe(2500);
  });

  it("picks night staff for 12 hr single even when day columns contain placeholder or rate with 0 duties", () => {
    const nightOnlyWithDayPlaceholder = [
      "S.No.\tCustomer Name\tAddress\tPhone Number\tDuty Type\tMode of Payment\t@ Staff Day\t@ Comm. Day\t@ Day Total\t@ Staff Night\t@ Comm. Night\t@ Night Total\tDay Duties\tNight Duties\tDay Gross\tNight Gross\tClient Gross\tClient Advances\tNet Payable (Client)\tDay Commission\tNight Commission\tTotal Commission\tBureau Advances\tPayable to Bureau\tPayable to Staff\tStaff Name (Day)\tDay Gross Pay\tDay Adv (Client)\tDay Adv (Bureau)\tDay Staff Net\tStaff Name (Night)\tNight Gross Pay\tNight Adv (Client)\tNight Adv (Bureau)\tNight Staff Net",
      "5\tN2\tLMN\t999\t12 hr single\tOnline\t₹500\t₹100\t₹600\t₹600\t₹100\t₹700\t0\t20\t₹0\t₹14,000\t₹14,000\t₹1,000\t₹13,000\t₹0\t₹2,000\t₹2,000\t₹500\t₹2,500\t₹10,500\t-\t₹0\t₹0\t₹0\t₹0\tKLM\t₹12,000\t₹1,000\t₹500\t₹10,500",
    ].join("\n");

    const result = parseCustomerBillsCsv(nightOnlyWithDayPlaceholder, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });

    const bill = result.bills[0];
    expect(bill.dutyType).toBe("12hr");
    expect(bill.dayAccount).toBeUndefined();
    expect(bill.nightAccount?.staffName).toBe("KLM");
    const calc = computeBill(bill);
    expect(calc.totalDueAmount).toBe(14000);
    expect(calc.balance).toBe(13000);
    expect(calc.payableToNightStaff).toBe(10500);
    expect(calc.totalPayableToBureau).toBe(2500);
    expect(calc.totalAmountPayable).toBe(13000);
  });

  it("handles real Manu Verma row with stale Day Duties=31, blank @ Night Total, and ₹0 gross cells", () => {
    const manuCsv = [
      ",S.No.,Customer Name,Address,Phone Number,Duty Type,Mode of Payment,@ Staff Day,@ Comm. Day,@ Day Total,@ Staff Night,@ Comm. Night,@ Night Total,Day Duties,Night Duties,Day Gross,Night Gross,Client Gross,Client Advances,Net Payable (Client),Day Commission,Night Commission,Total Commission,Bureau Advances,Payable to Bureau,Payable to Staff,Staff Name (Day),Day Gross Pay,Day Adv (Client),Day Adv (Bureau),Day Staff Net,Staff Name (Night),Night Gross Pay,Night Adv (Client),Night Adv (Bureau),Night Staff Net,Account Name",
      ',25,Manu Verma,LU 51 Pitampura Delhi ,9871311786,12 hr single,Online,,,,₹600,₹100,,31,31,₹0,₹0,₹0,₹0,₹0,₹0,"₹3,100",,₹0,₹0,"₹18,600",,₹0,,,₹0,mamta Gupta,"₹18,600",,,"₹18,600",Santosh Bhanot',
    ].join("\n");

    const result = parseCustomerBillsCsv(manuCsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-31",
      defaultBureauCommissionPerDay: 100,
    });

    expect(result.bills).toHaveLength(1);
    const bill = result.bills[0];
    expect(bill.dutyType).toBe("12hr");
    expect(bill.dayAccount).toBeUndefined();
    expect(bill.nightAccount?.staffName).toBe("mamta Gupta");
    expect(bill.nightAccount?.totalDailyRate).toBe(700);
    expect(bill.nightAccount?.grossAmount).toBe(21700);
    expect(bill.accountName).toBe("Santosh Bhanot");

    const calc = computeBill(bill);
    expect(calc.totalDueAmount).toBe(21700);
    expect(calc.advancesPaidByClient).toBe(0);
    expect(calc.balance).toBe(21700);
    expect(calc.payableToDayStaff).toBe(0);
    expect(calc.payableToNightStaff).toBe(18600);
    expect(calc.bureauCommission).toBe(3100);
    expect(calc.bureauAdvances).toBe(0);
    expect(calc.totalPayableToBureau).toBe(3100);
    expect(calc.totalAmountPayable).toBe(21700);
  });

  it("generates distinct PDFs for 12hr x1, 12hr x2, and 24hr bills", () => {
    const result = parseCustomerBillsCsv(structuredTsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });
    for (const bill of result.bills) {
      const pdfBytes = buildCustomerBillPdf(bill).output("arraybuffer");
      expect(pdfBytes.byteLength).toBeGreaterThan(1000);
    }
  });

  it("parses exported CSV with title row, blank padding rows, leading empty column, and TOTAL row", () => {
    const exportedCsv = [
      ",PAYMENT COLLECTION LEDGER — ONLINE DEC26,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ",CLIENT,,,CONTACT & DUTY INFO,,,DAILY RATES (@),,,,,,ATTENDANCE,,CLIENT ACCOUNT,,,,,BUREAU ACCOUNT,,,,,,DAY STAFF ACCOUNT,,,,,NIGHT STAFF ACCOUNT,,,,",
      ",S.No.,Customer Name,Address,Phone Number,Duty Type,Mode of Payment,@ Staff Day,@ Comm. Day,@ Day Total,@ Staff Night,@ Comm. Night,@ Night Total,Day Duties,Night Duties,Day Gross,Night Gross,Client Gross,Client Advances,Net Payable (Client),Day Commission,Night Commission,Total Commission,Bureau Advances,Payable to Bureau,Payable to Staff,Staff Name (Day),Day Gross Pay,Day Adv (Client),Day Adv (Bureau),Day Staff Net,Staff Name (Night),Night Gross Pay,Night Adv (Client),Night Adv (Bureau),Night Staff Net",
      ',1,X,XYZ,123,12 hr double,Online,₹500,₹100,₹600,₹600,₹100,₹700,30,22,"₹18,000","₹15,400","₹33,400","₹1,500","₹31,900","₹3,000","₹2,200","₹5,200","₹5,000","₹10,200","₹21,700",MNO,"₹15,000","₹1,000","₹5,000","₹9,000",PQR,"₹13,200",₹500,₹0,"₹12,700"',
      ",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,",
      ',TOTAL,,,,,,,,,,,,,,"₹18,000","₹15,400","₹33,400","₹1,500","₹31,900","₹3,000","₹2,200","₹5,200","₹5,000","₹10,200","₹21,700",,"₹15,000","₹1,000","₹5,000","₹9,000",,"₹13,200",₹500,₹0,"₹12,700"',
    ].join("\n");

    const result = parseCustomerBillsCsv(exportedCsv, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });

    expect(result.delimiter).toBe("comma");
    expect(result.bills).toHaveLength(1);
    const bill = result.bills[0];
    expect(bill.serialNo).toBe("1");
    expect(bill.clientName).toBe("X");
    expect(bill.clientAddress).toBe("XYZ");
    expect(bill.clientContact).toBe("123");
    expect(bill.dutyType).toBe("12hr_day_night");
    expect(bill.paymentMode).toBe("Online");

    const calc = computeBill(bill);
    expect(calc.totalDueAmount).toBe(33400);
    expect(calc.advancesPaidByClient).toBe(1500);
    expect(calc.balance).toBe(31900);
    expect(calc.payableToDayStaff).toBe(9000);
    expect(calc.payableToNightStaff).toBe(12700);
    expect(calc.bureauCommission).toBe(5200);
    expect(calc.bureauAdvances).toBe(5000);
    expect(calc.totalPayableToBureau).toBe(10200);
  });

  it("parses Account Name column and resolves distinct payment details per bill", () => {
    const csvWithAccounts = [
      "S.No.,Customer Name,Address,Phone Number,Duty Type,Mode of Payment,Account Name,@ Staff Day,@ Comm. Day,@ Day Total,@ Staff Night,@ Comm. Night,@ Night Total,Day Duties,Night Duties,Day Gross,Night Gross,Client Gross,Client Advances,Net Payable (Client),Day Commission,Night Commission,Total Commission,Bureau Advances,Payable to Bureau,Payable to Staff,Staff Name (Day),Day Gross Pay,Day Adv (Client),Day Adv (Bureau),Day Staff Net,Staff Name (Night),Night Gross Pay,Night Adv (Client),Night Adv (Bureau),Night Staff Net",
      "1,X,XYZ,123,12 hr single,Online,PNB Main,500,100,600,0,0,0,30,0,18000,0,18000,0,18000,3000,0,3000,0,3000,15000,MNO,15000,0,0,15000,,0,0,0,0",
      "2,Y,ABC,456,24 hr,Cash,HDFC Secondary,800,100,900,0,0,0,30,0,27000,0,27000,0,27000,3000,0,3000,0,3000,24000,PQR,24000,0,0,24000,,0,0,0,0",
    ].join("\n");

    const accounts: PaymentAccountOption[] = [
      {
        id: "acc-1",
        accountName: "PNB Main",
        upiId: "pnb@upi",
        accountHolder: "Santosh Bhanot",
        accountNumber: "111111",
        bankAndBranch: "PNB, Delhi",
        ifsc: "PUNB0001",
        micrCode: "110024001",
        qrImageData: "",
      },
      {
        id: "acc-2",
        accountName: "HDFC Secondary",
        upiId: "hdfc@upi",
        accountHolder: "Preeti Bureau",
        accountNumber: "222222",
        bankAndBranch: "HDFC, Rohini",
        ifsc: "HDFC0002",
        micrCode: "110240002",
        qrImageData: "",
      },
    ];

    const result = parseCustomerBillsCsv(csvWithAccounts, {
      bureauName: "Preeti Nursing Bureau",
      primaryStartDate: "2026-12-01",
      primaryEndDate: "2026-12-30",
      defaultBureauCommissionPerDay: 100,
    });

    expect(result.bills).toHaveLength(2);
    expect(result.bills[0].accountName).toBe("PNB Main");
    expect(result.bills[1].accountName).toBe("HDFC Secondary");

    const footer1 = resolvePaymentFooterForBill(result.bills[0], accounts);
    const footer2 = resolvePaymentFooterForBill(result.bills[1], accounts);
    expect(footer1.accountNumber).toBe("111111");
    expect(footer1.upi).toBe("pnb@upi");
    expect(footer2.accountNumber).toBe("222222");
    expect(footer2.upi).toBe("hdfc@upi");
  });
});
