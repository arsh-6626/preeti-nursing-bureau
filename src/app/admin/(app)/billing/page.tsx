import type { Metadata } from "next";
import { requirePermissionPage } from "@/lib/auth/dal";
import { getSettings, listPaymentQrAccounts } from "@/lib/services/settings";
import { PageHeader } from "@/components/admin/page-header";
import { BillGenerator, type SavedPaymentQrAccount } from "@/components/admin/bill-generator";

export const metadata: Metadata = { title: "Bill Generator" };

export default async function BillingPage() {
  const actor = await requirePermissionPage("finance:read");
  const [settings, qrRows] = await Promise.all([
    getSettings(),
    listPaymentQrAccounts(actor).catch(() => []),
  ]);

  const savedQrAccounts: SavedPaymentQrAccount[] = qrRows.map((qr) => ({
    id: qr.id,
    accountName: qr.accountName,
    upiId: qr.upiId,
    accountHolder: qr.accountHolder,
    accountNumber: qr.accountNumber,
    bankAndBranch: qr.bankAndBranch,
    ifsc: qr.ifsc,
    micrCode: qr.micrCode,
    qrImageData: qr.qrImageData,
    isDefault: qr.isDefault,
  }));

  return (
    <>
      <PageHeader
        title="Bill Generator"
        description="Import a customer CSV or TSV sheet to generate and download individual Preeti Nursing Bureau PDF bills."
      />
      <BillGenerator
        defaultBureauName={settings.businessName || "Preeti Nursing Bureau"}
        savedQrAccounts={savedQrAccounts}
      />
    </>
  );
}
