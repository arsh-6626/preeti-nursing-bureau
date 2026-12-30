"use client";

import { useMemo, useState } from "react";
import { DownloadSimpleIcon, FileCsvIcon, PencilSimpleIcon, QrCodeIcon, TrashIcon, UploadSimpleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import {
  computeBill,
  DEFAULT_PAYMENT_FOOTER,
  deriveBillingMonth,
  formatIndianAmount,
  matchPaymentAccount,
  resolvePaymentFooterForBill,
  type BillDutyType,
  type BillRecord,
  type PaymentMode,
} from "@/lib/billing/bill-types";
import { parseCustomerBillsCsv } from "@/lib/billing/csv-parser";
import { downloadCustomerBillPdf } from "@/lib/billing/generate-bill-pdf";
import { Button } from "@/components/ui/button";
import { EmptyState, Notice, Panel } from "@/components/ui/panel";
import { TableWrap, Td, Th } from "@/components/ui/table";

const SAMPLE_TSV = `S.No.\tCustomer Name\tAddress\tPhone Number\tDuty Type\tMode of Payment\t@ Staff Day\t@ Comm. Day\t@ Day Total\t@ Staff Night\t@ Comm. Night\t@ Night Total\tDay Duties\tNight Duties\tDay Gross\tNight Gross\tClient Gross\tClient Advances\tNet Payable (Client)\tDay Commission\tNight Commission\tTotal Commission\tBureau Advances\tPayable to Bureau\tPayable to Staff\tStaff Name (Day)\tDay Gross Pay\tDay Adv (Client)\tDay Adv (Bureau)\tDay Staff Net\tStaff Name (Night)\tNight Gross Pay\tNight Adv (Client)\tNight Adv (Bureau)\tNight Staff Net
1\tX\tXYZ\t123\t12 hr double\tOnline\t₹500\t₹100\t₹600\t₹600\t₹100\t₹700\t30\t22\t₹18,000\t₹15,400\t₹33,400\t₹1,500\t₹31,900\t₹3,000\t₹2,200\t₹5,200\t₹5,000\t₹10,200\t₹21,700\tMNO\t₹15,000\t₹1,000\t₹5,000\t₹9,000\tPQR\t₹13,200\t₹500\t₹0\t₹12,700
2\tRakshit Jain\t111, Jainveer Colony, Delhi\t9899224806\t12 hr single\tOnline\t₹600\t₹100\t₹700\t₹0\t₹0\t₹0\t30\t0\t₹21,000\t₹0\t₹21,000\t₹2,000\t₹19,000\t₹3,000\t₹0\t₹3,000\t₹1,000\t₹4,000\t₹15,000\tRajan\t₹18,000\t₹2,000\t₹1,000\t₹15,000\t\t₹0\t₹0\t₹0\t₹0
3\tGarima\tB42 Sunder Apartment Rohini\t8800209977\t24 hr\tCash\t₹900\t₹150\t₹1,050\t₹0\t₹0\t₹0\t30\t0\t₹31,500\t₹0\t₹31,500\t₹0\t₹31,500\t₹4,500\t₹0\t₹4,500\t₹2,000\t₹6,500\t₹25,000\tSonia\t₹27,000\t₹0\t₹2,000\t₹25,000\t\t₹0\t₹0\t₹0\t₹0`;

const INPUT_CLASS =
  "h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-paper px-3 text-sm text-navy-950 focus:border-teal-600 focus:outline-none";

const CELL_INPUT_CLASS =
  "w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-sm text-navy-950 hover:border-line-strong focus:border-teal-600 focus:bg-paper focus:outline-none";

function addDaysIso(isoDate: string, daysToAdd: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + daysToAdd * 86_400_000).toISOString().slice(0, 10);
}

export interface SavedPaymentQrAccount {
  id: string;
  accountName: string;
  upiId: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  bankAndBranch: string | null;
  ifsc: string | null;
  micrCode: string | null;
  qrImageData: string;
  isDefault: boolean;
}

export function BillGenerator({
  defaultBureauName = "Preeti Nursing Bureau",
  savedQrAccounts = [],
}: {
  defaultBureauName?: string;
  savedQrAccounts?: SavedPaymentQrAccount[];
}) {
  const defaultSavedQr = savedQrAccounts.find((q) => q.isDefault) ?? savedQrAccounts[0] ?? null;
  const [rawInput, setRawInput] = useState("");
  const [bureauName, setBureauName] = useState(defaultBureauName);
  const [defaultStartDate, setDefaultStartDate] = useState("2026-12-01");
  const [defaultEndDate, setDefaultEndDate] = useState("2026-12-30");
  const [defaultCommissionPerDay, setDefaultCommissionPerDay] = useState(100);
  const [selectedQrId, setSelectedQrId] = useState<string>(defaultSavedQr ? defaultSavedQr.id : "none");
  const [customQrDataUrl, setCustomQrDataUrl] = useState<string | undefined>(undefined);
  const [qrFileName, setQrFileName] = useState<string | null>(null);
  const [bills, setBills] = useState<BillRecord[]>([]);
  const [parseMeta, setParseMeta] = useState<{ delimiter: "tab" | "comma"; skippedRows: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const defaultBillingMonth = deriveBillingMonth(defaultStartDate);

  function runParse(text: string) {
    setError(null);
    if (!text.trim()) {
      setBills([]);
      setParseMeta(null);
      setError("Paste CSV/TSV data or upload a file first.");
      return;
    }
    const result = parseCustomerBillsCsv(text, {
      bureauName: bureauName.trim() || "Preeti Nursing Bureau",
      primaryStartDate: defaultStartDate,
      primaryEndDate: defaultEndDate,
      defaultBureauCommissionPerDay: Number.isFinite(defaultCommissionPerDay) ? defaultCommissionPerDay : 100,
    });
    if (result.bills.length === 0) {
      setBills([]);
      setParseMeta(null);
      setError("No valid customer rows were found in the CSV/TSV input.");
      return;
    }
    setBills(result.bills);
    setParseMeta({ delimiter: result.delimiter, skippedRows: result.skippedRows });
    setEditingId(null);
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setRawInput(content);
      runParse(content);
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function updateBill(id: string, patch: Partial<BillRecord>) {
    setBills((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        const next = { ...b, ...patch };
        if (patch.primaryStartDate !== undefined) {
          next.billingMonth = deriveBillingMonth(patch.primaryStartDate);
        }
        return next;
      }),
    );
  }

  const selectedSavedQr = useMemo(
    () => savedQrAccounts.find((q) => q.id === selectedQrId) ?? null,
    [savedQrAccounts, selectedQrId],
  );

  const activeQrDataUrl = selectedQrId === "custom" ? customQrDataUrl : selectedSavedQr?.qrImageData;

  const paymentFooter = useMemo(() => {
    if (selectedSavedQr) {
      return {
        ...DEFAULT_PAYMENT_FOOTER,
        upi: selectedSavedQr.upiId || DEFAULT_PAYMENT_FOOTER.upi,
        accountHolder: selectedSavedQr.accountHolder || DEFAULT_PAYMENT_FOOTER.accountHolder,
        accountNumber: selectedSavedQr.accountNumber || DEFAULT_PAYMENT_FOOTER.accountNumber,
        bankAndBranch: selectedSavedQr.bankAndBranch || DEFAULT_PAYMENT_FOOTER.bankAndBranch,
        ifsc: selectedSavedQr.ifsc || DEFAULT_PAYMENT_FOOTER.ifsc,
        micrCode: selectedSavedQr.micrCode || DEFAULT_PAYMENT_FOOTER.micrCode,
        qrCodeDataUrl: selectedSavedQr.qrImageData,
      };
    }
    return {
      ...DEFAULT_PAYMENT_FOOTER,
      qrCodeDataUrl: activeQrDataUrl,
    };
  }, [selectedSavedQr, activeQrDataUrl]);

  function handleQrUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCustomQrDataUrl(reader.result);
        setQrFileName(file.name);
        setSelectedQrId("custom");
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  }

  function handleDownloadAll() {
    bills.forEach((bill, index) => {
      const billFooter = resolvePaymentFooterForBill(bill, savedQrAccounts, paymentFooter);
      setTimeout(() => {
        downloadCustomerBillPdf(bill, billFooter);
      }, index * 150);
    });
  }

  const summary = useMemo(() => {
    let totalDue = 0;
    let clientAdvances = 0;
    let balance = 0;
    let payableDayStaff = 0;
    let payableNightStaff = 0;
    let bureauCommission = 0;
    let bureauAdvances = 0;
    let totalPayableBureau = 0;
    let onlineCount = 0;
    let cashCount = 0;
    for (const bill of bills) {
      const calc = computeBill(bill);
      totalDue += calc.totalDueAmount;
      clientAdvances += calc.advancesPaidByClient;
      balance += calc.balance;
      payableDayStaff += calc.payableToDayStaff;
      payableNightStaff += calc.payableToNightStaff;
      bureauCommission += calc.bureauCommission;
      bureauAdvances += calc.bureauAdvances;
      totalPayableBureau += calc.totalPayableToBureau;
      if (bill.paymentMode === "Online") onlineCount++;
      else cashCount++;
    }
    return {
      totalDue,
      clientAdvances,
      balance,
      payableDayStaff,
      payableNightStaff,
      bureauCommission,
      bureauAdvances,
      totalPayableBureau,
      onlineCount,
      cashCount,
    };
  }, [bills]);

  const editingBill = bills.find((b) => b.id === editingId) ?? null;
  const editingCalc = editingBill ? computeBill(editingBill) : null;

  return (
    <div className="grid gap-6">
      <Panel
        title="1. Import Customer CSV / TSV"
        description="Upload a .csv/.tsv file or paste rows directly from Excel or Google Sheets. Summary/Total rows are automatically skipped."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-paper px-3 text-sm font-semibold text-navy-900 hover:border-teal-600 hover:text-teal-700">
              <UploadSimpleIcon size={16} aria-hidden />
              Upload CSV / TSV
              <input type="file" accept=".csv,.tsv,.txt" onChange={handleFileUpload} className="sr-only" />
            </label>
            <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-line-strong bg-paper px-3 text-sm font-semibold text-navy-900 hover:border-teal-600 hover:text-teal-700">
              <QrCodeIcon size={16} aria-hidden />
              {customQrDataUrl ? "Change Custom QR" : "Attach Custom QR"}
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleQrUpload} className="sr-only" />
            </label>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setRawInput(SAMPLE_TSV);
                runParse(SAMPLE_TSV);
              }}
            >
              <FileCsvIcon size={16} aria-hidden />
              Load Sample
            </Button>
            {rawInput && (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() => {
                  setRawInput("");
                  setBills([]);
                  setParseMeta(null);
                  setEditingId(null);
                  setError(null);
                }}
              >
                <TrashIcon size={16} aria-hidden />
                Clear
              </Button>
            )}
          </div>
        }
      >
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
            Bureau Name
            <input
              type="text"
              value={bureauName}
              onChange={(e) => {
                const nextName = e.target.value;
                setBureauName(nextName);
                setBills((prev) => prev.map((b) => ({ ...b, bureauName: nextName.trim() || "Preeti Nursing Bureau" })));
              }}
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
            Default Duty Start Date
            <input type="date" value={defaultStartDate} onChange={(e) => setDefaultStartDate(e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
            Default Duty End Date {defaultBillingMonth ? `(${defaultBillingMonth})` : ""}
            <input type="date" value={defaultEndDate} onChange={(e) => setDefaultEndDate(e.target.value)} className={INPUT_CLASS} />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
            Default Commission / Day (₹)
            <input
              type="number"
              min={0}
              step={10}
              value={defaultCommissionPerDay}
              onChange={(e) => setDefaultCommissionPerDay(Number(e.target.value) || 0)}
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
            Payment QR Account
            <select
              value={selectedQrId}
              onChange={(e) => setSelectedQrId(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="none">None (No QR)</option>
              {savedQrAccounts.map((qr) => (
                <option key={qr.id} value={qr.id}>
                  {qr.accountName}{qr.isDefault ? " (Default)" : ""}
                </option>
              ))}
              {customQrDataUrl && <option value="custom">Custom QR ({qrFileName || "uploaded"})</option>}
            </select>
          </label>
        </div>

        {activeQrDataUrl && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-line bg-mist px-3 py-2">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={activeQrDataUrl} alt="Payment QR preview" className="size-11 rounded border border-line bg-white object-contain p-0.5" />
              <div className="text-xs">
                <p className="font-semibold text-navy-900">
                  {selectedSavedQr
                    ? `Payment QR: ${selectedSavedQr.accountName}`
                    : `Custom Payment QR (${qrFileName || "image"})`}
                </p>
                <p className="text-muted">Included on all Online customer PDF bills.</p>
              </div>
            </div>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              onClick={() => {
                if (selectedQrId === "custom") {
                  setCustomQrDataUrl(undefined);
                  setQrFileName(null);
                }
                setSelectedQrId("none");
              }}
            >
              Remove QR
            </Button>
          </div>
        )}

        <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
          Paste CSV or Tab-Separated Table Data
          <textarea
            rows={7}
            value={rawInput}
            onChange={(e) => setRawInput(e.target.value)}
            placeholder="S.No.&#9;Customer Name&#9;Address&#9;Phone Number&#9;Duty Type&#9;Mode of Payment&#9;@ Staff Day&#9;@ Comm. Day&#9;@ Day Total&#9;..."
            className="w-full rounded-[var(--radius-control)] border border-line-strong bg-paper p-3 font-mono text-xs text-navy-950 focus:border-teal-600 focus:outline-none"
          />
        </label>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-muted">
            Supports horizontal and transposed sheets (Section / Field / Client 1…N), 35-column ledgers, and legacy CSV/TSV formats.
            Generates tailored bills for <strong>12 hrs × 1</strong>, <strong>12 hrs × 2</strong>, and <strong>24 hrs</strong>.
          </div>
          <Button type="button" variant="primary" size="sm" onClick={() => runParse(rawInput)}>
            Generate Customer Bills
          </Button>
        </div>

        {error && (
          <div className="mt-4">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        {parseMeta && bills.length > 0 && (
          <div className="mt-4">
            <Notice tone="success">
              Parsed <strong>{bills.length}</strong> customer bill{bills.length === 1 ? "" : "s"} ({parseMeta.delimiter}-delimited
              {parseMeta.skippedRows > 0 ? `, ${parseMeta.skippedRows} empty/total rows skipped` : ""}). Click{" "}
              <strong>Download PDF</strong> next to any customer name.
            </Notice>
          </div>
        )}
      </Panel>

      {editingBill && editingCalc && (
        <Panel
          id="bill-editor"
          title={`Edit Bill — ${editingBill.clientName}`}
          description="Adjust duty dates, days off, replacement staff, daily rates, or advances. Changes update the PDF immediately."
          actions={
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => downloadCustomerBillPdf(editingBill, resolvePaymentFooterForBill(editingBill, savedQrAccounts, paymentFooter))}
              >
                <DownloadSimpleIcon size={16} aria-hidden />
                Download PDF
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => setEditingId(null)}>
                Done
              </Button>
            </div>
          }
        >
          <div className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Payment Mode
                <select
                  value={editingBill.paymentMode}
                  onChange={(e) => updateBill(editingBill.id, { paymentMode: e.target.value as PaymentMode })}
                  className={INPUT_CLASS}
                >
                  <option value="Online">Online</option>
                  <option value="Cash">Cash</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Account Name
                <select
                  value={matchPaymentAccount(editingBill.accountName, savedQrAccounts)?.accountName ?? ""}
                  onChange={(e) => updateBill(editingBill.id, { accountName: e.target.value || undefined })}
                  className={INPUT_CLASS}
                >
                  <option value="">{editingBill.accountName ? `${editingBill.accountName} (unmatched)` : "Default selected account"}</option>
                  {savedQrAccounts.map((acc) => (
                    <option key={acc.id} value={acc.accountName}>
                      {acc.accountName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Client Name
                <input
                  type="text"
                  value={editingBill.clientName}
                  onChange={(e) => updateBill(editingBill.id, { clientName: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Client Contact
                <input
                  type="text"
                  value={editingBill.clientContact}
                  onChange={(e) => updateBill(editingBill.id, { clientContact: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Client Address
                <input
                  type="text"
                  value={editingBill.clientAddress}
                  onChange={(e) => updateBill(editingBill.id, { clientAddress: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Primary Staff Name(s)
                <input
                  type="text"
                  value={editingBill.primaryStaffName}
                  onChange={(e) => updateBill(editingBill.id, { primaryStaffName: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Staff Contact
                <input
                  type="text"
                  value={editingBill.primaryStaffContact}
                  onChange={(e) => updateBill(editingBill.id, { primaryStaffContact: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Total Daily Fee (₹)
                <input
                  type="number"
                  min={0}
                  value={editingBill.totalDailyFee}
                  onChange={(e) => updateBill(editingBill.id, { totalDailyFee: Number(e.target.value) || 0 })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Bureau Commission / Day (₹)
                <input
                  type="number"
                  min={0}
                  value={editingBill.bureauCommissionPerDay}
                  onChange={(e) => updateBill(editingBill.id, { bureauCommissionPerDay: Number(e.target.value) || 0 })}
                  className={INPUT_CLASS}
                />
              </label>
              <div className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Staff Daily Rate (₹)
                <div className="flex h-10 items-center rounded-[var(--radius-control)] border border-line bg-mist px-3 text-sm font-semibold text-navy-900">
                  ₹{formatIndianAmount(editingCalc.staffDailyRate)}
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Duty Start Date
                <input
                  type="date"
                  value={editingBill.primaryStartDate}
                  onChange={(e) => updateBill(editingBill.id, { primaryStartDate: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Duty End Date
                <input
                  type="date"
                  value={editingBill.primaryEndDate}
                  onChange={(e) => updateBill(editingBill.id, { primaryEndDate: e.target.value })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Leave / Days Off
                <input
                  type="number"
                  min={0}
                  value={editingBill.leaveDays}
                  onChange={(e) => updateBill(editingBill.id, { leaveDays: Math.max(0, Number(e.target.value) || 0) })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Replacement Staff
                <input
                  type="text"
                  value={editingBill.replacementStaffName}
                  onChange={(e) => updateBill(editingBill.id, { replacementStaffName: e.target.value })}
                  placeholder="Optional"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Replacement Days
                <input
                  type="number"
                  min={0}
                  value={editingBill.replacementDays}
                  onChange={(e) => updateBill(editingBill.id, { replacementDays: Math.max(0, Number(e.target.value) || 0) })}
                  className={INPUT_CLASS}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
                Adjustments / Advance (₹)
                <input
                  type="number"
                  value={editingBill.adjustments}
                  onChange={(e) => updateBill(editingBill.id, { adjustments: Number(e.target.value) || 0 })}
                  className={INPUT_CLASS}
                />
              </label>
            </div>

            <div className="grid gap-3 rounded-[var(--radius-control)] border border-line bg-mist p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <span className="block text-xs text-muted">Total Due Amount</span>
                <strong className="tabular text-navy-900">₹{formatIndianAmount(editingCalc.totalDueAmount)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Advances Paid by Client</span>
                <strong className="tabular text-navy-900">₹{formatIndianAmount(editingCalc.advancesPaidByClient)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Balance</span>
                <strong className="tabular text-teal-700">₹{formatIndianAmount(editingCalc.balance)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Payable to Day Staff</span>
                <strong className="tabular text-navy-900">₹{formatIndianAmount(editingCalc.payableToDayStaff)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Payable to Night Staff</span>
                <strong className="tabular text-navy-900">₹{formatIndianAmount(editingCalc.payableToNightStaff)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Bureau Commission</span>
                <strong className="tabular text-navy-900">₹{formatIndianAmount(editingCalc.bureauCommission)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Bureau Advances</span>
                <strong className="tabular text-navy-900">₹{formatIndianAmount(editingCalc.bureauAdvances)}</strong>
              </div>
              <div>
                <span className="block text-xs text-muted">Total Payable to Bureau</span>
                <strong className="tabular text-teal-700">₹{formatIndianAmount(editingCalc.totalPayableToBureau)}</strong>
              </div>
            </div>
          </div>
        </Panel>
      )}

      <Panel
        title="2. Customer Bills & Individual PDF Downloads"
        description="Each customer has a separate downloadable PDF button right in front of their name."
        actions={
          bills.length > 0 ? (
            <Button type="button" variant="secondary" size="sm" onClick={handleDownloadAll}>
              <DownloadSimpleIcon size={16} aria-hidden />
              Download All ({bills.length} PDFs)
            </Button>
          ) : null
        }
      >
        {bills.length === 0 ? (
          <EmptyState title="No customer bills generated yet">
            Paste your CSV/TSV table or upload a file above, then click <strong>Generate Customer Bills</strong>.
          </EmptyState>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-panel)] border border-line bg-line sm:grid-cols-4">
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Total Due Amount</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-navy-900">₹{formatIndianAmount(summary.totalDue)}</p>
                <p className="text-[11px] text-muted">
                  {bills.length} bill{bills.length === 1 ? "" : "s"} ({summary.onlineCount} Online, {summary.cashCount} Cash)
                </p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Advances Paid by Client</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-navy-900">₹{formatIndianAmount(summary.clientAdvances)}</p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Balance</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-teal-700">₹{formatIndianAmount(summary.balance)}</p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Payable to Day Staff</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-navy-900">₹{formatIndianAmount(summary.payableDayStaff)}</p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Payable to Night Staff</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-navy-900">₹{formatIndianAmount(summary.payableNightStaff)}</p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Bureau Commission</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-navy-900">₹{formatIndianAmount(summary.bureauCommission)}</p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Bureau Advances</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-navy-900">₹{formatIndianAmount(summary.bureauAdvances)}</p>
              </div>
              <div className="bg-paper p-3">
                <p className="text-xs font-semibold text-muted">Total Payable to Bureau</p>
                <p className="tabular mt-0.5 text-lg font-semibold text-teal-700">₹{formatIndianAmount(summary.totalPayableBureau)}</p>
              </div>
            </div>

            <TableWrap caption="Individual customer bills">
              <thead>
                <tr>
                  <Th>Download Bill</Th>
                  <Th>S.No.</Th>
                  <Th>Customer &amp; Contact</Th>
                  <Th>Staff Name</Th>
                  <Th>Bill Type</Th>
                  <Th>Account Name</Th>
                  <Th>Mode</Th>
                  <Th className="text-right">Duties</Th>
                  <Th className="text-right">Total Due</Th>
                  <Th className="text-right">Client Adv</Th>
                  <Th className="text-right">Balance</Th>
                  <Th className="text-right">Day Staff</Th>
                  <Th className="text-right">Night Staff</Th>
                  <Th className="text-right">Bureau Total</Th>
                  <Th className="text-right">More</Th>
                </tr>
              </thead>
              <tbody>
                {bills.map((bill) => {
                  const calc = computeBill(bill);
                  const isStructured = Boolean(bill.dayAccount || bill.nightAccount);
                  const matchedAccount = matchPaymentAccount(bill.accountName, savedQrAccounts);
                  const hasUnmatchedAccount = Boolean(bill.accountName && !matchedAccount);
                  const billFooter = resolvePaymentFooterForBill(bill, savedQrAccounts, paymentFooter);
                  return (
                    <tr key={bill.id} className={editingId === bill.id ? "bg-teal-50/40" : undefined}>
                      <Td className="whitespace-nowrap">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => downloadCustomerBillPdf(bill, billFooter)}
                        >
                          <DownloadSimpleIcon size={15} aria-hidden />
                          PDF
                        </Button>
                      </Td>
                      <Td className="w-16">
                        <input
                          type="text"
                          aria-label="Serial number"
                          value={bill.serialNo}
                          onChange={(e) => updateBill(bill.id, { serialNo: e.target.value })}
                          className={`${CELL_INPUT_CLASS} tabular text-muted`}
                        />
                      </Td>
                      <Td className="min-w-[200px]">
                        <input
                          type="text"
                          aria-label="Customer name"
                          value={bill.clientName}
                          onChange={(e) => updateBill(bill.id, { clientName: e.target.value })}
                          className={`${CELL_INPUT_CLASS} font-semibold text-navy-900`}
                        />
                        <input
                          type="text"
                          aria-label="Customer contact"
                          value={bill.clientContact}
                          placeholder="Phone number"
                          onChange={(e) => updateBill(bill.id, { clientContact: e.target.value })}
                          className={`${CELL_INPUT_CLASS} text-xs text-muted`}
                        />
                        <input
                          type="text"
                          aria-label="Customer address"
                          value={bill.clientAddress}
                          placeholder="Address"
                          onChange={(e) => updateBill(bill.id, { clientAddress: e.target.value })}
                          className={`${CELL_INPUT_CLASS} text-xs text-muted`}
                        />
                        {bill.warnings.length > 0 && (
                          <div className="mt-1 inline-flex items-center gap-1 px-1.5 text-xs text-amber-700">
                            <WarningCircleIcon size={13} aria-hidden />
                            {bill.warnings[0]}
                          </div>
                        )}
                      </Td>
                      <Td className="min-w-[140px]">
                        <input
                          type="text"
                          aria-label="Staff name"
                          value={bill.primaryStaffName}
                          onChange={(e) => updateBill(bill.id, { primaryStaffName: e.target.value })}
                          className={CELL_INPUT_CLASS}
                        />
                        {bill.notes.length > 0 && <div className="px-1.5 text-xs text-muted">{bill.notes.join(" · ")}</div>}
                      </Td>
                      <Td>
                        <select
                          aria-label="Bill type"
                          value={bill.dutyType}
                          onChange={(e) => updateBill(bill.id, { dutyType: e.target.value as BillDutyType })}
                          className="h-8 rounded border border-line-strong bg-paper px-2 text-xs font-semibold text-navy-900 focus:border-teal-600 focus:outline-none"
                        >
                          <option value="12hr">12 hrs × 1</option>
                          <option value="12hr_day_night">12 hrs × 2</option>
                          <option value="24hr">24 hrs</option>
                        </select>
                      </Td>
                      <Td className="min-w-[150px]">
                        <select
                          aria-label="Account name"
                          value={matchedAccount?.accountName ?? ""}
                          onChange={(e) => updateBill(bill.id, { accountName: e.target.value || undefined })}
                          className="h-8 w-full rounded border border-line-strong bg-paper px-2 text-xs font-semibold text-navy-900 focus:border-teal-600 focus:outline-none"
                        >
                          <option value="">{bill.accountName ? `${bill.accountName} (unmatched)` : "Default account"}</option>
                          {savedQrAccounts.map((acc) => (
                            <option key={acc.id} value={acc.accountName}>
                              {acc.accountName}
                            </option>
                          ))}
                        </select>
                        {hasUnmatchedAccount && (
                          <div className="mt-1 inline-flex items-center gap-1 px-0.5 text-[11px] text-amber-700">
                            <WarningCircleIcon size={12} aria-hidden />
                            Not found in saved accounts
                          </div>
                        )}
                      </Td>
                      <Td>
                        <select
                          aria-label="Payment mode"
                          value={bill.paymentMode}
                          onChange={(e) => updateBill(bill.id, { paymentMode: e.target.value as PaymentMode })}
                          className="h-8 rounded border border-line-strong bg-paper px-2 text-xs font-semibold text-navy-900 focus:border-teal-600 focus:outline-none"
                        >
                          <option value="Online">Online</option>
                          <option value="Cash">Cash</option>
                        </select>
                      </Td>
                      <Td className="tabular whitespace-nowrap text-right text-xs text-navy-900">
                        {isStructured ? (
                          <span>
                            {calc.dayDuties > 0 ? `${calc.dayDuties}D` : ""}
                            {calc.dayDuties > 0 && calc.nightDuties > 0 ? " / " : ""}
                            {calc.nightDuties > 0 ? `${calc.nightDuties}N` : ""}
                            {calc.dayDuties === 0 && calc.nightDuties === 0 ? "0" : ""}
                          </span>
                        ) : (
                          <input
                            type="number"
                            min={0}
                            aria-label="Net working days"
                            value={calc.netWorkingDays}
                            onChange={(e) => {
                              const days = Math.max(0, Math.floor(Number(e.target.value) || 0));
                              if (days === 0) {
                                updateBill(bill.id, { leaveDays: calc.primaryDutyDays });
                              } else {
                                updateBill(bill.id, {
                                  primaryEndDate: addDaysIso(bill.primaryStartDate, days - 1),
                                  leaveDays: 0,
                                });
                              }
                            }}
                            className={`${CELL_INPUT_CLASS} w-16 tabular text-right`}
                          />
                        )}
                      </Td>
                      <Td className="tabular whitespace-nowrap text-right">₹{formatIndianAmount(calc.totalDueAmount)}</Td>
                      <Td className="tabular whitespace-nowrap text-right">₹{formatIndianAmount(calc.advancesPaidByClient)}</Td>
                      <Td className="tabular whitespace-nowrap text-right font-semibold text-teal-700">
                        ₹{formatIndianAmount(calc.balance)}
                      </Td>
                      <Td className="tabular whitespace-nowrap text-right">₹{formatIndianAmount(calc.payableToDayStaff)}</Td>
                      <Td className="tabular whitespace-nowrap text-right">₹{formatIndianAmount(calc.payableToNightStaff)}</Td>
                      <Td className="tabular whitespace-nowrap text-right font-semibold text-navy-900">
                        ₹{formatIndianAmount(calc.totalPayableToBureau)}
                      </Td>
                      <Td className="text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditingId((prev) => (prev === bill.id ? null : bill.id))}
                        >
                          <PencilSimpleIcon size={15} aria-hidden />
                          {editingId === bill.id ? "Close" : "More"}
                        </Button>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </>
        )}
      </Panel>
    </div>
  );
}
