export type UserPreferences = {
  defaultSection: string;
  tableDensity: "comfortable" | "compact";
  defaultMedicineUnit: string;
  defaultReorderLevel: number;
  autoLookupOnScan: boolean;
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  defaultSection: "all",
  tableDensity: "comfortable",
  defaultMedicineUnit: "Tablet",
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
  pharmacyName: "PharmaSense",
  expiryWarningDays: 30,
  forecastWindowDays: 7,
  forecastHorizonDays: 7,
  replenishmentWindowDays: 30,
  replenishmentTargetDays: 14,
  updatedAt: null,
};

export type SystemCapabilities = {
  requirePrivilegedMfa: boolean;
  mfaEncryptionConfigured: boolean;
  emailConfigured: boolean;
  aiLookupConfigured: boolean;
  demoSeedEnabled: boolean;
};

export type SettingsTab = "profile" | "security" | "preferences" | "system";

export type SettingsSession = {
  token: string;
  user: {
    id?: number;
    name: string;
    email?: string;
    role: string;
    mfaEnabled?: boolean;
    recoveryCodesRemaining?: number;
    mfaRequiredByPolicy?: boolean;
    preferences?: Partial<UserPreferences>;
  };
};
