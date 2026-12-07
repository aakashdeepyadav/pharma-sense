import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import prisma from './prisma';

export type DemoAccountCredential = {
  name: string;
  email: string;
  role: string;
  temporaryPassword: string | null;
  status: 'created' | 'already_exists';
};

export type DemoSeedSummary = {
  categoriesSeeded: number;
  suppliersSeeded: number;
  medicinesSeeded: number;
  batchesSeeded: number;
  transactionsCreated: number;
  alertsActive: number;
  demoAccounts: DemoAccountCredential[];
};

const ROLE_DEFINITIONS = [
  { name: 'Admin', permissions: 'all' },
  { name: 'Pharmacist', permissions: 'medicine:write,stock:write' },
  { name: 'Inventory Manager', permissions: 'medicine:write,supplier:write,stock:write' },
  { name: 'Staff', permissions: 'inventory:read' },
  { name: 'Management', permissions: 'reports:read,replenishment:read' },
] as const;

const DEMO_CATEGORIES = [
  'Analgesics',
  'Antibiotics',
  'Cardiovascular',
  'Diabetes Care',
  'Respiratory',
  'Vitamins and Supplements',
] as const;

const DEMO_SUPPLIERS = [
  { name: 'Northstar Demo Pharmaceuticals', contactInfo: 'northstar-demo@pharmasense.local' },
  { name: 'Evergreen Demo Medical Supply', contactInfo: 'evergreen-demo@pharmasense.local' },
  { name: 'Cedar Demo Healthcare Distribution', contactInfo: 'cedar-demo@pharmasense.local' },
  { name: 'Harbor Demo Pharmacy Supply', contactInfo: 'harbor-demo@pharmasense.local' },
] as const;

const DEMO_MEDICINES = [
  { genericName: 'Ibuprofen', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Cetirizine', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Loratadine', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Omeprazole', dosageForm: 'Capsule', unit: 'capsule' },
  { genericName: 'Metformin', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Amlodipine', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Lisinopril', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Atorvastatin', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Salbutamol', dosageForm: 'Inhaler', unit: 'inhaler' },
  { genericName: 'Fluticasone', dosageForm: 'Nasal spray', unit: 'bottle' },
  { genericName: 'Azithromycin', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Doxycycline', dosageForm: 'Capsule', unit: 'capsule' },
  { genericName: 'Cephalexin', dosageForm: 'Capsule', unit: 'capsule' },
  { genericName: 'Losartan', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Aspirin', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Furosemide', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Insulin glargine', dosageForm: 'Injection', unit: 'vial' },
  { genericName: 'Gliclazide', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Montelukast', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Prednisolone', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Ferrous sulfate', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Folic acid', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Calcium carbonate', dosageForm: 'Tablet', unit: 'tablet' },
  { genericName: 'Oral rehydration salts', dosageForm: 'Powder', unit: 'sachet' },
] as const;

const DEMO_RBAC_ACCOUNTS = [
  { name: 'Demo Pharmacist', email: 'pharmacist.demo@pharmasense.local', roleName: 'Pharmacist' },
  { name: 'Demo Inventory Manager', email: 'manager.demo@pharmasense.local', roleName: 'Inventory Manager' },
  { name: 'Demo Staff', email: 'staff.demo@pharmasense.local', roleName: 'Staff' },
  { name: 'Demo Management', email: 'management.demo@pharmasense.local', roleName: 'Management' },
] as const;

function generateDemoPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = crypto.randomBytes(16);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

export async function seedDemoWorkspace(
  actorUserId: number,
  options: { includeRoleAccounts?: boolean } = {},
): Promise<DemoSeedSummary> {
  const includeRoleAccounts = options.includeRoleAccounts ?? true;
  const now = new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const utcDayAgo = (days: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days, 12, 0, 0));

  const roles = await Promise.all(
    ROLE_DEFINITIONS.map((role) =>
      prisma.role.upsert({
        where: { name: role.name },
        update: { permissions: role.permissions },
        create: { name: role.name, permissions: role.permissions },
      }),
    ),
  );
  const roleByName = new Map(roles.map((role) => [role.name, role]));

  const demoAccounts: DemoAccountCredential[] = [];
  if (includeRoleAccounts) {
    for (const account of DEMO_RBAC_ACCOUNTS) {
      const existing = await prisma.user.findUnique({
        where: { email: account.email },
        select: { id: true },
      });
      if (existing) {
        demoAccounts.push({
          name: account.name,
          email: account.email,
          role: account.roleName,
          temporaryPassword: null,
          status: 'already_exists',
        });
        continue;
      }
      const role = roleByName.get(account.roleName);
      if (!role) continue;
      const temporaryPassword = generateDemoPassword();
      const passwordHash = await bcrypt.hash(temporaryPassword, 12);
      await prisma.user.create({
        data: {
          name: account.name,
          email: account.email,
          passwordHash,
          roleId: role.id,
          active: true,
        },
      });
      demoAccounts.push({
        name: account.name,
        email: account.email,
        role: account.roleName,
        temporaryPassword,
        status: 'created',
      });
    }
  }

  let transactionsCreated = 0;
  let batchesSeeded = 0;
  let alertsUpserted = 0;

  await prisma.$transaction(async (database) => {
    const generalCategory = await database.category.upsert({
      where: { name: 'General' },
      update: {},
      create: { name: 'General', description: 'Default development category' },
    });
    const categories = await Promise.all(
      DEMO_CATEGORIES.map((name) =>
        database.category.upsert({
          where: { name },
          update: {},
          create: { name, description: 'Demo dataset category' },
        }),
      ),
    );

    const primarySupplier =
      (await database.supplier.findFirst({ where: { name: 'PharmaSense Demo Supplier' } })) ??
      (await database.supplier.create({
        data: { name: 'PharmaSense Demo Supplier', contactInfo: 'demo-supplier@pharmasense.local' },
      }));
    const suppliers = await Promise.all(
      DEMO_SUPPLIERS.map(async (supplier) => {
        const existing = await database.supplier.findFirst({ where: { name: supplier.name } });
        return existing ?? database.supplier.create({ data: supplier });
      }),
    );

    const quickMedicines = await Promise.all([
      database.medicine.upsert({
        where: { barcode: 'DEMO-PS-001' },
        update: {},
        create: {
          genericName: 'Paracetamol Demo',
          brandName: 'Demo Relief 500',
          categoryId: generalCategory.id,
          manufacturer: 'PharmaSense Sample Manufacturer',
          dosageForm: 'Tablet',
          barcode: 'DEMO-PS-001',
          reorderLevel: 15,
          unit: 'tablet',
        },
      }),
      database.medicine.upsert({
        where: { barcode: 'DEMO-PS-002' },
        update: {},
        create: {
          genericName: 'Amoxicillin Demo',
          brandName: 'Demo Care 250',
          categoryId: generalCategory.id,
          manufacturer: 'PharmaSense Sample Manufacturer',
          dosageForm: 'Capsule',
          barcode: 'DEMO-PS-002',
          reorderLevel: 10,
          unit: 'capsule',
        },
      }),
    ]);

    const quickPurchaseNotes = 'PHARMASENSE_DEMO_SEED_PURCHASE';
    const existingQuickPurchase = await database.purchase.findFirst({
      where: { notes: quickPurchaseNotes },
    });
    const soonExpiry = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    const farExpiry = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

    if (!existingQuickPurchase) {
      await database.purchase.create({
        data: {
          supplierId: primarySupplier.id,
          createdById: actorUserId,
          status: 'RECEIVED',
          notes: quickPurchaseNotes,
          receivedAt: now,
          items: {
            create: [
              {
                medicineId: quickMedicines[0].id,
                batchNumber: 'DEMO-LOT-001',
                mfgDate: daysAgo(120),
                expiryDate: farExpiry,
                quantity: 60,
                purchasePrice: 0.1,
                sellingPrice: 0.25,
              },
              {
                medicineId: quickMedicines[1].id,
                batchNumber: 'DEMO-LOT-002',
                mfgDate: daysAgo(120),
                expiryDate: soonExpiry,
                quantity: 8,
                purchasePrice: 0.2,
                sellingPrice: 0.4,
              },
            ],
          },
        },
      });
    }

    const quickBatches = [
      {
        medicine: quickMedicines[0],
        batchNumber: 'DEMO-LOT-001',
        mfgDate: daysAgo(120),
        expiryDate: farExpiry,
        quantity: 60,
        purchasePrice: 0.1,
        sellingPrice: 0.25,
      },
      {
        medicine: quickMedicines[1],
        batchNumber: 'DEMO-LOT-002',
        mfgDate: daysAgo(120),
        expiryDate: soonExpiry,
        quantity: 8,
        purchasePrice: 0.2,
        sellingPrice: 0.4,
      },
    ];

    for (const demoBatch of quickBatches) {
      const batch = await database.batch.upsert({
        where: {
          medicineId_batchNumber: {
            medicineId: demoBatch.medicine.id,
            batchNumber: demoBatch.batchNumber,
          },
        },
        update: {},
        create: {
          medicineId: demoBatch.medicine.id,
          supplierId: primarySupplier.id,
          batchNumber: demoBatch.batchNumber,
          mfgDate: demoBatch.mfgDate,
          expiryDate: demoBatch.expiryDate,
          quantity: demoBatch.quantity,
          purchasePrice: demoBatch.purchasePrice,
          sellingPrice: demoBatch.sellingPrice,
        },
      });
      batchesSeeded += 1;
      const movementCount = await database.stockTransaction.count({ where: { batchId: batch.id } });
      if (movementCount === 0) {
        await database.stockTransaction.create({
          data: {
            batchId: batch.id,
            userId: actorUserId,
            type: 'IN',
            quantity: batch.quantity,
            notes: 'Demo seed purchase receipt',
          },
        });
        transactionsCreated += 1;
      }
    }

    const lowStockMedicine = quickMedicines[1];
    const lowStockBatch = await database.batch.findUniqueOrThrow({
      where: {
        medicineId_batchNumber: {
          medicineId: lowStockMedicine.id,
          batchNumber: 'DEMO-LOT-002',
        },
      },
    });
    await database.alert.upsert({
      where: { fingerprint: `LOW_STOCK:${lowStockMedicine.id}` },
      update: { quantity: lowStockBatch.quantity },
      create: {
        fingerprint: `LOW_STOCK:${lowStockMedicine.id}`,
        type: 'LOW_STOCK',
        severity: 'warning',
        status: 'OPEN',
        message: `${lowStockMedicine.genericName} is at or below its reorder level`,
        quantity: lowStockBatch.quantity,
        medicineId: lowStockMedicine.id,
      },
    });
    alertsUpserted += 1;
    await database.alert.upsert({
      where: { fingerprint: `EXPIRING_SOON:${lowStockMedicine.id}:${lowStockBatch.id}` },
      update: { quantity: lowStockBatch.quantity, expiryDate: lowStockBatch.expiryDate },
      create: {
        fingerprint: `EXPIRING_SOON:${lowStockMedicine.id}:${lowStockBatch.id}`,
        type: 'EXPIRING_SOON',
        severity: 'warning',
        status: 'OPEN',
        message: `${lowStockMedicine.genericName} demo batch ${lowStockBatch.batchNumber} expires soon`,
        quantity: lowStockBatch.quantity,
        medicineId: lowStockMedicine.id,
        batchId: lowStockBatch.id,
        expiryDate: lowStockBatch.expiryDate,
      },
    });
    alertsUpserted += 1;

    const plans: Array<{
      medicine: { id: number; genericName: string; reorderLevel: number };
      supplier: { id: number; name: string };
      batchNumber: string;
      mfgDate: Date;
      expiryDate: Date;
      remainingQuantity: number;
      issuedQuantity: number;
      receivedQuantity: number;
      dailyIssues: Array<{ timestamp: Date; quantity: number }>;
      purchasePrice: number;
      sellingPrice: number;
    }> = [];

    for (const [index, item] of DEMO_MEDICINES.entries()) {
      const barcode = `PS-DEMO-${String(index + 1).padStart(3, '0')}`;
      const medicine = await database.medicine.upsert({
        where: { barcode },
        update: {},
        create: {
          genericName: item.genericName,
          brandName: `Sample ${item.genericName}`,
          categoryId: categories[index % categories.length].id,
          manufacturer: 'PharmaSense Demo Manufacturer',
          dosageForm: item.dosageForm,
          barcode,
          reorderLevel: 20 + (index % 4) * 5,
          unit: item.unit,
        },
      });
      const supplier = suppliers[index % suppliers.length];

      for (let batchIndex = 0; batchIndex < 2; batchIndex += 1) {
        const remainingQuantity =
          batchIndex === 0
            ? index % 8 === 0
              ? 0
              : index % 5 === 0
                ? 4
                : 30 + ((index * 11) % 80)
            : index % 7 === 0
              ? 3
              : 25 + ((index * 13) % 75);
        const dailyIssues: Array<{ timestamp: Date; quantity: number }> = [];
        if (batchIndex === 0) {
          const baseDemand = 4 + (index % 7) * 2;
          for (let dayOffset = 45; dayOffset >= 1; dayOffset -= 1) {
            const issueDate = utcDayAgo(dayOffset);
            const weekday = issueDate.getUTCDay();
            const weekendFactor = weekday === 0 || weekday === 6 ? 0.75 : 1.05;
            const wave = 1 + 0.14 * Math.sin((45 - dayOffset + index * 3) / 7);
            const quantity = Math.max(1, Math.round(baseDemand * weekendFactor * wave));
            dailyIssues.push({ timestamp: issueDate, quantity });
          }
        } else {
          const periodicOffsets = [40, 30, 20, 10, 5];
          for (const [movementIndex, dayOffset] of periodicOffsets.entries()) {
            const quantity = 2 + ((index + movementIndex) % 4);
            dailyIssues.push({ timestamp: utcDayAgo(dayOffset), quantity });
          }
        }
        const issuedQuantity = dailyIssues.reduce((sum, entry) => sum + entry.quantity, 0);
        const expiryInDays = index % 6 === 0 ? 18 + batchIndex * 10 : 90 + ((index * 37) % 500);
        const purchasePrice = Number((1.2 + (index % 8) * 0.15).toFixed(2));

        plans.push({
          medicine,
          supplier,
          batchNumber: `${barcode}-LOT-${batchIndex + 1}`,
          mfgDate: daysAgo(180),
          expiryDate: new Date(now.getTime() + expiryInDays * 24 * 60 * 60 * 1000),
          remainingQuantity,
          issuedQuantity,
          receivedQuantity: remainingQuantity + issuedQuantity,
          dailyIssues,
          purchasePrice,
          sellingPrice: Number((purchasePrice * 1.25).toFixed(2)),
        });
      }
    }

    for (const supplier of suppliers) {
      const supplierPlans = plans.filter((plan) => plan.supplier.id === supplier.id);
      const purchaseNotes = `PHARMASENSE_DEMO_CATALOG_PURCHASE:${supplier.name}`;
      const existingPurchase = await database.purchase.findFirst({ where: { notes: purchaseNotes } });
      if (!existingPurchase) {
        await database.purchase.create({
          data: {
            supplierId: supplier.id,
            createdById: actorUserId,
            status: 'RECEIVED',
            notes: purchaseNotes,
            createdAt: daysAgo(120),
            receivedAt: daysAgo(120),
            items: {
              create: supplierPlans.map((plan) => ({
                medicineId: plan.medicine.id,
                batchNumber: plan.batchNumber,
                mfgDate: plan.mfgDate,
                expiryDate: plan.expiryDate,
                quantity: plan.receivedQuantity,
                purchasePrice: plan.purchasePrice,
                sellingPrice: plan.sellingPrice,
              })),
            },
          },
        });
      }
    }

    for (const plan of plans) {
      const batch = await database.batch.upsert({
        where: {
          medicineId_batchNumber: {
            medicineId: plan.medicine.id,
            batchNumber: plan.batchNumber,
          },
        },
        update: {},
        create: {
          medicineId: plan.medicine.id,
          supplierId: plan.supplier.id,
          batchNumber: plan.batchNumber,
          mfgDate: plan.mfgDate,
          expiryDate: plan.expiryDate,
          quantity: plan.remainingQuantity,
          purchasePrice: plan.purchasePrice,
          sellingPrice: plan.sellingPrice,
        },
      });
      batchesSeeded += 1;

      const existingMovements = await database.stockTransaction.count({
        where: { batchId: batch.id },
      });
      if (existingMovements === 0) {
        await database.stockTransaction.create({
          data: {
            batchId: batch.id,
            userId: actorUserId,
            type: 'IN',
            quantity: plan.receivedQuantity,
            timestamp: daysAgo(120),
            notes: 'PHARMASENSE_DEMO_SEED_RECEIPT',
          },
        });
        await database.stockTransaction.createMany({
          data: plan.dailyIssues.map((issue) => ({
            batchId: batch.id,
            userId: actorUserId,
            type: 'OUT' as const,
            quantity: issue.quantity,
            timestamp: issue.timestamp,
            notes: 'PHARMASENSE_DEMO_SEED_ISSUE',
          })),
        });
        transactionsCreated += 1 + plan.dailyIssues.length;
      }
    }

    const medicineIds = [...new Set(plans.map((plan) => plan.medicine.id))];
    for (const medicineId of medicineIds) {
      const medicinePlans = plans.filter((plan) => plan.medicine.id === medicineId);
      const currentQuantity = medicinePlans.reduce((total, plan) => total + plan.remainingQuantity, 0);
      const medicine = medicinePlans[0].medicine;

      if (currentQuantity <= medicine.reorderLevel) {
        const type = currentQuantity === 0 ? 'OUT_OF_STOCK' : 'LOW_STOCK';
        await database.alert.upsert({
          where: { fingerprint: `${type}:${medicineId}` },
          update: { quantity: currentQuantity },
          create: {
            fingerprint: `${type}:${medicineId}`,
            type,
            severity: currentQuantity === 0 ? 'critical' : 'warning',
            status: 'OPEN',
            message: `${medicine.genericName} demo stock is at or below its reorder level`,
            quantity: currentQuantity,
            medicineId,
          },
        });
        alertsUpserted += 1;
      }

      for (const plan of medicinePlans.filter((candidate) => {
        const remainingDays = Math.ceil((candidate.expiryDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
        return remainingDays >= 0 && remainingDays <= 30;
      })) {
        const batch = await database.batch.findUniqueOrThrow({
          where: { medicineId_batchNumber: { medicineId, batchNumber: plan.batchNumber } },
        });
        const fingerprint = `EXPIRING_SOON:${medicineId}:${batch.id}`;
        await database.alert.upsert({
          where: { fingerprint },
          update: { quantity: plan.remainingQuantity, expiryDate: plan.expiryDate },
          create: {
            fingerprint,
            type: 'EXPIRING_SOON',
            severity: 'warning',
            status: 'OPEN',
            message: `${medicine.genericName} demo batch ${plan.batchNumber} expires soon`,
            quantity: plan.remainingQuantity,
            medicineId,
            batchId: batch.id,
            expiryDate: plan.expiryDate,
          },
        });
        alertsUpserted += 1;
      }
    }

    await database.auditLog.create({
      data: {
        userId: actorUserId,
        action: 'DEMO_DATA_SEEDED',
        entity: 'System',
        details: JSON.stringify({
          categoriesSeeded: DEMO_CATEGORIES.length + 1,
          suppliersSeeded: DEMO_SUPPLIERS.length + 1,
          medicinesSeeded: DEMO_MEDICINES.length + 2,
          batchesSeeded,
          transactionsCreated,
          demoAccountsCreated: demoAccounts.filter((item) => item.status === 'created').length,
        }),
      },
    });
  }, { timeout: 60_000 });

  return {
    categoriesSeeded: DEMO_CATEGORIES.length + 1,
    suppliersSeeded: DEMO_SUPPLIERS.length + 1,
    medicinesSeeded: DEMO_MEDICINES.length + 2,
    batchesSeeded,
    transactionsCreated,
    alertsActive: alertsUpserted,
    demoAccounts,
  };
}
