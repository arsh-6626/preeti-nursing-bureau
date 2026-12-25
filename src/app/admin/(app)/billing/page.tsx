import type { Metadata } from "next";
import { requirePermissionPage } from "@/lib/auth/dal";
import { getSettings } from "@/lib/services/settings";
import { PageHeader } from "@/components/admin/page-header";
import { BillGenerator } from "@/components/admin/bill-generator";

export const metadata: Metadata = { title: "Bill Generator" };

export default async function BillingPage() {
  await requirePermissionPage("finance:read");
  const settings = await getSettings();

  return (
    <>
      <PageHeader
        title="Bill Generator"
        description="Import a customer CSV or TSV sheet to generate and download individual Preeti Nursing Bureau PDF bills."
      />
      <BillGenerator defaultBureauName={settings.businessName || "Preeti Nursing Bureau"} />
    </>
  );
}
