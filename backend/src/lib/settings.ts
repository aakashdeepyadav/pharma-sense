import prisma from './prisma';
import { userPreferencesSchema } from '../validation/schemas';

export type UserPreferences = {
  defaultSection:
    | 'all'
    | 'section-alerts'
    | 'section-replenishment'
    | 'section-forecast'
    | 'section-analytics'
    | 'section-medicines'
    | 'section-categories'
    | 'section-suppliers'
    | 'section-purchases'
    | 'section-batches'
    | 'section-transactions'
    | 'section-audit'
    | 'section-users'
    | 'section-settings';
  tableDensity: 'comfortable' | 'compact';
  defaultMedicineUnit: string;
  defaultReorderLevel: number;
  autoLookupOnScan: boolean;
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultSection: 'all',
  tableDensity: 'comfortable',
  defaultMedicineUnit: 'Tablet',
  defaultReorderLevel: 10,
  autoLookupOnScan: true,
};

export type WorkspaceSettings = {
  pharmacyName: string;
  expiryWarningDays: number;
  forecastWindowDays: number;
  forecastHorizonDays: number;
  replenishmentWindowDays: number;
  replenishmentTargetDays: number;
  updatedAt: string | null;
};

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  pharmacyName: 'PharmaSense',
  expiryWarningDays: 30,
  forecastWindowDays: 7,
  forecastHorizonDays: 7,
  replenishmentWindowDays: 30,
  replenishmentTargetDays: 14,
  updatedAt: null,
};

export function parseUserPreferences(raw?: string | null): UserPreferences {
  if (!raw) return { ...DEFAULT_USER_PREFERENCES };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const validated = userPreferencesSchema.safeParse(parsed);
    if (!validated.success) return { ...DEFAULT_USER_PREFERENCES };
    return {
      ...DEFAULT_USER_PREFERENCES,
      ...validated.data,
    };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function countRemainingRecoveryCodes(raw?: string | null): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export async function getWorkspaceSettings(): Promise<WorkspaceSettings> {
  const row = await prisma.workspaceSetting.findUnique({ where: { id: 1 } });
  if (!row) {
    return { ...DEFAULT_WORKSPACE_SETTINGS };
  }
  return {
    pharmacyName: row.pharmacyName,
    expiryWarningDays: row.expiryWarningDays,
    forecastWindowDays: row.forecastWindowDays,
    forecastHorizonDays: row.forecastHorizonDays,
    replenishmentWindowDays: row.replenishmentWindowDays,
    replenishmentTargetDays: row.replenishmentTargetDays,
    updatedAt: row.updatedAt.toISOString(),
  };
}
