-- Preserve the payer-specific selling price charged at the time medication is dispensed.
-- dispensedUnitCost remains the acquisition cost used for inventory valuation.
ALTER TABLE "Medication" ADD COLUMN "dispensedUnitPrice" DECIMAL(15,2);