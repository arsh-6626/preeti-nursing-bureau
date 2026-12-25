-- CreateTable
CREATE TABLE "PaymentQrAccount" (
    "id" UUID NOT NULL,
    "accountName" TEXT NOT NULL,
    "upiId" TEXT,
    "accountHolder" TEXT,
    "accountNumber" TEXT,
    "bankAndBranch" TEXT,
    "ifsc" TEXT,
    "micrCode" TEXT,
    "qrImageData" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentQrAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentQrAccount_accountName_key" ON "PaymentQrAccount"("accountName");
