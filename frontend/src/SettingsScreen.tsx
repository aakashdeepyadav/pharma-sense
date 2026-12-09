import { type FormEvent, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { apiFetch } from "./api";
import {
  DEFAULT_USER_PREFERENCES,
  type SettingsSession,
  type SettingsTab,
  type SystemCapabilities,
  type UserPreferences,
  type WorkspaceSettings,
} from "./settingsTypes";

type RoleThemeInfo = {
  tone: string;
  accent: string;
  description: string;
  workspace: string;
  priorities: string[];
  accessLabel: string;
};

type SettingsScreenProps = {
  session: SettingsSession;
  roleMeta: RoleThemeInfo;
  activeTab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  userPreferences: UserPreferences;
  workspaceSettings: WorkspaceSettings;
  capabilities: SystemCapabilities | null;
  mlAvailable: boolean;
  canWriteMedicines: boolean;
  canReceiveStock: boolean;
  canManageSuppliers: boolean;
  canWriteStock: boolean;
  canAcknowledgeAlerts: boolean;
  canReviewReplenishment: boolean;
  canViewAudit: boolean;
  canManageUsers: boolean;
  onSessionUpdate: (nextSession: SettingsSession) => void;
  onSessionCleared: (notice: string) => void;
  onPreferencesUpdate: (prefs: UserPreferences) => void;
  onWorkspaceSettingsUpdate: (settings: WorkspaceSettings) => void;
  onNavigateSection: (sectionId: string) => void;
  onOpenDemoSeed: () => void;
  onExportMedicines: () => void;
  onExportSuppliers: () => void;
  onExportAuditLogs?: () => void;
  onLogout: () => Promise<void>;
  extractErrorMessage: (payload: unknown, fallback: string) => string;
};

function SettingsQrCanvas({ value }: { value: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [qrError, setQrError] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let active = true;
    QRCode.toCanvas(canvas, value, {
      width: 192,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#123f3b", light: "#ffffff" },
    }).catch(() => {
      if (active) setQrError("Unable to render QR code. Use the manual setup key below.");
    });
    return () => {
      active = false;
    };
  }, [value]);

  if (qrError) {
    return <p role="alert" className="text-xs text-rose-700">{qrError}</p>;
  }

  return (
    <div className="mfa-qr-frame">
      <canvas ref={canvasRef} aria-label="Two-factor authenticator QR code" />
    </div>
  );
}

const MEDICINE_UNITS = [
  "Tablet",
  "Capsule",
  "Bottle",
  "Vial",
  "Ampoule",
  "Box",
  "Sachet",
  "Strip",
  "Tube",
];

export function SettingsScreen({
  session,
  roleMeta,
  activeTab,
  onTabChange,
  userPreferences,
  workspaceSettings,
  capabilities,
  mlAvailable,
  canWriteMedicines,
  canReceiveStock,
  canManageSuppliers,
  canWriteStock,
  canAcknowledgeAlerts,
  canReviewReplenishment,
  canViewAudit,
  canManageUsers,
  onSessionUpdate,
  onSessionCleared,
  onPreferencesUpdate,
  onWorkspaceSettingsUpdate,
  onNavigateSection,
  onOpenDemoSeed,
  onExportMedicines,
  onExportSuppliers,
  onExportAuditLogs,
  onLogout,
  extractErrorMessage,
}: SettingsScreenProps) {
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  // Profile form state (draft overrides until saved)
  const [profileNameDraft, setProfileNameDraft] = useState<string | null>(null);
  const [profileEmailDraft, setProfileEmailDraft] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const profileName = profileNameDraft ?? session.user.name;
  const profileEmail = profileEmailDraft ?? session.user.email ?? "";

  // Password change state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // MFA self-management state
  const [mfaSetupData, setMfaSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [mfaEnrollCode, setMfaEnrollCode] = useState("");
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[] | null>(null);
  const [mfaActionMode, setMfaActionMode] = useState<"none" | "regenerate" | "disable">("none");
  const [mfaConfirmPassword, setMfaConfirmPassword] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);

  // Preferences form state
  const [prefsDraftState, setPrefsDraftState] = useState<UserPreferences | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const prefsDraft = prefsDraftState ?? userPreferences;

  // Workspace settings form state (Admin editable)
  const [workspaceDraftState, setWorkspaceDraftState] = useState<WorkspaceSettings | null>(null);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const workspaceDraft = workspaceDraftState ?? workspaceSettings;

  const mfaEnabled = Boolean(session.user.mfaEnabled);
  const recoveryCodesRemaining = session.user.recoveryCodesRemaining ?? 0;
  const mfaRequiredByPolicy = Boolean(
    session.user.mfaRequiredByPolicy ?? capabilities?.requirePrivilegedMfa,
  );

  const handleProfileSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingProfile(true);
    setNotice(null);
    try {
      const response = await apiFetch("/api/v1/auth/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          name: profileName.trim(),
          email: profileEmail.trim(),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: SettingsSession["user"];
        error?: unknown;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(extractErrorMessage(result, "Unable to update profile."));
      }
      onSessionUpdate({
        ...session,
        user: {
          ...session.user,
          ...result.data,
        },
      });
      setProfileNameDraft(null);
      setProfileEmailDraft(null);
      setNotice({ tone: "success", text: "Profile details updated." });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to update profile.",
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setNotice({ tone: "error", text: "New passwords do not match." });
      return;
    }
    setSavingPassword(true);
    try {
      const response = await apiFetch("/api/v1/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: unknown;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to change password."));
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onSessionCleared("Password changed. Sign in again with your new password.");
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to change password.",
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleStartMfaEnroll = async () => {
    setMfaLoading(true);
    setNotice(null);
    setMfaRecoveryCodes(null);
    setCopiedKey(false);
    try {
      const response = await apiFetch("/api/v1/auth/mfa/enroll/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { secret: string; otpauthUrl: string };
        error?: unknown;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(extractErrorMessage(result, "Unable to start two-factor authentication setup."));
      }
      setMfaSetupData(result.data);
      setMfaEnrollCode("");
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to start two-factor authentication setup.",
      });
    } finally {
      setMfaLoading(false);
    }
  };

  const handleConfirmMfaEnroll = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMfaLoading(true);
    setNotice(null);
    try {
      const response = await apiFetch("/api/v1/auth/mfa/enroll/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ code: mfaEnrollCode.trim() }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { mfaEnabled: boolean; recoveryCodes: string[]; recoveryCodesRemaining: number };
        error?: unknown;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(extractErrorMessage(result, "Invalid authenticator code."));
      }
      setMfaSetupData(null);
      setMfaEnrollCode("");
      setMfaRecoveryCodes(result.data.recoveryCodes);
      setCopiedRecovery(false);
      onSessionUpdate({
        ...session,
        user: {
          ...session.user,
          mfaEnabled: true,
          recoveryCodesRemaining: result.data.recoveryCodesRemaining,
        },
      });
      setNotice({
        tone: "success",
        text: "Two-factor authentication is now enabled. Save your one-time recovery codes below.",
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to enable two-factor authentication.",
      });
    } finally {
      setMfaLoading(false);
    }
  };

  const handleMfaPasswordAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mfaActionMode === "none") return;
    setMfaLoading(true);
    setNotice(null);
    const endpoint =
      mfaActionMode === "regenerate"
        ? "/api/v1/auth/mfa/recovery-codes/regenerate"
        : "/api/v1/auth/mfa/disable";
    try {
      const response = await apiFetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ currentPassword: mfaConfirmPassword }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { mfaEnabled?: boolean; recoveryCodes?: string[]; recoveryCodesRemaining?: number };
        error?: unknown;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(extractErrorMessage(result, "Unable to update two-factor authentication."));
      }

      setMfaConfirmPassword("");
      if (mfaActionMode === "regenerate") {
        setMfaRecoveryCodes(result.data.recoveryCodes ?? null);
        setCopiedRecovery(false);
        onSessionUpdate({
          ...session,
          user: {
            ...session.user,
            recoveryCodesRemaining: result.data.recoveryCodesRemaining ?? 10,
          },
        });
        setNotice({ tone: "success", text: "Generated 10 new recovery codes. Previous codes are now invalid." });
      } else {
        setMfaRecoveryCodes(null);
        onSessionUpdate({
          ...session,
          user: {
            ...session.user,
            mfaEnabled: false,
            recoveryCodesRemaining: 0,
          },
        });
        setNotice({ tone: "success", text: "Two-factor authentication has been disabled." });
      }
      setMfaActionMode("none");
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to update two-factor authentication.",
      });
    } finally {
      setMfaLoading(false);
    }
  };

  const handleRevokeAllSessions = async () => {
    setRevokingSessions(true);
    setNotice(null);
    try {
      const response = await apiFetch("/api/v1/auth/sessions/revoke-all", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { token?: string; user?: SettingsSession["user"] };
        error?: unknown;
      };
      if (!response.ok || !result.success || !result.data?.token) {
        throw new Error(extractErrorMessage(result, "Unable to revoke other sessions."));
      }
      onSessionUpdate({
        token: result.data.token,
        user: {
          ...session.user,
          ...(result.data.user ?? {}),
        },
      });
      setNotice({
        tone: "success",
        text: "All other active sessions and devices have been signed out.",
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to revoke other sessions.",
      });
    } finally {
      setRevokingSessions(false);
    }
  };

  const handleSavePreferences = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingPrefs(true);
    setNotice(null);
    try {
      const normalized: UserPreferences = {
        ...prefsDraft,
        defaultReorderLevel: Math.max(0, Math.round(Number(prefsDraft.defaultReorderLevel) || 0)),
      };
      const response = await apiFetch("/api/v1/auth/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ preferences: normalized }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: SettingsSession["user"];
        error?: unknown;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to save preferences."));
      }
      onPreferencesUpdate(normalized);
      onSessionUpdate({
        ...session,
        user: {
          ...session.user,
          ...(result.data ?? {}),
          preferences: normalized,
        },
      });
      setPrefsDraftState(null);
      setNotice({ tone: "success", text: "Personal preferences saved and applied." });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to save preferences.",
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleSaveWorkspaceSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManageUsers) return;
    setSavingWorkspace(true);
    setNotice(null);
    try {
      const response = await apiFetch("/api/v1/settings/workspace", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          pharmacyName: workspaceDraft.pharmacyName.trim(),
          expiryWarningDays: Number(workspaceDraft.expiryWarningDays),
          forecastWindowDays: Number(workspaceDraft.forecastWindowDays),
          forecastHorizonDays: Number(workspaceDraft.forecastHorizonDays),
          replenishmentWindowDays: Number(workspaceDraft.replenishmentWindowDays),
          replenishmentTargetDays: Number(workspaceDraft.replenishmentTargetDays),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { workspace?: WorkspaceSettings };
        error?: unknown;
      };
      if (!response.ok || !result.success || !result.data?.workspace) {
        throw new Error(extractErrorMessage(result, "Unable to save workspace settings."));
      }
      onWorkspaceSettingsUpdate(result.data.workspace);
      setWorkspaceDraftState(null);
      setNotice({
        tone: "success",
        text: "Workspace thresholds saved. Alerts, replenishment, and forecasts have been refreshed.",
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Unable to save workspace settings.",
      });
    } finally {
      setSavingWorkspace(false);
    }
  };

  const downloadRecoveryCodes = (codes: string[]) => {
    const body = [
      "PharmaSense Two-Factor Recovery Codes",
      `Account: ${session.user.email ?? session.user.name}`,
      `Generated: ${new Date().toISOString()}`,
      "",
      "Each code can be used once if you lose access to your authenticator app:",
      ...codes,
      "",
    ].join("\r\n");
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `pharmasense-recovery-codes-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const landingOptions = [
    { id: "all", label: "Overview" },
    { id: "section-alerts", label: "Alerts" },
    { id: "section-replenishment", label: "Replenishment Queue" },
    { id: "section-forecast", label: "Demand Forecast" },
    { id: "section-analytics", label: "ML & Analytics" },
    { id: "section-medicines", label: "Formulary Catalog" },
    { id: "section-categories", label: "Categories" },
    { id: "section-suppliers", label: "Suppliers" },
    { id: "section-purchases", label: "Purchase Orders" },
    { id: "section-batches", label: "Batches & Expiry" },
    { id: "section-transactions", label: "Stock Movements" },
    ...(canViewAudit ? [{ id: "section-audit", label: "Audit Trail" }] : []),
    ...(canManageUsers ? [{ id: "section-users", label: "User Management" }] : []),
    { id: "section-settings", label: "Settings" },
  ];

  const permissionItems = [
    { label: "Formulary catalog", allowed: true, mode: canWriteMedicines ? "Read & Write" : "Read-only" },
    { label: "Create purchase orders & add stock batches", allowed: canReceiveStock, mode: canReceiveStock ? "Allowed" : "Restricted" },
    { label: "Issue & adjust stock", allowed: canWriteStock, mode: canWriteStock ? "Allowed" : "Restricted" },
    { label: "Acknowledge inventory alerts", allowed: canAcknowledgeAlerts, mode: canAcknowledgeAlerts ? "Allowed" : "Restricted" },
    { label: "Manage suppliers", allowed: canManageSuppliers, mode: canManageSuppliers ? "Allowed" : "Read-only" },
    { label: "Approve or dismiss replenishment", allowed: canReviewReplenishment, mode: canReviewReplenishment ? "Allowed" : "Restricted" },
    { label: "Audit trail inspection", allowed: canViewAudit, mode: canViewAudit ? "Allowed" : "Restricted" },
    { label: "User & workspace administration", allowed: canManageUsers, mode: canManageUsers ? "Full Admin" : "Restricted" },
  ];

  const tabs: { id: SettingsTab; label: string }[] = [
    { id: "profile", label: "Profile & Role" },
    { id: "security", label: "Security & 2FA" },
    { id: "preferences", label: "Preferences" },
    { id: "system", label: "Workspace & System" },
  ];

  return (
    <section
      id="section-settings"
      aria-label="Account settings"
      className="space-y-5 mb-8"
    >
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 sm:px-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-sm font-bold text-white shadow-xs">
              {session.user.name
                .split(" ")
                .map((part) => part.charAt(0))
                .join("")
                .slice(0, 2)
                .toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                  Settings
                </h2>
                <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${roleMeta.tone}`}>
                  {session.user.role}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {session.user.name} · {session.user.email ?? "Signed-in account"}
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Settings categories"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => {
                  setNotice(null);
                  onTabChange(tab.id);
                }}
                className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === tab.id
                    ? "border-teal-700 bg-teal-700 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className={`mx-5 mt-4 sm:mx-6 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              notice.tone === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="!min-h-0 !px-2 !py-1 text-xs font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="p-5 sm:p-6">
          {activeTab === "profile" && (
            <div className="grid gap-6 lg:grid-cols-5">
              <form
                onSubmit={handleProfileSubmit}
                className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div>
                  <h3 className="text-base font-bold text-slate-900">Profile details</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Update your display name and email address used across audit trails and alerts.
                  </p>
                </div>

                <label className="block text-sm font-medium text-slate-700">
                  Full name
                  <input
                    value={profileName}
                    onChange={(event) => setProfileNameDraft(event.target.value)}
                    autoComplete="name"
                    required
                    maxLength={150}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                  />
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  Email address
                  <input
                    type="email"
                    value={profileEmail}
                    onChange={(event) => setProfileEmailDraft(event.target.value)}
                    autoComplete="email"
                    required
                    maxLength={254}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                  />
                </label>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-slate-600">Assigned role</span>
                  <span className="font-semibold text-teal-800">{session.user.role}</span>
                </div>

                <div className="flex justify-end pt-2 border-t border-slate-100">
                  <button
                    type="submit"
                    disabled={savingProfile || !profileName.trim() || !profileEmail.trim()}
                    className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {savingProfile ? "Saving..." : "Save profile"}
                  </button>
                </div>
              </form>

              <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Role &amp; permissions</h3>
                  <p className="text-xs text-slate-600 mt-1">{roleMeta.description}</p>
                </div>

                <div className="space-y-2">
                  {permissionItems.map((perm) => (
                    <div
                      key={perm.label}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <span className="text-slate-700 font-medium">{perm.label}</span>
                      <span
                        className={`rounded-md px-2 py-0.5 font-semibold ${
                          perm.allowed
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-slate-100 text-slate-500 border border-slate-200"
                        }`}
                      >
                        {perm.mode}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === "security" && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-2">
                <form
                  onSubmit={handlePasswordSubmit}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">Change password</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Minimum 12 characters. Changing your password revokes existing sessions.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPasswords((prev) => !prev)}
                      className="!min-h-0 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      {showPasswords ? "Hide" : "Show"}
                    </button>
                  </div>

                  <label className="block text-sm font-medium text-slate-700">
                    Current password
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      autoComplete="current-password"
                      required
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                    />
                  </label>

                  <div>
                    <label className="block text-sm font-medium text-slate-700">
                      New password
                      <input
                        type={showPasswords ? "text" : "password"}
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={100}
                        required
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                      />
                    </label>
                    <span className="mt-1 block text-[11px] text-slate-500">
                      {newPassword.length}/12 minimum characters
                    </span>
                  </div>

                  <label className="block text-sm font-medium text-slate-700">
                    Confirm new password
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={100}
                      required
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                    />
                  </label>

                  <div className="flex justify-end pt-2 border-t border-slate-100">
                    <button
                      type="submit"
                      disabled={savingPassword}
                      className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {savingPassword ? "Updating..." : "Update password"}
                    </button>
                  </div>
                </form>

                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        Two-factor authentication (2FA)
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Protect your account with TOTP authenticator codes and single-use recovery codes.
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        mfaEnabled
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-amber-200 bg-amber-50 text-amber-800"
                      }`}
                    >
                      {mfaEnabled ? "Enabled" : "Not enrolled"}
                    </span>
                  </div>

                  {!mfaEnabled && !mfaSetupData && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                      <p className="text-xs text-slate-600">
                        Use Google Authenticator, 1Password, Microsoft Authenticator, or any standard TOTP app to generate 6-digit verification codes.
                      </p>
                      <button
                        type="button"
                        disabled={mfaLoading}
                        onClick={() => void handleStartMfaEnroll()}
                        className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        {mfaLoading ? "Preparing setup..." : "Set up authenticator"}
                      </button>
                    </div>
                  )}

                  {!mfaEnabled && mfaSetupData && (
                    <form
                      onSubmit={handleConfirmMfaEnroll}
                      className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 space-y-3"
                    >
                      <p className="text-xs font-semibold text-slate-800">
                        1. Scan this QR code in your authenticator app:
                      </p>
                      <SettingsQrCanvas value={mfaSetupData.otpauthUrl} />
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            Manual setup key
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(mfaSetupData.secret);
                              setCopiedKey(true);
                            }}
                            className="!min-h-0 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {copiedKey ? "Copied" : "Copy key"}
                          </button>
                        </div>
                        <div
                          aria-label="Authenticator manual setup key"
                          className="break-all rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-teal-800"
                        >
                          {mfaSetupData.secret}
                        </div>
                      </div>
                      <label className="block text-xs font-semibold text-slate-700">
                        2. Enter the 6-digit code from your app:
                        <input
                          inputMode="numeric"
                          pattern="\d{6}"
                          maxLength={6}
                          value={mfaEnrollCode}
                          onChange={(event) => setMfaEnrollCode(event.target.value)}
                          placeholder="123456"
                          required
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-slate-900"
                        />
                      </label>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMfaSetupData(null);
                            setMfaEnrollCode("");
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={mfaLoading || mfaEnrollCode.trim().length !== 6}
                          className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                        >
                          {mfaLoading ? "Verifying..." : "Verify & enable 2FA"}
                        </button>
                      </div>
                    </form>
                  )}

                  {mfaEnabled && (
                    <div className="space-y-3">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-600">
                          Unused recovery codes remaining:
                        </span>
                        <strong className="font-mono text-sm text-slate-900">
                          {recoveryCodesRemaining} / 10
                        </strong>
                      </div>

                      {mfaActionMode === "none" ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setMfaConfirmPassword("");
                              setMfaActionMode("regenerate");
                            }}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            Regenerate recovery codes
                          </button>
                          <button
                            type="button"
                            disabled={mfaRequiredByPolicy}
                            title={
                              mfaRequiredByPolicy
                                ? "Two-factor authentication is enforced by server policy."
                                : undefined
                            }
                            onClick={() => {
                              setMfaConfirmPassword("");
                              setMfaActionMode("disable");
                            }}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Disable 2FA
                          </button>
                        </div>
                      ) : (
                        <form
                          onSubmit={handleMfaPasswordAction}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3"
                        >
                          <p className="text-xs font-semibold text-slate-800">
                            {mfaActionMode === "regenerate"
                              ? "Confirm your password to generate 10 fresh recovery codes:"
                              : "Confirm your password to disable two-factor authentication:"}
                          </p>
                          <input
                            type="password"
                            value={mfaConfirmPassword}
                            onChange={(event) => setMfaConfirmPassword(event.target.value)}
                            placeholder="Enter current password"
                            aria-label="Current password to confirm MFA change"
                            required
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setMfaActionMode("none");
                                setMfaConfirmPassword("");
                              }}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={mfaLoading}
                              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                                mfaActionMode === "disable"
                                  ? "bg-rose-600 hover:bg-rose-700"
                                  : "bg-teal-700 hover:bg-teal-800"
                              }`}
                            >
                              {mfaLoading
                                ? "Confirming..."
                                : mfaActionMode === "regenerate"
                                  ? "Generate new codes"
                                  : "Confirm disable 2FA"}
                            </button>
                          </div>
                        </form>
                      )}

                      {mfaRequiredByPolicy && (
                        <p className="text-[11px] text-slate-500">
                          Your environment enforces two-factor authentication for privileged roles.
                        </p>
                      )}
                    </div>
                  )}

                  {mfaRecoveryCodes && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-emerald-900">
                          Save these one-time recovery codes
                        </p>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(mfaRecoveryCodes.join("\n"));
                              setCopiedRecovery(true);
                            }}
                            className="!min-h-0 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            {copiedRecovery ? "Copied" : "Copy"}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadRecoveryCodes(mfaRecoveryCodes)}
                            className="!min-h-0 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            Download .txt
                          </button>
                        </div>
                      </div>
                      <div
                        aria-label="New two-factor recovery codes"
                        className="grid grid-cols-2 gap-1.5 rounded-lg border border-emerald-200 bg-white p-3 font-mono text-xs text-teal-800"
                      >
                        {mfaRecoveryCodes.map((code) => (
                          <span key={code}>{code}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Active sessions</h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Invalidate all previously issued tokens on other browsers or devices while keeping this session active.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={revokingSessions}
                    onClick={() => void handleRevokeAllSessions()}
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    {revokingSessions ? "Revoking..." : "Sign out all other devices"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onLogout()}
                    className="rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    Sign out this device
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "preferences" && (
            <form
              onSubmit={handleSavePreferences}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-5"
            >
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Personal workflow &amp; display preferences
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Customize how PharmaSense opens, displays tables, and pre-fills new medicine entries for your account.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-slate-700">
                  Default landing screen
                  <select
                    value={prefsDraft.defaultSection}
                    onChange={(event) =>
                      setPrefsDraftState({ ...prefsDraft, defaultSection: event.target.value })
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                  >
                    {landingOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  Table density
                  <select
                    value={prefsDraft.tableDensity}
                    onChange={(event) =>
                      setPrefsDraftState({
                        ...prefsDraft,
                        tableDensity: event.target.value === "compact" ? "compact" : "comfortable",
                      })
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                  >
                    <option value="comfortable">Comfortable (standard spacing)</option>
                    <option value="compact">Compact (high-density rows)</option>
                  </select>
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  Default unit for new medicines
                  <select
                    value={prefsDraft.defaultMedicineUnit}
                    onChange={(event) =>
                      setPrefsDraftState({ ...prefsDraft, defaultMedicineUnit: event.target.value })
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                  >
                    {MEDICINE_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm font-medium text-slate-700">
                  Default reorder level for new medicines
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={prefsDraft.defaultReorderLevel}
                    onChange={(event) =>
                      setPrefsDraftState({
                        ...prefsDraft,
                        defaultReorderLevel: Number(event.target.value),
                      })
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
                  />
                </label>
              </div>

              <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={prefsDraft.autoLookupOnScan}
                  onChange={(event) =>
                    setPrefsDraftState({ ...prefsDraft, autoLookupOnScan: event.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 accent-teal-600"
                />
                <span>
                  <span className="font-semibold text-slate-900">
                    Automatically look up scanned barcodes &amp; QR codes
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    When disabled, camera scans populate the manual lookup box so you can add a packaging hint first.
                  </span>
                </span>
              </label>

              <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPrefsDraftState({ ...DEFAULT_USER_PREFERENCES })}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Reset to defaults
                </button>
                <button
                  type="submit"
                  disabled={savingPrefs}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {savingPrefs ? "Saving..." : "Save preferences"}
                </button>
              </div>
            </form>
          )}

          {activeTab === "system" && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveWorkspaceSettings}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Pharmacy &amp; forecasting thresholds
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Controls workspace branding, expiry alert lookahead, demand baseline windows, and replenishment targets.
                    </p>
                  </div>
                  {!canManageUsers && (
                    <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                      Read-only (Admin only)
                    </span>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="block text-sm font-medium text-slate-700">
                    Workspace display name
                    <input
                      value={workspaceDraft.pharmacyName}
                      disabled={!canManageUsers}
                      maxLength={120}
                      required
                      onChange={(event) =>
                        setWorkspaceDraftState({ ...workspaceDraft, pharmacyName: event.target.value })
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </label>

                  <label className="block text-sm font-medium text-slate-700">
                    Expiry warning window (days)
                    <input
                      type="number"
                      min={7}
                      max={180}
                      disabled={!canManageUsers}
                      required
                      value={workspaceDraft.expiryWarningDays}
                      onChange={(event) =>
                        setWorkspaceDraftState({
                          ...workspaceDraft,
                          expiryWarningDays: Number(event.target.value),
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </label>

                  <label className="block text-sm font-medium text-slate-700">
                    Baseline forecast window (days)
                    <input
                      type="number"
                      min={1}
                      max={30}
                      disabled={!canManageUsers}
                      required
                      value={workspaceDraft.forecastWindowDays}
                      onChange={(event) =>
                        setWorkspaceDraftState({
                          ...workspaceDraft,
                          forecastWindowDays: Number(event.target.value),
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </label>

                  <label className="block text-sm font-medium text-slate-700">
                    Forecast horizon (days)
                    <input
                      type="number"
                      min={1}
                      max={30}
                      disabled={!canManageUsers}
                      required
                      value={workspaceDraft.forecastHorizonDays}
                      onChange={(event) =>
                        setWorkspaceDraftState({
                          ...workspaceDraft,
                          forecastHorizonDays: Number(event.target.value),
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </label>

                  <label className="block text-sm font-medium text-slate-700">
                    Replenishment lookback (days)
                    <input
                      type="number"
                      min={7}
                      max={90}
                      disabled={!canManageUsers}
                      required
                      value={workspaceDraft.replenishmentWindowDays}
                      onChange={(event) =>
                        setWorkspaceDraftState({
                          ...workspaceDraft,
                          replenishmentWindowDays: Number(event.target.value),
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </label>

                  <label className="block text-sm font-medium text-slate-700">
                    Replenishment target cover (days)
                    <input
                      type="number"
                      min={1}
                      max={60}
                      disabled={!canManageUsers}
                      required
                      value={workspaceDraft.replenishmentTargetDays}
                      onChange={(event) =>
                        setWorkspaceDraftState({
                          ...workspaceDraft,
                          replenishmentTargetDays: Number(event.target.value),
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </label>
                </div>

                {canManageUsers && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <span className="text-xs text-slate-500">
                      {workspaceSettings.updatedAt
                        ? `Last updated ${new Date(workspaceSettings.updatedAt).toLocaleString()}`
                        : "Using default thresholds"}
                    </span>
                    <button
                      type="submit"
                      disabled={savingWorkspace}
                      className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {savingWorkspace ? "Saving..." : "Save workspace settings"}
                    </button>
                  </div>
                )}
              </form>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Integrations &amp; security posture
                  </h3>
                  <div className="space-y-2 text-xs">
                    {[
                      {
                        label: "Database & API connection",
                        active: true,
                        status: "Connected",
                      },
                      {
                        label: "Privileged role 2FA enforcement",
                        active: Boolean(capabilities?.requirePrivilegedMfa),
                        status: capabilities?.requirePrivilegedMfa ? "Required" : "Optional",
                      },
                      {
                        label: "Onboarding & reset email (SendCorex)",
                        active: Boolean(capabilities?.emailConfigured),
                        status: capabilities?.emailConfigured ? "Configured" : "Not configured",
                      },
                      {
                        label: "AI barcode & QR lookup (OpenAI)",
                        active: Boolean(capabilities?.aiLookupConfigured),
                        status: capabilities?.aiLookupConfigured ? "Configured" : "openFDA fallback",
                      },
                      {
                        label: "LightGBM demand model",
                        active: mlAvailable,
                        status: mlAvailable ? "Ready" : "Unavailable",
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                      >
                        <span className="font-medium text-slate-700">{item.label}</span>
                        <span
                          className={`rounded-md border px-2 py-0.5 font-semibold ${
                            item.active
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-slate-200 bg-slate-100 text-slate-600"
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Exports &amp; administration shortcuts
                  </h3>
                  <p className="text-xs text-slate-600">
                    Download CSV snapshots or jump directly to governance tools.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onExportMedicines}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Export catalog CSV
                    </button>
                    <button
                      type="button"
                      onClick={onExportSuppliers}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Export suppliers CSV
                    </button>
                    {canViewAudit && onExportAuditLogs && (
                      <button
                        type="button"
                        onClick={onExportAuditLogs}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Export audit CSV
                      </button>
                    )}
                    {canViewAudit && (
                      <button
                        type="button"
                        onClick={() => onNavigateSection("section-audit")}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Open Audit Trail
                      </button>
                    )}
                    {canManageUsers && (
                      <>
                        <button
                          type="button"
                          onClick={() => onNavigateSection("section-users")}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Open User Management
                        </button>
                        <button
                          type="button"
                          onClick={onOpenDemoSeed}
                          className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                        >
                          Load demo workspace
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
