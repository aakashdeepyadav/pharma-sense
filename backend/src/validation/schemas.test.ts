import assert from 'node:assert/strict';
import test from 'node:test';
import {
  batchSchema,
  purchaseSchema,
  receivePurchaseSchema,
  stockTransactionSchema,
} from './schemas.js';

const validBatch = {
  medicineId: 1,
  supplierId: 1,
  batchNumber: 'LOT-1',
  mfgDate: '2026-01-01',
  expiryDate: '2027-01-01',
  quantity: 1,
  purchasePrice: 1.25,
  sellingPrice: 2.5,
};

test('enforces Decimal(12,2) money and PostgreSQL integer quantity bounds', () => {
  assert.equal(batchSchema.safeParse(validBatch).success, true);
  assert.equal(batchSchema.safeParse({ ...validBatch, purchasePrice: 1.001 }).success, false);
  assert.equal(batchSchema.safeParse({ ...validBatch, sellingPrice: 10_000_000_000 }).success, false);
  assert.equal(batchSchema.safeParse({ ...validBatch, quantity: 2_147_483_648 }).success, false);
});

test('allows ordering with medicine and quantity only, while requiring batch details on receive', () => {
  const orderOnly = purchaseSchema.safeParse({
    supplierId: 1,
    status: 'ORDERED',
    supplierEmail: 'orders@supplier.example',
    items: [{ medicineId: 1, quantity: 12 }],
  });
  assert.equal(orderOnly.success, true);

  const partialDates = purchaseSchema.safeParse({
    supplierId: 1,
    items: [{ medicineId: 1, quantity: 5, mfgDate: '2026-01-01' }],
  });
  assert.equal(partialDates.success, false);

  const missingReceiveDetails = receivePurchaseSchema.safeParse({
    items: [{ purchaseItemId: 1, quantity: 5 }],
  });
  assert.equal(missingReceiveDetails.success, false);

  const validReceiveDetails = receivePurchaseSchema.safeParse({
    notes: 'Invoice #104',
    items: [{
      purchaseItemId: 1,
      batchNumber: 'LOT-104',
      mfgDate: '2026-01-01',
      expiryDate: '2028-01-01',
      quantity: 5,
      purchasePrice: 4.5,
      sellingPrice: 7.25,
    }],
  });
  assert.equal(validReceiveDetails.success, true);
});

test('bounds purchase quantities and rejects out-of-range stock movements', () => {
  const purchase = purchaseSchema.safeParse({
    supplierId: 1,
    items: [{
      medicineId: 1,
      batchNumber: 'LOT-1',
      mfgDate: '2026-01-01',
      expiryDate: '2027-01-01',
      quantity: 2_147_483_648,
      purchasePrice: 1,
      sellingPrice: 2,
    }],
  });
  const transaction = stockTransactionSchema.safeParse({ batchId: 1, type: 'ADJ', quantity: -2_147_483_649 });

  assert.equal(purchase.success, false);
  assert.equal(transaction.success, false);
});