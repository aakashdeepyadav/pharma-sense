import { z } from 'zod';

const moneySchema = z.coerce.number()
  .finite()
  .min(0)
  .max(9_999_999_999.99)
  .refine((value) => {
    const cents = value * 100;
    return Math.abs(cents - Math.round(cents)) < Number.EPSILON * Math.max(1, Math.abs(cents)) * 2;
  }, 'Amount must have no more than two decimal places');

const nonnegativeQuantitySchema = z.coerce.number().int().min(0).max(2_147_483_647);

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
});

export const categoryUpdateSchema = categorySchema.partial();

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.string().trim().min(1).max(50).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export const medicineSchema = z.object({
  genericName: z.string().trim().min(1).max(150),
  brandName: z.string().trim().min(1).max(150),
  categoryId: z.coerce.number().int().positive(),
  manufacturer: z.string().trim().max(150).optional(),
  dosageForm: z.string().trim().max(100).optional(),
  barcode: z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim().length === 0
        ? undefined
        : value,
    z.string().trim().max(100).optional(),
  ),
  active: z.coerce.boolean().default(true),
  reorderLevel: z.coerce.number().int().nonnegative(),
  unit: z.string().trim().min(1).max(50),
});

export const medicineUpdateSchema = medicineSchema.partial();

export const medicineScanLookupSchema = z.object({
  code: z.string().trim().min(1, 'Scan a barcode or QR value').max(500),
  hint: z.string().trim().max(200).optional(),
});

export const medicineQuerySchema = z.object({
  search: z.string().trim().max(150).optional(),
  barcode: z.string().trim().max(100).optional(),
  active: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.enum(['genericName', 'brandName', 'manufacturer', 'reorderLevel']).default('genericName'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim().length === 0 ? undefined : value),
  z.string().trim().email().max(254).transform((value) => value.toLowerCase()).optional(),
);

export const supplierSchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: optionalEmailSchema,
  contactInfo: z.string().trim().max(300).optional(),
});

export const supplierUpdateSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  email: z.preprocess(
    (value) => (typeof value === 'string' && value.trim().length === 0 ? null : value),
    z.string().trim().email().max(254).transform((value) => value.toLowerCase()).nullable().optional(),
  ),
  contactInfo: z.string().trim().max(300).optional(),
});

export const userCreateSchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(100),
  roleId: z.coerce.number().int().positive(),
});

export const userUpdateSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()).optional(),
  roleId: z.coerce.number().int().positive().optional(),
  active: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0);

export const userPasswordResetSchema = z.object({
  password: z.string().min(12).max(100),
});

export const auditQuerySchema = z.object({
  search: z.string().trim().max(150).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(8).max(100),
  newPassword: z.string().min(12).max(100),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
});

export const passwordResetConfirmSchema = z.object({
  token: z.string().min(1),
  newPassword: z.string().min(12).max(100),
});

export const userPreferencesSchema = z.object({
  defaultSection: z.enum([
    'all',
    'section-alerts',
    'section-replenishment',
    'section-forecast',
    'section-analytics',
    'section-medicines',
    'section-categories',
    'section-suppliers',
    'section-purchases',
    'section-batches',
    'section-transactions',
    'section-audit',
    'section-users',
    'section-settings',
  ]).optional(),
  tableDensity: z.enum(['comfortable', 'compact']).optional(),
  defaultMedicineUnit: z.string().trim().min(1).max(50).optional(),
  defaultReorderLevel: z.coerce.number().int().min(0).max(100_000).optional(),
  autoLookupOnScan: z.boolean().optional(),
});

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()).optional(),
  preferences: userPreferencesSchema.optional(),
}).refine((value) => Object.keys(value).length > 0);

export const workspaceSettingsUpdateSchema = z.object({
  pharmacyName: z.string().trim().min(1).max(120).optional(),
  expiryWarningDays: z.coerce.number().int().min(7).max(180).optional(),
  forecastWindowDays: z.coerce.number().int().min(1).max(30).optional(),
  forecastHorizonDays: z.coerce.number().int().min(1).max(30).optional(),
  replenishmentWindowDays: z.coerce.number().int().min(7).max(90).optional(),
  replenishmentTargetDays: z.coerce.number().int().min(1).max(60).optional(),
}).refine((value) => Object.keys(value).length > 0);

export const supplierQuerySchema = z.object({
  search: z.string().trim().max(150).optional(),
  contactInfo: z.string().trim().max(300).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.enum(['name', 'contactInfo', 'id']).default('name'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export const batchSchema = z.object({
  medicineId: z.coerce.number().int().positive(),
  supplierId: z.coerce.number().int().positive(),
  batchNumber: z.string().trim().min(1).max(100),
  mfgDate: z.coerce.date(),
  expiryDate: z.coerce.date(),
  quantity: nonnegativeQuantitySchema,
  purchasePrice: moneySchema,
  sellingPrice: moneySchema,
}).refine((value) => value.expiryDate > value.mfgDate, {
  message: 'Expiry date must be after manufacturing date',
  path: ['expiryDate'],
});

export const stockTransactionSchema = z.object({
  batchId: z.coerce.number().int().positive(),
  type: z.enum(['OUT', 'ADJ']),
  quantity: z.coerce.number().int().min(-2_147_483_648).max(2_147_483_647),
  notes: z.string().trim().max(500).optional(),
}).superRefine((value, context) => {
  if (value.type === 'OUT' && value.quantity <= 0) {
    context.addIssue({ code: 'custom', message: 'Stock out quantity must be positive', path: ['quantity'] });
  }
  if (value.type === 'ADJ' && value.quantity === 0) {
    context.addIssue({ code: 'custom', message: 'Adjustment quantity cannot be zero', path: ['quantity'] });
  }
});

export const demandHistoryQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: 'from must be before or equal to to',
  path: ['from'],
});

export const forecastQuerySchema = z.object({
  medicineId: z.coerce.number().int().positive(),
  horizon: z.coerce.number().int().min(1).max(30).default(7),
  window: z.coerce.number().int().min(1).max(30).default(7),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: 'from must be before or equal to to',
  path: ['from'],
});

export const forecastMlPredictionQuerySchema = z.object({
  medicineId: z.coerce.number().int().positive().optional(),
  horizon: z.coerce.number().int().min(1).max(30).default(7),
});

export const forecastMlRetrainSchema = z.object({
  exportOperational: z.boolean().default(true),
});

const optionalTrimmedText = (max: number) => z.preprocess(
  (value) => (typeof value === 'string' && value.trim().length === 0 ? undefined : value),
  z.string().trim().min(1).max(max).optional(),
);

const optionalDateSchema = z.preprocess(
  (value) => (value === '' || value === null || value === undefined ? undefined : value),
  z.coerce.date().optional(),
);

const optionalMoneySchema = z.preprocess(
  (value) => (value === '' || value === null || value === undefined ? undefined : value),
  moneySchema.optional(),
);

const purchaseItemSchema = z.object({
  medicineId: z.coerce.number().int().positive(),
  batchNumber: optionalTrimmedText(100),
  mfgDate: optionalDateSchema,
  expiryDate: optionalDateSchema,
  quantity: z.coerce.number().int().positive().max(2_147_483_647),
  purchasePrice: optionalMoneySchema,
  sellingPrice: optionalMoneySchema,
}).superRefine((value, context) => {
  const hasMfg = value.mfgDate !== undefined;
  const hasExp = value.expiryDate !== undefined;
  if (hasMfg !== hasExp) {
    context.addIssue({
      code: 'custom',
      message: 'Provide both manufacturing and expiry dates, or leave both blank until delivery',
      path: [hasMfg ? 'expiryDate' : 'mfgDate'],
    });
  } else if (value.mfgDate && value.expiryDate && value.expiryDate <= value.mfgDate) {
    context.addIssue({
      code: 'custom',
      message: 'Expiry date must be after manufacturing date',
      path: ['expiryDate'],
    });
  }
});

export const purchaseSchema = z.object({
  supplierId: z.coerce.number().int().positive(),
  status: z.enum(['DRAFT', 'ORDERED']).default('DRAFT'),
  supplierEmail: optionalEmailSchema,
  notes: z.string().trim().max(500).optional(),
  items: z.array(purchaseItemSchema).min(1).max(100),
});

export const sendPurchaseSchema = z.object({
  supplierEmail: optionalEmailSchema,
  notes: z.string().trim().max(500).optional(),
}).optional().default({});

const receivePurchaseItemSchema = z.object({
  purchaseItemId: z.coerce.number().int().positive().optional(),
  medicineId: z.coerce.number().int().positive().optional(),
  batchNumber: z.string().trim().min(1).max(100),
  mfgDate: z.coerce.date(),
  expiryDate: z.coerce.date(),
  quantity: z.coerce.number().int().positive().max(2_147_483_647),
  purchasePrice: moneySchema,
  sellingPrice: moneySchema,
}).refine((value) => value.expiryDate > value.mfgDate, {
  message: 'Expiry date must be after manufacturing date',
  path: ['expiryDate'],
});

export const receivePurchaseSchema = z.object({
  notes: z.string().trim().max(500).optional(),
  items: z.array(receivePurchaseItemSchema).min(1).max(100).optional(),
}).optional().default({});

export const purchaseListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const replenishmentQuerySchema = z.object({
  window: z.coerce.number().int().min(7).max(90).default(30),
  targetDays: z.coerce.number().int().min(1).max(60).default(14),
});

export const replenishmentDecisionSchema = z.object({
  medicineId: z.coerce.number().int().positive(),
  decision: z.enum(['APPROVED', 'DISMISSED']),
  notes: z.string().trim().max(500).optional(),
});

export const demoSeedSchema = z.object({
  confirm: z.literal(true),
  includeRoleAccounts: z.boolean().default(true),
});
