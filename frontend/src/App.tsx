import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";
import QRCode from "qrcode";
import { apiFetch, fetchAllPages, readAllPages } from "./api";
import { SettingsScreen } from "./SettingsScreen";
import {
  DEFAULT_USER_PREFERENCES,
  DEFAULT_WORKSPACE_SETTINGS,
  type SettingsSession,
  type SettingsTab,
  type SystemCapabilities,
  type UserPreferences,
  type WorkspaceSettings,
} from "./settingsTypes";
import "./App.css";

type Medicine = {
  id: number;
  genericName: string;
  brandName: string;
  categoryId: number;
  manufacturer: string | null;
  dosageForm: string | null;
  barcode: string | null;
  active: boolean;
  unit: string;
  reorderLevel: number;
  batches: { quantity: number; expiryDate: string }[];
};

type Category = { id: number; name: string; description: string | null };

type Supplier = {
  id: number;
  name: string;
  email?: string | null;
  contactInfo: string | null;
  _count?: { batches: number };
};

type Batch = {
  id: number;
  medicineId: number;
  supplierId: number;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: number;
  sellingPrice: number;
  medicine: { genericName: string; brandName: string };
  supplier: { name: string };
};

type Purchase = {
  id: number;
  status: "DRAFT" | "ORDERED" | "RECEIVED";
  notes?: string | null;
  createdAt: string;
  orderedAt?: string | null;
  receivedAt: string | null;
  supplier: {
    id?: number;
    name: string;
    email?: string | null;
    contactInfo?: string | null;
  };
  createdBy: { name: string };
  items: {
    id: number;
    medicineId?: number;
    batchNumber: string | null;
    mfgDate?: string | null;
    expiryDate?: string | null;
    quantity: number;
    purchasePrice?: number | null;
    sellingPrice?: number | null;
    medicine: { id?: number; genericName: string; brandName?: string; unit?: string };
  }[];
};

type StockTransaction = {
  id: number;
  type: "IN" | "OUT" | "ADJ";
  quantity: number;
  timestamp: string;
  notes: string | null;
  batch: { batchNumber: string; medicine: { genericName: string } };
  user: { name: string };
};

type InventoryAlert = {
  id: number;
  type: "OUT_OF_STOCK" | "LOW_STOCK" | "EXPIRED" | "EXPIRING_SOON";
  severity: "critical" | "warning";
  status: "OPEN" | "ACKNOWLEDGED";
  medicineId: number;
  batchId?: number;
  message: string;
  quantity: number;
  expiryDate?: string;
};

type ReportSummary = {
  medicineCount: number;
  supplierCount: number;
  batchCount: number;
  totalUnits: number;
  inventoryCost: number;
  issuedUnits: number;
  topIssuedMedicines: {
    medicineId: number;
    medicineName: string;
    quantityIssued: number;
  }[];
};

type AdminStatistics = {
  generatedAt: string;
  users: number;
  activeUsers: number;
  medicines: number;
  activeMedicines: number;
  suppliers: number;
  batches: number;
  transactions: number;
  alerts: number;
  openAlerts: number;
  purchases: number;
  replenishmentReviews: number;
  last30Days: {
    transactionCount: number;
    unitsReceived: number;
    unitsIssued: number;
    adjustedUnits: number;
  };
};

type ReplenishmentRecommendation = {
  medicineId: number;
  medicineName: string;
  currentUnits: number;
  reorderLevel: number;
  averageDailyDemand: number;
  mlPredictedDailyDemand?: number | null;
  mlRecommendedUnits?: number | null;
  targetDays: number;
  targetStock: number;
  recommendedUnits: number;
  status: "REPLENISH" | "NO_ACTION";
  explanation: string;
  review?: {
    decision: Exclude<ReplenishmentDecision, "PENDING">;
    notes: string | null;
    reviewedAt: string;
    reviewer: { id: number; name: string };
  } | null;
};

type ReplenishmentDecision = "PENDING" | "APPROVED" | "DISMISSED";

type ForecastRisk = {
  medicineId: number;
  medicineName: string;
  currentStock: number;
  reorderLevel: number;
  predictedDailyDemand: number;
  coverDays: number | null;
  projectedStockAfter7Days: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "INSUFFICIENT_DATA";
  monitoringStatus?: "OK" | "WATCH" | "INSUFFICIENT_DATA";
  message: string;
};

type ForecastBaseline = {
  medicineId: number;
  medicineName: string;
  model: string;
  window: number;
  horizon: number;
  forecast: {
    date: string;
    predictedQuantity: number;
  }[];
  evaluation: {
    mae: number | null;
    observations: number;
    readiness: {
      totalDays: number;
      daysWithDemand: number;
      zeroDemandDays: number;
      observationRate: number;
      status: "READY_FOR_BASELINE" | "INSUFFICIENT_HISTORY";
    };
  };
};

type ForecastMlData = {
  available: boolean;
  metrics?: {
    model: string;
    dataset: string;
    data_source: string;
    metrics: {
      mae: number;
      rmse: number;
      baseline_naive_mae: number;
      baseline_moving_average_7_mae?: number;
      train_rows: number;
      test_rows: number;
      top_feature_importance: { feature: string; importance: number }[];
    };
    model_selection?: {
      selected_model: string;
      best_benchmark_model: string;
      deployable_model: string;
      comparison: {
        model: string;
        deployable: boolean;
        mean_mae: number;
        mean_rmse: number;
      }[];
    };
    data_profile?: {
      rows: number;
      medicines: number;
      unique_days: number;
      date_from: string;
      date_to: string;
    };
    feature_names: string[];
    notes: string[];
  } | null;
  replenishmentExample?: {
    status: string;
    recommended_units: number;
    projected_need: number;
    target_cover: number;
    current_stock: number;
  } | null;
};

type LightGbmPrediction = {
  model: string;
  trainingDataSource: "synthetic" | "operational";
  trainedAt: string;
  inferenceDataSource: string;
  horizonDays?: number;
  forecasts: {
    medicineId: number;
    medicineName: string;
    forecastDate: string;
    predictedQuantity: number | null;
    predictedAverageDailyDemand?: number | null;
    horizonForecast?: {
      date: string;
      predictedQuantity: number;
    }[];
    status: "READY" | "INSUFFICIENT_HISTORY";
    historyDays: number;
    demandDays: number;
  }[];
};

type AuditLog = {
  id: number;
  action: string;
  entity: string;
  entityId: number | null;
  details: string | null;
  createdAt: string;
  user: { name: string; role: { name: string } };
};

type ManagedUser = {
  id: number;
  name: string;
  email: string;
  active: boolean;
  mfaEnabled: boolean;
  role: { id: number; name: string };
};

type ManagedRole = { id: number; name: string };

type MedicineForm = {
  genericName: string;
  brandName: string;
  categoryId: string;
  manufacturer: string;
  dosageForm: string;
  barcode: string;
  active: boolean;
  unit: string;
  reorderLevel: string;
};

type SupplierForm = {
  name: string;
  email: string;
  contactInfo: string;
};

type CategoryForm = {
  name: string;
  description: string;
};

type UserForm = {
  name: string;
  email: string;
  password: string;
  roleId: string;
  active: boolean;
};

type BatchForm = {
  medicineId: string;
  supplierId: string;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  quantity: string;
  purchasePrice: string;
  sellingPrice: string;
};

type PurchaseLineForm = {
  medicineId: string;
  quantity: string;
};

type PurchaseForm = {
  supplierId: string;
  supplierEmail: string;
  items: PurchaseLineForm[];
  notes: string;
};

function emptyPurchaseLine(medicineId = ""): PurchaseLineForm {
  return {
    medicineId,
    quantity: "1",
  };
}

type ReceiveOrderLineForm = {
  purchaseItemId: number;
  medicineId: number;
  medicineLabel: string;
  orderedQuantity: number;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  quantity: string;
  purchasePrice: string;
  sellingPrice: string;
};

type ReceiveOrderForm = {
  purchaseId: number;
  supplierName: string;
  notes: string;
  items: ReceiveOrderLineForm[];
};

function getSupplierEmail(
  supplier?: { email?: string | null; contactInfo?: string | null } | null,
): string {
  if (!supplier) return "";
  const direct = supplier.email?.trim();
  if (direct && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(direct)) {
    return direct;
  }
  const match = supplier.contactInfo?.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0] : "";
}

type StockForm = {
  batchId: string;
  type: "OUT" | "ADJ";
  quantity: string;
  notes: string;
};

type Session = SettingsSession;

type MfaFlow =
  | { stage: "verify"; challengeToken: string }
  | { stage: "setup"; challengeToken: string; secret: string; otpauthUrl: string }
  | { stage: "recovery"; session: Session; recoveryCodes: string[] };

type MedicineScanLookupResult = {
  scannedCode: string;
  parsed: {
    rawCode: string;
    format: string;
    resolvedUrl?: string | null;
    normalizedBarcode: string | null;
    batchNumber: string | null;
    expiryDate: string | null;
    serialNumber: string | null;
    structuredFields: Record<string, string>;
  };
  inventoryMatch: {
    id: number;
    genericName: string;
    brandName: string;
    manufacturer: string | null;
    dosageForm: string | null;
    barcode: string | null;
    unit: string;
    reorderLevel: number;
    active: boolean;
    categoryId: number;
    categoryName: string | null;
    totalStock: number;
    activeBatchCount: number;
    nextExpiryDate: string | null;
  } | null;
  openFdaMatch: {
    brandName: string | null;
    genericName: string | null;
    labelerName: string | null;
    dosageForm: string | null;
    productNdc: string | null;
    activeIngredients: string[];
    pharmClass: string[];
  } | null;
  aiLookup: {
    configured: boolean;
    model: string | null;
    status: "ok" | "not_configured" | "error";
    error?: string;
    details: {
      identified: boolean;
      confidence: "high" | "medium" | "low";
      genericName: string | null;
      brandName: string | null;
      manufacturer: string | null;
      dosageForm: string | null;
      unit: string | null;
      suggestedCategory: string | null;
      therapeuticClass: string | null;
      activeIngredients: string[];
      indications: string[];
      usageNotes: string | null;
      warnings: string[];
      storageConditions: string | null;
      identificationBasis: string;
      disclaimer: string;
    } | null;
  };
};

function MfaQrCode({ value }: { value: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let active = true;
    QRCode.toCanvas(canvas, value, {
      width: 208,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#123f3b", light: "#ffffff" },
    }).catch(() => {
      if (active) setError("The QR code could not be generated. Use the manual setup key below.");
    });

    return () => {
      active = false;
    };
  }, [value]);

  if (error) {
    return <p role="alert" className="mfa-qr-error">{error}</p>;
  }

  return (
    <div className="mfa-qr-frame">
      <canvas ref={canvasRef} aria-label="Authenticator QR code" />
    </div>
  );
}

function BarcodeScanner({
  onDetected,
  onClose,
  embedded = false,
}: {
  onDetected: (value: string) => void;
  onClose: () => void;
  embedded?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const onDetectedRef = useRef(onDetected);
  const detectedRef = useRef(false);
  const [error, setError] = useState("");

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const reader = new BrowserMultiFormatReader();
    let active = true;

    reader
      .decodeFromVideoDevice(undefined, video, (result) => {
        if (active && result && !detectedRef.current) {
          const value = result.getText().trim();
          if (value) {
            detectedRef.current = true;
            onDetectedRef.current(value);
          }
        }
      })
      .then((controls) => {
        if (active) {
          controlsRef.current = controls;
        } else {
          controls.stop();
        }
      })
      .catch(() => {
        if (active) {
          setError("Camera access was unavailable. Allow camera access or enter the code manually.");
        }
      });

    return () => {
      active = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, []);

  const content = (
    <>
      {!embedded && (
        <div className="barcode-scanner-header">
          <div>
            <p className="auth-eyebrow">Medicine identification</p>
            <h3 id="barcode-scanner-title">Scan barcode or QR code</h3>
          </div>
          <button type="button" onClick={onClose} className="barcode-scanner-close">Close</button>
        </div>
      )}
      <div className="barcode-scanner-viewport">
        <video ref={videoRef} muted playsInline autoPlay aria-label="Barcode scanner camera" />
        <span className="barcode-scanner-target" aria-hidden="true" />
      </div>
      {error ? (
        <div className="barcode-scanner-error" role="alert">
          <strong>Camera unavailable</strong>
          <span>{error}</span>
          <span>Allow camera access in your browser settings, or enter the code manually below.</span>
        </div>
      ) : (
        <div className="barcode-scanner-help">
          <strong>How to scan</strong>
          <span>Hold the barcode or QR code inside the frame. Keep it steady and well lit.</span>
          <span>After a successful scan, PharmaSense identifies matching catalog and reference details.</span>
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div className="space-y-3">{content}</div>;
  }

  return (
    <div className="barcode-scanner-panel" role="dialog" aria-modal="true" aria-labelledby="barcode-scanner-title">
      {content}
    </div>
  );
}

type ApiErrorPayload = {
  code?: string;
  message?: string;
  details?: unknown[];
};

function isExpiryDatePast(expiryDate: string, now = new Date()) {
  return expiryDate.slice(0, 10) < now.toISOString().slice(0, 10);
}

function availableMedicineUnits(medicine: Medicine, now = new Date()) {
  return medicine.batches.reduce(
    (total, batch) => total + (isExpiryDatePast(batch.expiryDate, now) ? 0 : batch.quantity),
    0,
  );
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") {
    return fallback;
  }

  const candidate = payload as {
    error?: string | ApiErrorPayload;
  };

  if (typeof candidate.error === "string") {
    return candidate.error;
  }

  if (candidate.error && typeof candidate.error === "object") {
    const message = (candidate.error as ApiErrorPayload).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return message;
    }
  }

  return fallback;
}

async function fetchUserAdministration(token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  const [usersResponse, rolesResponse] = await Promise.all([
    apiFetch("/api/v1/users", { headers }),
    apiFetch("/api/v1/users/roles", { headers }),
  ]);
  const usersResult = (await usersResponse.json()) as {
    success?: boolean;
    data?: ManagedUser[];
    error?: string | ApiErrorPayload;
  };
  const rolesResult = (await rolesResponse.json()) as {
    success?: boolean;
    data?: ManagedRole[];
    error?: string | ApiErrorPayload;
  };
  if (
    !usersResponse.ok ||
    !rolesResponse.ok ||
    !usersResult.success ||
    !rolesResult.success
  ) {
    throw new Error(
      extractErrorMessage(
        usersResult.error ?? rolesResult.error,
        "Unable to load user administration.",
      ),
    );
  }
  return { users: usersResult.data ?? [], roles: rolesResult.data ?? [] };
}

function isJwtExpired(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === "number" && Date.now() >= payload.exp * 1000;
  } catch {
    return false;
  }
}

function readStoredSession(): Session | null {
  try {
    const storedSession = localStorage.getItem("pharmasense-session");
    if (!storedSession) return null;

    const parsed = JSON.parse(storedSession) as Partial<Session>;
    if (
      typeof parsed.token !== "string" ||
      typeof parsed.user?.name !== "string" ||
      typeof parsed.user?.role !== "string" ||
      isJwtExpired(parsed.token)
    ) {
      localStorage.removeItem("pharmasense-session");
      return null;
    }

    return parsed as Session;
  } catch {
    localStorage.removeItem("pharmasense-session");
    return null;
  }
}

function isSectionAllowedForRole(sectionId: string, role: string): boolean {
  if (!sectionId) return false;
  if (sectionId === "section-users") return role === "Admin";
  if (sectionId === "section-audit") return role === "Admin" || role === "Inventory Manager";
  return true;
}

function readStoredPreferences(session: Session | null): UserPreferences {
  const fromSession = session?.user?.preferences;
  try {
    const raw = localStorage.getItem("pharmasense-preferences");
    const parsed = raw ? (JSON.parse(raw) as Partial<UserPreferences>) : {};
    return {
      ...DEFAULT_USER_PREFERENCES,
      ...parsed,
      ...(fromSession ?? {}),
    };
  } catch {
    return {
      ...DEFAULT_USER_PREFERENCES,
      ...(fromSession ?? {}),
    };
  }
}

type DonutSegment = {
  label: string;
  value: number;
  color: string;
};

/**
 * Compact SVG ring donut chart with proportional segment strokes and legend.
 */
function DonutRing({
  segments,
  centerValue,
  centerLabel,
}: {
  segments: DonutSegment[];
  centerValue: string;
  centerLabel: string;
}) {
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, seg) => sum + Math.max(0, seg.value), 0);
  const activeSegment = segments.find((seg) => seg.label === activeLabel) ?? null;
  const displayValue = activeSegment ? `${activeSegment.value}` : centerValue;
  const displaySub = activeSegment
    ? `${total > 0 ? Math.round((activeSegment.value / total) * 100) : 0}%`
    : centerLabel;
  let cumulative = 0;

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
      <svg
        viewBox="0 0 100 100"
        className="w-24 h-24 shrink-0 self-center sm:self-auto"
        role="img"
        aria-label={`${centerLabel}: ${centerValue}`}
      >
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="12"
        />
        {total > 0 &&
          segments
            .filter((seg) => seg.value > 0)
            .map((seg) => {
              const fraction = seg.value / total;
              const segLen = fraction * circumference;
              const offset = -cumulative * circumference;
              cumulative += fraction;
              const dimmed = activeLabel !== null && activeLabel !== seg.label;
              return (
                <circle
                  key={seg.label}
                  cx="50"
                  cy="50"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={activeLabel === seg.label ? "14" : "12"}
                  strokeDasharray={`${segLen} ${circumference}`}
                  strokeDashoffset={offset}
                  transform="rotate(-90 50 50)"
                  style={{
                    opacity: dimmed ? 0.35 : 1,
                    transition: "opacity 140ms ease, stroke-width 140ms ease",
                    cursor: "pointer",
                  }}
                  onMouseEnter={() => setActiveLabel(seg.label)}
                  onMouseLeave={() => setActiveLabel(null)}
                  onClick={() =>
                    setActiveLabel((prev) => (prev === seg.label ? null : seg.label))
                  }
                />
              );
            })}
        <text
          x="50"
          y="48"
          textAnchor="middle"
          className="fill-slate-900 font-bold"
          style={{ fontSize: "16px", fontVariantNumeric: "tabular-nums" }}
        >
          {displayValue}
        </text>
        <text
          x="50"
          y="62"
          textAnchor="middle"
          className="fill-slate-500 uppercase"
          style={{ fontSize: "7.5px", letterSpacing: "0.08em" }}
        >
          {displaySub}
        </text>
      </svg>

      <div className="flex-1 min-w-0 space-y-1.5">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
          const isFocused = activeLabel === seg.label;
          return (
            <button
              key={seg.label}
              type="button"
              onMouseEnter={() => setActiveLabel(seg.label)}
              onMouseLeave={() => setActiveLabel(null)}
              onClick={() =>
                setActiveLabel((prev) => (prev === seg.label ? null : seg.label))
              }
              className={`!min-h-0 !p-1 w-full flex items-center justify-between gap-2 rounded-md text-xs transition ${
                isFocused ? "bg-slate-100" : "hover:bg-slate-50"
              }`}
            >
              <span className="flex items-center gap-2 text-slate-600 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate font-medium">{seg.label}</span>
              </span>
              <span className="tabular-nums text-slate-800 font-semibold shrink-0">
                {seg.value} <span className="text-slate-400 font-normal">({pct}%)</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Dual-series SVG trajectory chart comparing LightGBM predictions against 7-day moving average baseline.
 */
function ForecastTrajectoryChart({
  points,
}: {
  points: { dateLabel: string; ml?: number; baseline: number }[];
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  if (points.length === 0) return null;

  const width = 620;
  const height = 190;
  const padLeft = 40;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const allValues = points.flatMap((p) =>
    p.ml != null ? [p.baseline, p.ml] : [p.baseline],
  );
  const maxVal = Math.max(1, ...allValues) * 1.15;

  const xForIndex = (idx: number) =>
    points.length === 1
      ? padLeft + innerW / 2
      : padLeft + (idx / (points.length - 1)) * innerW;
  const yForValue = (val: number) =>
    padTop + innerH - Math.min(1, Math.max(0, val / maxVal)) * innerH;

  const baselineCoords = points.map((p, i) => ({ x: xForIndex(i), y: yForValue(p.baseline), v: p.baseline }));
  const baselinePath = baselineCoords
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const baselineArea =
    baselineCoords.length > 1
      ? `${baselinePath} L${baselineCoords[baselineCoords.length - 1].x.toFixed(1)},${(padTop + innerH).toFixed(1)} L${baselineCoords[0].x.toFixed(1)},${(padTop + innerH).toFixed(1)} Z`
      : "";

  const mlCoords = points
    .map((p, i) => (p.ml != null ? { x: xForIndex(i), y: yForValue(p.ml), v: p.ml } : null))
    .filter((pt): pt is { x: number; y: number; v: number } => pt !== null);
  const mlPath = mlCoords
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");

  const ticks = [0, 0.5, 1].map((frac) => ({
    val: (maxVal * frac).toFixed(1),
    y: padTop + innerH - frac * innerH,
  }));
  const inspected = activeIndex != null ? points[activeIndex] ?? null : null;

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-700">Demand Horizon Trajectory</span>
          {inspected && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums">
              <span>{inspected.dateLabel}</span>
              <span className="text-slate-300">·</span>
              {inspected.ml != null && (
                <span className="text-indigo-700">ML {inspected.ml.toFixed(2)}</span>
              )}
              <span className="text-teal-700">Base {inspected.baseline.toFixed(2)}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {mlCoords.length > 0 && (
            <span className="flex items-center gap-1.5 text-indigo-700 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600" />
              LightGBM ML
            </span>
          )}
          <span className="flex items-center gap-1.5 text-teal-700 font-medium">
            <span className="w-2.5 h-2.5 rounded-full bg-teal-600" />
            Moving Avg Baseline
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block overflow-visible"
        role="img"
        aria-label="Forecast comparison chart showing LightGBM ML vs moving average baseline"
        onMouseLeave={() => setActiveIndex(null)}
      >
        {ticks.map((t) => (
          <g key={t.val}>
            <line
              x1={padLeft}
              y1={t.y}
              x2={width - padRight}
              y2={t.y}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text
              x={padLeft - 6}
              y={t.y + 3.5}
              textAnchor="end"
              className="fill-slate-400"
              style={{ fontSize: "10px", fontVariantNumeric: "tabular-nums" }}
            >
              {t.val}
            </text>
          </g>
        ))}

        {activeIndex != null && baselineCoords[activeIndex] && (
          <line
            x1={baselineCoords[activeIndex].x}
            y1={padTop}
            x2={baselineCoords[activeIndex].x}
            y2={padTop + innerH}
            stroke="#94a3b8"
            strokeDasharray="2 2"
          />
        )}

        {baselineArea && (
          <path d={baselineArea} fill="rgba(15, 118, 110, 0.08)" />
        )}
        {baselineCoords.length > 1 && (
          <path
            d={baselinePath}
            fill="none"
            stroke="#0f766e"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {mlCoords.length > 1 && (
          <path
            d={mlPath}
            fill="none"
            stroke="#4f46e5"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {baselineCoords.map((pt, i) => (
          <circle
            key={`base-${i}`}
            cx={pt.x}
            cy={pt.y}
            r={activeIndex === i ? "5" : "3.5"}
            fill="#ffffff"
            stroke="#0f766e"
            strokeWidth="2"
          />
        ))}
        {mlCoords.map((pt, i) => (
          <circle
            key={`ml-${i}`}
            cx={pt.x}
            cy={pt.y}
            r={activeIndex === i ? "5.5" : "4"}
            fill="#4f46e5"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        ))}
        {baselineCoords.map((pt, i) => (
          <circle
            key={`hit-${i}`}
            cx={pt.x}
            cy={pt.y}
            r="16"
            fill="transparent"
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setActiveIndex(i)}
            onClick={() => setActiveIndex((prev) => (prev === i ? null : i))}
          />
        ))}

        {points.map((pt, i) => {
          const showLabel =
            points.length <= 8 ||
            i === 0 ||
            i === points.length - 1 ||
            i % Math.ceil(points.length / 6) === 0;
          if (!showLabel) return null;
          return (
            <text
              key={`lbl-${pt.dateLabel}-${i}`}
              x={xForIndex(i)}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-500"
              style={{ fontSize: "10px", fontVariantNumeric: "tabular-nums" }}
            >
              {pt.dateLabel}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

const roleThemeMap: Record<
  string,
  { tone: string; accent: string; description: string; workspace: string; priorities: string[]; accessLabel: string }
> = {
  Admin: {
    tone: "bg-emerald-50 text-emerald-700 border-emerald-200",
    accent: "text-emerald-700",
    description:
      "Full operational control across inventory, purchase orders, user access, and ML governance.",
    workspace: "Administration and operational oversight",
    priorities: ["Approve replenishment reviews", "Manage purchase orders & users", "Monitor inventory & ML integrity"],
    accessLabel: "Full System & ML Admin",
  },
  Pharmacist: {
    tone: "bg-sky-50 text-sky-700 border-sky-200",
    accent: "text-sky-700",
    description:
      "Medication and stock management with dispensing, batch & purchase order receiving, and replenishment review controls.",
    workspace: "Medication and dispensing operations",
    priorities: ["Maintain medicine records", "Create purchase orders & add batches", "Review demand risk before issuing"],
    accessLabel: "Clinical & Dispensing Read/Write",
  },
  "Inventory Manager": {
    tone: "bg-violet-50 text-violet-700 border-violet-200",
    accent: "text-violet-700",
    description:
      "Supplier, purchase order, batch, audit trail, and stock integrity oversight for the supply chain.",
    workspace: "Supply chain and stock integrity",
    priorities: ["Manage suppliers & purchase orders", "Add batches and reconcile stock", "Review audit history"],
    accessLabel: "Supply Chain & Audit Read/Write",
  },
  Staff: {
    tone: "bg-amber-50 text-amber-700 border-amber-200",
    accent: "text-amber-700",
    description:
      "Daily floor access to issue stock, adjust counts, and acknowledge alerts (cannot create purchase orders or add batches).",
    workspace: "Daily stock movement",
    priorities: ["Issue and adjust stock", "Monitor alerts and coverage", "Escalate replenishment needs"],
    accessLabel: "Stock Issue & Alerts Only",
  },
  Management: {
    tone: "bg-sky-50 text-sky-700 border-sky-200",
    accent: "text-sky-700",
    description:
      "Read-only executive visibility into inventory health, purchase orders, demand forecasts, and replenishment reviews.",
    workspace: "Management reporting and oversight",
    priorities: ["Review inventory health", "Monitor demand risk", "Track approved replenishment reviews"],
    accessLabel: "Read-Only Reporting",
  },
};

function NavIcon({ id }: { id: string }) {
  const cls = "w-4 h-4 shrink-0";
  switch (id) {
    case "all":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case "section-alerts":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
      );
    case "section-replenishment":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
          <line x1="12" y1="22.08" x2="12" y2="12" />
        </svg>
      );
    case "section-forecast":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      );
    case "section-analytics":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="18" y1="20" x2="18" y2="10" />
          <line x1="12" y1="20" x2="12" y2="4" />
          <line x1="6" y1="20" x2="6" y2="14" />
        </svg>
      );
    case "section-medicines":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" />
          <path d="m8.5 8.5 7 7" />
        </svg>
      );
    case "section-categories":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
          <line x1="7" y1="7" x2="7.01" y2="7" />
        </svg>
      );
    case "section-suppliers":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="1" y="3" width="15" height="13" rx="1.5" />
          <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
          <circle cx="5.5" cy="18.5" r="2.5" />
          <circle cx="18.5" cy="18.5" r="2.5" />
        </svg>
      );
    case "section-purchases":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
        </svg>
      );
    case "section-batches":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      );
    case "section-transactions":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="17 1 21 5 17 9" />
          <path d="M3 11V9a4 4 0 0 1 4-4h14" />
          <polyline points="7 23 3 19 7 15" />
          <path d="M21 13v2a4 4 0 0 1-4 4H3" />
        </svg>
      );
    case "section-audit":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      );
    case "section-users":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "section-settings":
      return (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    default:
      return null;
  }
}

function App() {
  const [session, setSession] = useState<Session | null>(readStoredSession);
  const [resetToken, setResetToken] = useState<string | null>(() => {
    const token = new URLSearchParams(window.location.search).get("resetToken")?.trim();
    return token ? token : null;
  });
  const [resetPasswordForm, setResetPasswordForm] = useState({
    newPassword: "",
    confirmPassword: "",
  });
  const [forgotPasswordMode, setForgotPasswordMode] = useState(false);
  const [forgotPasswordEmail, setForgotPasswordEmail] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [mfaFlow, setMfaFlow] = useState<MfaFlow | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [recoveryCodesSaved, setRecoveryCodesSaved] = useState(false);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [alerts, setAlerts] = useState<InventoryAlert[]>([]);
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<"all" | "critical" | "warning">("all");
  const [batchExpiryFilter, setBatchExpiryFilter] = useState<"all" | "attention">("all");
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [adminStatistics, setAdminStatistics] = useState<AdminStatistics | null>(null);
  const [forecastRisk, setForecastRisk] = useState<ForecastRisk[]>([]);
  const [forecastBaseline, setForecastBaseline] =
    useState<ForecastBaseline | null>(null);
  const [selectedForecastMedicineId, setSelectedForecastMedicineId] = useState<
    number | null
  >(null);
  const [forecastMl, setForecastMl] = useState<ForecastMlData | null>(null);
  const [lightGbmPrediction, setLightGbmPrediction] =
    useState<LightGbmPrediction | null>(null);
  const [retrainingMl, setRetrainingMl] = useState(false);
  const [mlRetrainMessage, setMlRetrainMessage] = useState("");
  const [showAllForecastRisk, setShowAllForecastRisk] = useState(false);
  const [replenishment, setReplenishment] = useState<
    ReplenishmentRecommendation[]
  >([]);
  const [savingReplenishmentDecision, setSavingReplenishmentDecision] =
    useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditSearch, setAuditSearch] = useState("");
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [managedRoles, setManagedRoles] = useState<ManagedRole[]>([]);
  const [loading, setLoading] = useState(() => session !== null);
  const [error, setError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [medicineSearch, setMedicineSearch] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [scanLookupLoading, setScanLookupLoading] = useState(false);
  const [scanLookupError, setScanLookupError] = useState("");
  const [scanManualCode, setScanManualCode] = useState("");
  const [scanHint, setScanHint] = useState("");
  const [scanResult, setScanResult] = useState<MedicineScanLookupResult | null>(null);
  const [formScanNotice, setFormScanNotice] = useState("");
  const [editingMedicine, setEditingMedicine] = useState<Medicine | null>(null);
  const medicineNameInputRef = useRef<HTMLInputElement>(null);
  const medicineReturnFocusRef = useRef<HTMLElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [supplierFormOpen, setSupplierFormOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supplierForm, setSupplierForm] = useState<SupplierForm>({
    name: "",
    email: "",
    contactInfo: "",
  });
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryForm, setCategoryForm] = useState<CategoryForm>({
    name: "",
    description: "",
  });
  const [userFormOpen, setUserFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [showTemporaryPassword, setShowTemporaryPassword] = useState(false);
  const [userActionNotice, setUserActionNotice] = useState<{
    tone: "success" | "warning" | "error";
    message: string;
  } | null>(null);
  const [userForm, setUserForm] = useState<UserForm>({
    name: "",
    email: "",
    password: "",
    roleId: "",
    active: true,
  });
  const [userPreferences, setUserPreferences] = useState<UserPreferences>(() =>
    readStoredPreferences(readStoredSession()),
  );
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings>(
    DEFAULT_WORKSPACE_SETTINGS,
  );
  const [systemCapabilities, setSystemCapabilities] =
    useState<SystemCapabilities | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("profile");
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [reloadCounter, setReloadCounter] = useState(0);
  const [demoSeedOpen, setDemoSeedOpen] = useState(false);
  const [demoSeedIncludeRoles, setDemoSeedIncludeRoles] = useState(true);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [demoSeedError, setDemoSeedError] = useState("");
  const [demoCredentialsCopied, setDemoCredentialsCopied] = useState(false);
  const [demoSeedResult, setDemoSeedResult] = useState<{
    categoriesSeeded: number;
    suppliersSeeded: number;
    medicinesSeeded: number;
    batchesSeeded: number;
    transactionsCreated: number;
    alertsActive: number;
    demoAccounts: Array<{
      name: string;
      email: string;
      role: string;
      temporaryPassword: string | null;
      status: "created" | "already_exists";
    }>;
  } | null>(null);
  const [activeNavTab, setActiveNavTab] = useState<string>("all");
  const topCatalogSearchRef = useRef<HTMLInputElement>(null);
  const sidebarNavRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const activeButton = sidebarNavRef.current?.querySelector(".sidebar-nav-item.active");
    if (activeButton && typeof (activeButton as HTMLElement).scrollIntoView === "function") {
      (activeButton as HTMLElement).scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
    }
  }, [activeNavTab]);

  useEffect(() => {
    const handleGlobalShortcuts = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        topCatalogSearchRef.current?.focus();
        topCatalogSearchRef.current?.select();
      } else if (key === "b" && session) {
        event.preventDefault();
        setScanLookupError("");
        setScanResult(null);
        setScanManualCode("");
        setScanHint("");
        setBarcodeScannerOpen(true);
      }
    };
    window.addEventListener("keydown", handleGlobalShortcuts);
    return () => window.removeEventListener("keydown", handleGlobalShortcuts);
  }, [session]);

  const openBarcodeScanner = () => {
    setScanLookupError("");
    setScanResult(null);
    setScanManualCode("");
    setScanHint("");
    setBarcodeScannerOpen(true);
  };

  const closeBarcodeScanner = () => {
    setBarcodeScannerOpen(false);
    setScanLookupError("");
    setScanLookupLoading(false);
  };

  const requestScanLookup = async (code: string, hint?: string) => {
    if (!session) return null;
    const response = await apiFetch("/api/v1/medicines/scan-lookup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({
        code: code.trim(),
        ...(hint?.trim() ? { hint: hint.trim() } : {}),
      }),
    });
    const payload = (await response.json()) as {
      success?: boolean;
      data?: MedicineScanLookupResult;
      error?: string | ApiErrorPayload;
    };
    if (!response.ok || !payload.success || !payload.data) {
      throw new Error(extractErrorMessage(payload, "Unable to identify scanned barcode or QR code."));
    }
    return payload.data;
  };

  const handleGlobalScanLookup = async (code: string, hint?: string) => {
    const cleaned = code.trim();
    if (!cleaned || scanLookupLoading) return;
    setScanManualCode(cleaned);
    setScanLookupLoading(true);
    setScanLookupError("");
    try {
      const data = await requestScanLookup(cleaned, hint);
      if (data) setScanResult(data);
    } catch (requestError) {
      setScanLookupError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to identify scanned barcode or QR code.",
      );
    } finally {
      setScanLookupLoading(false);
    }
  };

  const findCategoryIdByName = (suggestedCategory: string | null | undefined) => {
    if (!suggestedCategory) return "";
    const target = suggestedCategory.trim().toLowerCase();
    const exact = categories.find((cat) => cat.name.trim().toLowerCase() === target);
    if (exact) return String(exact.id);
    const partial = categories.find(
      (cat) =>
        cat.name.toLowerCase().includes(target) || target.includes(cat.name.toLowerCase()),
    );
    return partial ? String(partial.id) : "";
  };

  const applyScanResultToNewMedicine = (result: MedicineScanLookupResult) => {
    const details = result.aiLookup.details;
    const fda = result.openFdaMatch;
    const matchedCatId = findCategoryIdByName(details?.suggestedCategory);
    setEditingMedicine(null);
    setForm({
      genericName: details?.genericName ?? fda?.genericName ?? "",
      brandName: details?.brandName ?? fda?.brandName ?? "",
      categoryId: matchedCatId || (categories[0] ? String(categories[0].id) : ""),
      manufacturer: details?.manufacturer ?? fda?.labelerName ?? "",
      dosageForm: details?.dosageForm ?? fda?.dosageForm ?? "",
      barcode: result.parsed.normalizedBarcode ?? result.scannedCode,
      active: true,
      unit: details?.unit ?? "Tablet",
      reorderLevel: "10",
    });
    setFormError("");
    setFormScanNotice(
      details?.identified
        ? `Pre-filled details for ${details.genericName ?? details.brandName ?? "scanned medicine"} — verify packaging before saving.`
        : "Scanned barcode added. Complete the remaining fields before saving.",
    );
    setBarcodeScannerOpen(false);
    setFormOpen(true);
  };

  const handleFormScanDetected = async (rawValue: string) => {
    setForm((current) => ({ ...current, barcode: rawValue }));
    setBarcodeScannerOpen(false);
    setFormScanNotice("Looking up scanned barcode details...");
    try {
      const result = await requestScanLookup(rawValue);
      if (!result) return;
      const details = result.aiLookup.details;
      const fda = result.openFdaMatch;
      const inv = result.inventoryMatch;
      const suggestedCatId = findCategoryIdByName(details?.suggestedCategory ?? inv?.categoryName);
      setForm((current) => ({
        ...current,
        barcode: result.parsed.normalizedBarcode ?? rawValue,
        genericName: current.genericName || details?.genericName || fda?.genericName || inv?.genericName || "",
        brandName: current.brandName || details?.brandName || fda?.brandName || inv?.brandName || "",
        manufacturer: current.manufacturer || details?.manufacturer || fda?.labelerName || inv?.manufacturer || "",
        dosageForm: current.dosageForm || details?.dosageForm || fda?.dosageForm || inv?.dosageForm || "",
        unit: current.unit !== "Tablet" ? current.unit : details?.unit || inv?.unit || current.unit,
        categoryId: current.categoryId || suggestedCatId || (categories[0] ? String(categories[0].id) : ""),
      }));
      if (details?.identified || fda || inv) {
        const label = details?.genericName ?? fda?.genericName ?? inv?.genericName ?? rawValue;
        setFormScanNotice(`Identified ${label} — review pre-filled fields before saving.`);
      } else {
        setFormScanNotice("Barcode captured. Enter medicine details manually if unknown.");
      }
    } catch {
      setFormScanNotice("Barcode captured.");
    }
  };

  const navigateToSection = (sectionId: string) => {
    const allowed = !session || isSectionAllowedForRole(sectionId, session.user.role);
    setActiveNavTab(allowed ? sectionId : "all");
    setMobileDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: "auto" });
  };
  const [batchFormOpen, setBatchFormOpen] = useState(false);
  const [batchForm, setBatchForm] = useState<BatchForm>({
    medicineId: "",
    supplierId: "",
    batchNumber: "",
    mfgDate: "",
    expiryDate: "",
    quantity: "0",
    purchasePrice: "0",
    sellingPrice: "0",
  });
  const [purchaseFormOpen, setPurchaseFormOpen] = useState(false);
  const [purchaseForm, setPurchaseForm] = useState<PurchaseForm>({
    supplierId: "",
    supplierEmail: "",
    items: [emptyPurchaseLine()],
    notes: "",
  });
  const [receiveOrderForm, setReceiveOrderForm] =
    useState<ReceiveOrderForm | null>(null);
  const [stockFormOpen, setStockFormOpen] = useState(false);
  const [stockForm, setStockForm] = useState<StockForm>({
    batchId: "",
    type: "OUT",
    quantity: "1",
    notes: "",
  });
  const [form, setForm] = useState<MedicineForm>({
    genericName: "",
    brandName: "",
    categoryId: "",
    manufacturer: "",
    dosageForm: "",
    barcode: "",
    active: true,
    unit: "Tablet",
    reorderLevel: "0",
  });

  useEffect(() => {
    if (formOpen) {
      medicineNameInputRef.current?.focus();
      return;
    }

    medicineReturnFocusRef.current?.focus();
  }, [formOpen]);

  const roleMeta = roleThemeMap[session?.user.role ?? "Staff"] ?? {
    tone: "bg-slate-100 text-slate-700 border-slate-200",
    accent: "text-slate-700",
    description: "Operational access across the PharmaSense workspace.",
    workspace: "Operational workspace",
    priorities: ["Monitor inventory", "Review alerts", "Escalate issues"],
  };

  const sessionToken = session?.token ?? null;
  const sessionRole = session?.user.role ?? null;

  const clearWorkspaceSessionState = () => {
    localStorage.removeItem("pharmasense-session");
    localStorage.removeItem("pharmasense-preferences");
    setSession(null);
    setMedicines([]);
    setCategories([]);
    setSuppliers([]);
    setBatches([]);
    setPurchases([]);
    setTransactions([]);
    setAlerts([]);
    setReport(null);
    setAdminStatistics(null);
    setForecastRisk([]);
    setForecastBaseline(null);
    setForecastMl(null);
    setLightGbmPrediction(null);
    setReplenishment([]);
    setAuditLogs([]);
    setManagedUsers([]);
    setManagedRoles([]);
    setSystemCapabilities(null);
    setWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS);
    setUserPreferences(DEFAULT_USER_PREFERENCES);
    setActiveNavTab("all");
    setSettingsTab("profile");
  };

  useEffect(() => {
    if (!sessionToken || !sessionRole) {
      return;
    }

    const loadInventory = async () => {
      try {
        const headers = { Authorization: `Bearer ${sessionToken}` };
        let activeWorkspace = DEFAULT_WORKSPACE_SETTINGS;
        try {
          const settingsResponse = await apiFetch("/api/v1/settings", { headers });
          if (settingsResponse.status === 401) {
            localStorage.removeItem("pharmasense-session");
            localStorage.removeItem("pharmasense-preferences");
            setSession(null);
            setActiveNavTab("all");
            setLoginError("Your session has expired or is no longer valid. Please sign in again.");
            return;
          }
          if (settingsResponse.ok) {
            const settingsJson = (await settingsResponse.json()) as {
              success?: boolean;
              data?: {
                workspace?: WorkspaceSettings;
                capabilities?: SystemCapabilities;
              };
            };
            const ws = settingsJson.data?.workspace;
            if (
              settingsJson.success &&
              ws &&
              !Array.isArray(ws) &&
              typeof ws.expiryWarningDays === "number"
            ) {
              activeWorkspace = ws;
              setWorkspaceSettings(ws);
              if (settingsJson.data?.capabilities) {
                setSystemCapabilities(settingsJson.data.capabilities);
              }
            }
          }
        } catch {
          // Keep default workspace settings if endpoint is unavailable
        }

        const [
          medicineResponse,
          categoryResponse,
          supplierResponse,
          batchResponse,
          purchaseResponse,
          transactionResponse,
          alertResponse,
          reportResponse,
          forecastRiskResponse,
          replenishmentResponse,
        ] = await Promise.all([
          apiFetch("/api/v1/medicines?pageSize=100", { headers }),
          apiFetch("/api/v1/categories?pageSize=100", { headers }),
          apiFetch("/api/v1/suppliers?pageSize=100", { headers }),
          apiFetch("/api/v1/batches?pageSize=100", { headers }),
          apiFetch("/api/v1/purchases?pageSize=100", { headers }),
          apiFetch("/api/v1/inventory/transactions?pageSize=100", {
            headers,
          }),
          apiFetch("/api/v1/alerts", { headers }),
          apiFetch("/api/v1/reports/summary", { headers }),
          apiFetch("/api/v1/reports/forecast-risk", { headers }),
          apiFetch(
            `/api/v1/reports/replenishment?window=${activeWorkspace.replenishmentWindowDays}&targetDays=${activeWorkspace.replenishmentTargetDays}`,
            { headers },
          ),
        ]);
        const adminStatisticsResponse = sessionRole === "Admin"
          ? await apiFetch("/api/v1/reports/admin-statistics", { headers })
          : null;
        const responses = [
          medicineResponse,
          categoryResponse,
          supplierResponse,
          batchResponse,
          purchaseResponse,
          transactionResponse,
          alertResponse,
          reportResponse,
          forecastRiskResponse,
          replenishmentResponse,
          ...(adminStatisticsResponse ? [adminStatisticsResponse] : []),
        ];
        if (responses.some((response) => response.status === 401)) {
          localStorage.removeItem("pharmasense-session");
          localStorage.removeItem("pharmasense-preferences");
          setSession(null);
          setActiveNavTab("all");
          setLoginError("Your session has expired or is no longer valid. Please sign in again.");
          return;
        }
        if (responses.some((response) => !response.ok)) {
          throw new Error("The inventory service returned an error.");
        }

        const [allMedicines, allCategories, allSuppliers, allBatches, allPurchases, allTransactions] = await Promise.all([
          readAllPages<Medicine>(medicineResponse, "/api/v1/medicines", { headers }),
          readAllPages<Category>(categoryResponse, "/api/v1/categories", { headers }),
          readAllPages<Supplier>(supplierResponse, "/api/v1/suppliers", { headers }),
          readAllPages<Batch>(batchResponse, "/api/v1/batches", { headers }),
          readAllPages<Purchase>(purchaseResponse, "/api/v1/purchases", { headers }),
          readAllPages<StockTransaction>(transactionResponse, "/api/v1/inventory/transactions", { headers }),
        ]);
        const alertResult = (await alertResponse.json()) as {
          success?: boolean;
          data?: InventoryAlert[];
          error?: string | ApiErrorPayload;
        };
        const reportResult = (await reportResponse.json()) as {
          success?: boolean;
          data?: ReportSummary;
          error?: string | ApiErrorPayload;
        };
        const forecastRiskResult = (await forecastRiskResponse.json()) as {
          success?: boolean;
          data?: ForecastRisk[];
          error?: string | ApiErrorPayload;
        };
        const replenishmentResult = (await replenishmentResponse.json()) as {
          success?: boolean;
          data?: ReplenishmentRecommendation[];
          error?: string | ApiErrorPayload;
        };
        const adminStatisticsResult = adminStatisticsResponse
          ? (await adminStatisticsResponse.json()) as {
              success?: boolean;
              data?: AdminStatistics;
              error?: string | ApiErrorPayload;
            }
          : null;

        if (
          !alertResult.success ||
          !reportResult.success ||
          !forecastRiskResult.success ||
          !replenishmentResult.success
          || (adminStatisticsResult !== null && !adminStatisticsResult.success)
        ) {
          throw new Error(
            extractErrorMessage(
                alertResult.error ??
                reportResult.error ??
                forecastRiskResult.error ??
              replenishmentResult.error ??
                adminStatisticsResult?.error,
              "Unable to load inventory.",
            ),
          );
        }

        setMedicines(allMedicines);
        setCategories(allCategories);
        setSuppliers(allSuppliers);
        setBatches(allBatches);
        setPurchases(allPurchases);
        setTransactions(allTransactions);
        setAlerts(alertResult.data ?? []);
        setReport(reportResult.data ?? null);
        setForecastRisk(forecastRiskResult.data ?? []);
        setReplenishment(replenishmentResult.data ?? []);
        setAdminStatistics(adminStatisticsResult?.data ?? null);
        void apiFetch("/api/v1/reports/forecast-ml", { headers })
          .then(async (res) => {
            if (res.ok) {
              const mlResult = (await res.json()) as { success?: boolean; data?: ForecastMlData };
              if (mlResult.success && mlResult.data) {
                setForecastMl(mlResult.data);
              }
            }
          })
          .catch(() => {});
        if (
          sessionRole === "Admin" ||
          sessionRole === "Inventory Manager"
        ) {
          setAuditLogs(await fetchAllPages<AuditLog>("/api/v1/audit-logs", { headers }));
        } else {
          setAuditLogs([]);
        }
        if (sessionRole === "Admin") {
          const administration = await fetchUserAdministration(sessionToken);
          setManagedUsers(administration.users);
          setManagedRoles(administration.roles);
        } else {
          setManagedUsers([]);
          setManagedRoles([]);
          setAdminStatistics(null);
        }
        void apiFetch("/api/v1/auth/me", { headers })
          .then(async (res) => {
            if (!res.ok) return;
            const meJson = (await res.json()) as {
              success?: boolean;
              data?: Session["user"];
            };
            const meUser = meJson.data;
            if (
              meJson.success &&
              meUser &&
              !Array.isArray(meUser) &&
              typeof meUser.name === "string"
            ) {
              setSession((current) => {
                if (!current) return current;
                const merged: Session = {
                  ...current,
                  user: {
                    ...current.user,
                    ...meUser,
                  },
                };
                localStorage.setItem("pharmasense-session", JSON.stringify(merged));
                return merged;
              });
              if (meUser.role) {
                setActiveNavTab((currentTab) =>
                  isSectionAllowedForRole(currentTab, meUser.role) ? currentTab : "all",
                );
              }
              if (meUser.preferences) {
                const nextPrefs = {
                  ...DEFAULT_USER_PREFERENCES,
                  ...meUser.preferences,
                };
                setUserPreferences(nextPrefs);
                localStorage.setItem("pharmasense-preferences", JSON.stringify(nextPrefs));
              }
            }
          })
          .catch(() => {});
        setError("");
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Unable to load inventory.",
        );
      } finally {
        setLoading(false);
      }
    };

    void loadInventory();
  }, [sessionToken, sessionRole, reloadCounter]);

  const handleDemoSeed = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || session.user.role !== "Admin" || seedingDemo) return;
    setSeedingDemo(true);
    setDemoSeedError("");
    setDemoCredentialsCopied(false);
    try {
      const response = await apiFetch("/api/v1/admin/seed-demo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          confirm: true,
          includeRoleAccounts: demoSeedIncludeRoles,
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: NonNullable<typeof demoSeedResult>;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(extractErrorMessage(result, "Unable to load demo data."));
      }
      setDemoSeedResult(result.data);
      setReloadCounter((count) => count + 1);
    } catch (requestError) {
      setDemoSeedError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to load demo data.",
      );
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    setAuthNotice("");

    try {
      const response = await apiFetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: Session & {
          mfaRequired?: boolean;
          mfaSetupRequired?: boolean;
          challengeToken?: string;
        };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(extractErrorMessage(result, "Unable to sign in."));
      }

      if (result.data.token) {
        startAuthenticatedSession(result.data);
        return;
      }
      if (!result.data.challengeToken) {
        throw new Error("The server returned an incomplete sign-in response.");
      }
      if (result.data.mfaSetupRequired) {
        const setupResponse = await apiFetch("/api/v1/auth/mfa/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enrollmentToken: result.data.challengeToken }),
        });
        const setup = (await setupResponse.json()) as {
          success?: boolean;
          data?: { secret: string; otpauthUrl: string };
          error?: string | ApiErrorPayload;
        };
        if (!setupResponse.ok || !setup.success || !setup.data) {
          throw new Error(extractErrorMessage(setup, "Unable to start MFA setup."));
        }
        setMfaFlow({ stage: "setup", challengeToken: result.data.challengeToken, ...setup.data });
      } else {
        setMfaFlow({ stage: "verify", challengeToken: result.data.challengeToken });
      }
      setMfaCode("");
      setLoginError("");
    } catch (requestError) {
      setLoginError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to sign in.",
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const startAuthenticatedSession = (nextSession: Session) => {
    localStorage.setItem("pharmasense-session", JSON.stringify(nextSession));
    const prefs = readStoredPreferences(nextSession);
    setUserPreferences(prefs);
    localStorage.setItem("pharmasense-preferences", JSON.stringify(prefs));
    const targetSection = prefs.defaultSection;
    setActiveNavTab(
      isSectionAllowedForRole(targetSection, nextSession.user.role)
        ? targetSection
        : "all",
    );
    setLoading(true);
    setMfaFlow(null);
    setSession(nextSession);
  };

  const handleMfaSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!mfaFlow || mfaFlow.stage === "recovery") return;
    setLoggingIn(true);
    setLoginError("");
    try {
      const isSetup = mfaFlow.stage === "setup";
      const response = await apiFetch(isSetup ? "/api/v1/auth/mfa/confirm" : "/api/v1/auth/mfa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSetup
          ? { enrollmentToken: mfaFlow.challengeToken, code: mfaCode }
          : { challengeToken: mfaFlow.challengeToken, code: mfaCode }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: Session & { recoveryCodes?: string[] };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success || !result.data?.token) {
        throw new Error(extractErrorMessage(result, "Unable to verify the authenticator code."));
      }
      if (isSetup) {
        if (!result.data.recoveryCodes?.length) throw new Error("MFA was enabled, but recovery codes were not returned. Sign in again to continue.");
        setMfaFlow({ stage: "recovery", session: result.data, recoveryCodes: result.data.recoveryCodes });
      } else {
        startAuthenticatedSession(result.data);
      }
      setMfaCode("");
    } catch (requestError) {
      setLoginError(requestError instanceof Error ? requestError.message : "Unable to verify MFA.");
    } finally {
      setLoggingIn(false);
    }
  };

  const clearResetToken = () => {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete("resetToken");
    window.history.replaceState({}, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    setResetToken(null);
    setResetPasswordForm({ newPassword: "", confirmPassword: "" });
  };

  const handlePasswordResetConfirm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resetToken) return;
    if (resetPasswordForm.newPassword !== resetPasswordForm.confirmPassword) {
      setLoginError("New passwords do not match.");
      return;
    }

    setLoggingIn(true);
    setLoginError("");
    setAuthNotice("");
    try {
      const response = await apiFetch("/api/v1/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: resetToken,
          newPassword: resetPasswordForm.newPassword,
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { passwordReset?: boolean; email?: string };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to reset password."));
      }

      localStorage.removeItem("pharmasense-session");
      setSession(null);
      setMfaFlow(null);
      if (result.data?.email) setEmail(result.data.email);
      setPassword("");
      clearResetToken();
      setAuthNotice("Password updated. Sign in with your email and new password.");
    } catch (requestError) {
      setLoginError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to reset password.",
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleForgotPasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    setAuthNotice("");
    try {
      const response = await apiFetch("/api/v1/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotPasswordEmail }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: { message?: string };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to request password reset."));
      }
      setForgotPasswordMode(false);
      setAuthNotice(
        result.data?.message
          ?? "If an active account exists for that email address, a password reset link has been sent.",
      );
    } catch (requestError) {
      setLoginError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to request password reset.",
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const refreshAuditLogs = async (search = auditSearch) => {
    if (
      !session ||
      !["Admin", "Inventory Manager"].includes(session.user.role)
    ) {
      return;
    }

    const query = new URLSearchParams({ page: "1", pageSize: "100" });
    if (search.trim()) query.set("search", search.trim());
    try {
      setAuditLogs(await fetchAllPages<AuditLog>(`/api/v1/audit-logs?${query.toString()}`, {
        headers: { Authorization: `Bearer ${session.token}` },
      }));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load audit history.");
    }
  };


  const downloadCsvRows = (filename: string, rows: string[][]) => {
    const escapeCsv = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const csv = rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n");
    const downloadUrl = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(downloadUrl);
  };

  const exportAuditLogs = () => {
    downloadCsvRows(`pharmasense-audit-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Time", "Action", "Entity", "User", "Details"],
      ...auditLogs.map((log) => [
        new Date(log.createdAt).toISOString(),
        log.action.replaceAll("_", " "),
        `${log.entity}${log.entityId === null ? "" : ` #${log.entityId}`}`,
        `${log.user.name} (${log.user.role.name})`,
        log.details ?? "",
      ]),
    ]);
  };

  const exportMedicinesCsv = () => {
    downloadCsvRows(`pharmasense-catalog-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Generic Name", "Brand Name", "Manufacturer", "Dosage Form", "Unit", "Barcode", "Reorder Level", "Available Stock", "Active"],
      ...medicines.map((med) => [
        med.genericName,
        med.brandName,
        med.manufacturer ?? "",
        med.dosageForm ?? "",
        med.unit,
        med.barcode ?? "",
        String(med.reorderLevel),
        String(availableMedicineUnits(med)),
        med.active ? "Active" : "Inactive",
      ]),
    ]);
  };

  const exportSuppliersCsv = () => {
    downloadCsvRows(`pharmasense-suppliers-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Supplier Name", "Contact Info", "Batch Count"],
      ...suppliers.map((sup) => [
        sup.name,
        sup.contactInfo ?? "",
        String(sup._count?.batches ?? 0),
      ]),
    ]);
  };

  const refreshUserAdministration = async () => {
    if (!session || session.user.role !== "Admin") return;
    const administration = await fetchUserAdministration(session.token);
    setManagedUsers(administration.users);
    setManagedRoles(administration.roles);
  };

  const refreshPurchases = async () => {
    if (!session) return;
    try {
      setPurchases(await fetchAllPages<Purchase>("/api/v1/purchases", {
        headers: { Authorization: `Bearer ${session.token}` },
      }));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load purchases.");
    }
  };

  const refreshInventoryCollections = async (token: string) => {
    const headers = { Authorization: `Bearer ${token}` };
    const [nextMedicines, nextBatches, nextTransactions] = await Promise.all([
      fetchAllPages<Medicine>("/api/v1/medicines", { headers }),
      fetchAllPages<Batch>("/api/v1/batches", { headers }),
      fetchAllPages<StockTransaction>("/api/v1/inventory/transactions", { headers }),
    ]);
    setMedicines(nextMedicines);
    setBatches(nextBatches);
    setTransactions(nextTransactions);
  };

  const openCreateForm = () => {
    medicineReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setEditingMedicine(null);
    setForm({
      genericName: "",
      brandName: "",
      categoryId: categories[0] ? String(categories[0].id) : "",
      manufacturer: "",
      dosageForm: "",
      barcode: "",
      active: true,
      unit: userPreferences.defaultMedicineUnit || "Tablet",
      reorderLevel: String(userPreferences.defaultReorderLevel ?? 0),
    });
    setFormError("");
    setFormScanNotice("");
    setFormOpen(true);
  };

  const openEditForm = (medicine: Medicine) => {
    medicineReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setEditingMedicine(medicine);
    setForm({
      genericName: medicine.genericName,
      brandName: medicine.brandName,
      categoryId: String(medicine.categoryId),
      manufacturer: medicine.manufacturer ?? "",
      dosageForm: medicine.dosageForm ?? "",
      barcode: medicine.barcode ?? "",
      active: medicine.active,
      unit: medicine.unit,
      reorderLevel: String(medicine.reorderLevel),
    });
    setFormError("");
    setFormScanNotice("");
    setFormOpen(true);
  };

  const handleMedicineSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;

    setSaving(true);
    setFormError("");
    try {
      const endpoint = editingMedicine
        ? `/api/v1/medicines/${editingMedicine.id}`
        : "/api/v1/medicines";
      const response = await apiFetch(endpoint, {
        method: editingMedicine ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          ...form,
          categoryId: Number(form.categoryId),
          reorderLevel: Number(form.reorderLevel),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(
          extractErrorMessage(result, "Unable to save medicine."),
        );
      }

      setFormOpen(false);
      setEditingMedicine(null);
      await refreshInventoryCollections(session.token);
      await refreshAuditLogs();
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to save medicine.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openCreateSupplierForm = () => {
    setEditingSupplier(null);
    setSupplierForm({ name: "", email: "", contactInfo: "" });
    setFormError("");
    setSupplierFormOpen(true);
  };

  const openEditSupplierForm = (supplier: Supplier) => {
    setEditingSupplier(supplier);
    setSupplierForm({
      name: supplier.name,
      email: supplier.email ?? "",
      contactInfo: supplier.contactInfo ?? "",
    });
    setFormError("");
    setSupplierFormOpen(true);
  };

  const openCreateUserForm = () => {
    setEditingUser(null);
    setShowTemporaryPassword(false);
    setUserForm({
      name: "",
      email: "",
      password: "",
      roleId: managedRoles[0] ? String(managedRoles[0].id) : "",
      active: true,
    });
    setFormError("");
    setUserFormOpen(true);
    if (managedRoles.length === 0 && session?.user.role === "Admin") {
      void fetchUserAdministration(session.token)
        .then((administration) => {
          setManagedUsers(administration.users);
          setManagedRoles(administration.roles);
          setUserForm((previous) => ({
            ...previous,
            roleId: previous.roleId || (administration.roles[0] ? String(administration.roles[0].id) : ""),
          }));
        })
        .catch((requestError) => {
          setFormError(
            requestError instanceof Error
              ? requestError.message
              : "Unable to load user roles.",
          );
        });
    }
  };

  const openEditUserForm = (user: ManagedUser) => {
    setEditingUser(user);
    setShowTemporaryPassword(false);
    setUserForm({
      name: user.name,
      email: user.email,
      password: "",
      roleId: String(user.role.id),
      active: user.active,
    });
    setFormError("");
    setUserFormOpen(true);
  };

  const generateTemporaryPassword = () => {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const generated = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
    setUserForm((previous) => ({ ...previous, password: generated }));
    setShowTemporaryPassword(true);
  };

  const handleUserSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;

    setSaving(true);
    setFormError("");
    setUserActionNotice(null);
    try {
      const endpoint = editingUser
        ? `/api/v1/users/${editingUser.id}`
        : "/api/v1/users";
      const response = await apiFetch(endpoint, {
        method: editingUser ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          name: userForm.name,
          email: userForm.email,
          roleId: Number(userForm.roleId),
          ...(editingUser ? { active: userForm.active } : {}),
          ...(editingUser ? {} : { password: userForm.password }),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        meta?: {
          emailDelivery?: {
            sent?: boolean;
            skipped?: boolean;
            reason?: string;
            error?: string;
          };
          notifications?: Array<{
            event: string;
            delivery: {
              sent?: boolean;
              skipped?: boolean;
              reason?: string;
              error?: string;
            };
          }>;
        };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to save user."));
      }

      const notificationLabels: Record<string, string> = {
        role_changed: "role change",
        account_deactivated: "deactivation",
        account_reactivated: "reactivation",
        email_changed: "email change",
      };
      let emailNotice: { tone: "success" | "warning" | "error"; message: string } | null = null;
      if (!editingUser && result.meta?.emailDelivery) {
        const delivery = result.meta.emailDelivery;
        emailNotice = delivery.sent
          ? {
              tone: "success",
              message: `User created. Login credentials, role, temporary password, and a reset link were emailed to ${userForm.email}.`,
            }
          : {
              tone: "warning",
              message: `User created, but the credential email was not sent (${delivery.reason ?? delivery.error ?? "email unavailable"}).`,
            };
      } else if (editingUser && result.meta?.notifications && result.meta.notifications.length > 0) {
        const sentEvents = result.meta.notifications
          .filter((item) => item.delivery.sent)
          .map((item) => notificationLabels[item.event] ?? item.event);
        const failedItems = result.meta.notifications.filter((item) => !item.delivery.sent);
        if (failedItems.length === 0) {
          emailNotice = {
            tone: "success",
            message: `User updated. Notification email sent for ${sentEvents.join(", ")}.`,
          };
        } else {
          const reason = failedItems[0].delivery.reason ?? failedItems[0].delivery.error ?? "email unavailable";
          const failedLabels = failedItems.map((item) => notificationLabels[item.event] ?? item.event);
          emailNotice = {
            tone: "warning",
            message: `User updated, but ${failedLabels.join(", ")} notification email was not sent (${reason}).`,
          };
        }
      }

      if (editingUser && userForm.password.trim().length > 0) {
        const passwordResponse = await apiFetch(
          `/api/v1/users/${editingUser.id}/reset-password`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.token}`,
            },
            body: JSON.stringify({ password: userForm.password }),
          },
        );
        const passwordResult = (await passwordResponse.json()) as {
          success?: boolean;
          meta?: {
            emailDelivery?: {
              sent?: boolean;
              skipped?: boolean;
              reason?: string;
              error?: string;
            };
          };
          error?: string | ApiErrorPayload;
        };
        if (!passwordResponse.ok || !passwordResult.success) {
          throw new Error(
            extractErrorMessage(passwordResult, "Unable to reset password."),
          );
        }
        const delivery = passwordResult.meta?.emailDelivery;
        if (delivery) {
          const passwordMessage = delivery.sent
            ? `Password updated and reset email sent to ${userForm.email}.`
            : `Password updated, but the email was not sent (${delivery.reason ?? delivery.error ?? "email unavailable"}).`;
          emailNotice = emailNotice
            ? {
                tone: emailNotice.tone === "warning" || !delivery.sent ? "warning" : "success",
                message: `${emailNotice.message} ${passwordMessage}`,
              }
            : {
                tone: delivery.sent ? "success" : "warning",
                message: passwordMessage,
              };
        }
      }

      await refreshUserAdministration();
      await refreshAuditLogs();
      if (emailNotice) setUserActionNotice(emailNotice);
      setUserFormOpen(false);
      setEditingUser(null);
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to save user.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSendResetLink = async (user: ManagedUser) => {
    if (!session) return;
    setSaving(true);
    setUserActionNotice(null);
    try {
      const response = await apiFetch(`/api/v1/users/${user.id}/send-reset-link`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to send password reset link."));
      }
      await refreshAuditLogs();
      setUserActionNotice({
        tone: "success",
        message: `Password reset link emailed to ${user.email}.`,
      });
    } catch (requestError) {
      setUserActionNotice({
        tone: "error",
        message:
          requestError instanceof Error
            ? requestError.message
            : "Unable to send password reset link.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUserMfaReset = async () => {
    if (!session || !editingUser || editingUser.id === session.user.id) return;
    if (!window.confirm(`Reset MFA for ${editingUser.name}? They will need to enroll an authenticator again, and their current sessions will end.`)) return;
    const currentPassword = window.prompt("Enter your password to confirm the MFA reset.");
    if (!currentPassword) return;
    setSaving(true);
    setFormError("");
    setUserActionNotice(null);
    try {
      const response = await apiFetch(`/api/v1/users/${editingUser.id}/reset-mfa`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ currentPassword }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        meta?: {
          emailDelivery?: {
            sent?: boolean;
            skipped?: boolean;
            reason?: string;
            error?: string;
          };
        };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) throw new Error(extractErrorMessage(result, "Unable to reset user MFA."));
      await refreshUserAdministration();
      await refreshAuditLogs();
      const delivery = result.meta?.emailDelivery;
      if (delivery) {
        setUserActionNotice(
          delivery.sent
            ? {
                tone: "success",
                message: `MFA reset for ${editingUser.name} and notification email sent to ${editingUser.email}.`,
              }
            : {
                tone: "warning",
                message: `MFA reset for ${editingUser.name}, but the email was not sent (${delivery.reason ?? delivery.error ?? "email unavailable"}).`,
              },
        );
      }
      setUserFormOpen(false);
      setEditingUser(null);
    } catch (requestError) {
      setFormError(requestError instanceof Error ? requestError.message : "Unable to reset user MFA.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async (user: ManagedUser) => {
    if (!session || user.id === session.user.id) return;
    if (
      !window.confirm(
        `Delete user ${user.name} (${user.email})? Accounts with inventory or audit history cannot be deleted, and a confirmation email will be sent.`,
      )
    ) {
      return;
    }
    setSaving(true);
    setFormError("");
    setUserActionNotice(null);
    try {
      const response = await apiFetch(`/api/v1/users/${user.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const result = (await response.json()) as {
        success?: boolean;
        meta?: {
          emailDelivery?: {
            sent?: boolean;
            skipped?: boolean;
            reason?: string;
            error?: string;
          };
        };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(extractErrorMessage(result, "Unable to delete user."));
      }
      await refreshUserAdministration();
      await refreshAuditLogs();
      const delivery = result.meta?.emailDelivery;
      setUserActionNotice(
        delivery?.sent
          ? {
              tone: "success",
              message: `User ${user.name} deleted and notification email sent to ${user.email}.`,
            }
          : {
              tone: delivery ? "warning" : "success",
              message: delivery
                ? `User ${user.name} deleted, but the notification email was not sent (${delivery.reason ?? delivery.error ?? "email unavailable"}).`
                : `User ${user.name} deleted.`,
            },
      );
      if (editingUser?.id === user.id) {
        setUserFormOpen(false);
        setEditingUser(null);
      }
    } catch (requestError) {
      const message =
        requestError instanceof Error
          ? requestError.message
          : "Unable to delete user.";
      setUserActionNotice({ tone: "error", message });
      if (userFormOpen) setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleSupplierSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;

    setSaving(true);
    setFormError("");
    try {
      const endpoint = editingSupplier
        ? `/api/v1/suppliers/${editingSupplier.id}`
        : "/api/v1/suppliers";
      const response = await apiFetch(endpoint, {
        method: editingSupplier ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          name: supplierForm.name,
          contactInfo: supplierForm.contactInfo,
          ...(editingSupplier
            ? { email: supplierForm.email.trim() || null }
            : supplierForm.email.trim()
              ? { email: supplierForm.email.trim() }
              : {}),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(
          extractErrorMessage(result, "Unable to save supplier."),
        );
      }

      const refreshed = await apiFetch("/api/v1/suppliers", {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const refreshedResult = (await refreshed.json()) as { data: Supplier[] };
      setSuppliers(refreshedResult.data);
      await refreshAuditLogs();
      setSupplierFormOpen(false);
      setEditingSupplier(null);
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to save supplier.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openEditCategoryForm = (category: Category) => {
    setEditingCategory(category);
    setCategoryForm({
      name: category.name,
      description: category.description ?? "",
    });
    setFormError("");
    setCategoryFormOpen(true);
  };

  const handleCategorySave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;

    setSaving(true);
    setFormError("");
    try {
      const endpoint = editingCategory
        ? `/api/v1/categories/${editingCategory.id}`
        : "/api/v1/categories";
      const response = await apiFetch(endpoint, {
        method: editingCategory ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify(categoryForm),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: Category;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(
          extractErrorMessage(result, "Unable to save category."),
        );
      }

      const refreshed = await apiFetch("/api/v1/categories", {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const refreshedResult = (await refreshed.json()) as {
        data: Category[];
      };
      setCategories(refreshedResult.data);
      setCategoryFormOpen(false);
      setEditingCategory(null);
      setCategoryForm({ name: "", description: "" });
      await refreshAuditLogs();
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to save category.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openCreateBatchForm = () => {
    setBatchForm({
      medicineId: medicines[0] ? String(medicines[0].id) : "",
      supplierId: suppliers[0] ? String(suppliers[0].id) : "",
      batchNumber: "",
      mfgDate: "",
      expiryDate: "",
      quantity: "0",
      purchasePrice: "0",
      sellingPrice: "0",
    });
    setFormError("");
    setBatchFormOpen(true);
  };

  const updatePurchaseItem = (
    index: number,
    field: keyof PurchaseLineForm,
    value: string,
  ) => {
    setPurchaseForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item,
      ),
    }));
  };

  const openCreatePurchaseForm = () => {
    const defaultSupplier = suppliers[0];
    setPurchaseForm({
      supplierId: defaultSupplier ? String(defaultSupplier.id) : "",
      supplierEmail: getSupplierEmail(defaultSupplier),
      items: [emptyPurchaseLine(medicines[0] ? String(medicines[0].id) : "")],
      notes: "",
    });
    setFormError("");
    setPurchaseFormOpen(true);
  };

  const openPurchaseFormForReplenishment = (
    item: ReplenishmentRecommendation,
  ) => {
    const existingBatch = batches.find((b) => b.medicineId === item.medicineId);
    const chosenSupplier = existingBatch
      ? suppliers.find((s) => s.id === existingBatch.supplierId) ?? suppliers[0]
      : suppliers[0];

    setPurchaseForm({
      supplierId: chosenSupplier ? String(chosenSupplier.id) : "",
      supplierEmail: getSupplierEmail(chosenSupplier),
      items: [{
        medicineId: String(item.medicineId),
        quantity: String(Math.max(1, item.recommendedUnits)),
      }],
      notes: `Replenishment order for ${item.medicineName} (${item.recommendedUnits} units approved by ${item.review?.reviewer?.name ?? "reviewer"})`,
    });
    setFormError("");
    setPurchaseFormOpen(true);
  };

  const handlePurchaseSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;
    const submitter = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    const targetStatus = submitter?.value === "draft" ? "DRAFT" : "ORDERED";

    setSaving(true);
    setFormError("");
    try {
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      };
      const supplierEmail = purchaseForm.supplierEmail.trim();
      const purchaseResponse = await apiFetch("/api/v1/purchases", {
        method: "POST",
        headers,
        body: JSON.stringify({
          supplierId: Number(purchaseForm.supplierId),
          status: targetStatus,
          ...(supplierEmail ? { supplierEmail } : {}),
          notes: purchaseForm.notes,
          items: purchaseForm.items.map((item) => ({
            medicineId: Number(item.medicineId),
            quantity: Number(item.quantity),
          })),
        }),
      });
      const purchaseResult = (await purchaseResponse.json()) as {
        success?: boolean;
        data?: { id: number; status?: string; supplier?: { name: string } };
        meta?: {
          recipientEmail?: string | null;
          emailDelivery?: { sent?: boolean; skipped?: boolean; error?: string } | null;
        };
        error?: string | ApiErrorPayload;
      };
      if (
        !purchaseResponse.ok ||
        !purchaseResult.success ||
        !purchaseResult.data
      ) {
        throw new Error(
          extractErrorMessage(purchaseResult, "Unable to create purchase order."),
        );
      }

      await refreshPurchases();
      setPurchaseFormOpen(false);
      await refreshAuditLogs();

      const orderId = purchaseResult.data.id;
      const supplierName = purchaseResult.data.supplier?.name
        ?? suppliers.find((s) => String(s.id) === purchaseForm.supplierId)?.name
        ?? "supplier";
      if (targetStatus === "DRAFT") {
        setStatusNotice(`Purchase Order #${orderId} saved as a draft.`);
      } else if (purchaseResult.meta?.emailDelivery?.sent && purchaseResult.meta.recipientEmail) {
        setStatusNotice(`Purchase Order #${orderId} sent to ${purchaseResult.meta.recipientEmail}.`);
      } else if (purchaseResult.meta?.emailDelivery && !purchaseResult.meta.emailDelivery.skipped && purchaseResult.meta.emailDelivery.error) {
        setStatusNotice(`Purchase Order #${orderId} placed with ${supplierName} (ORDERED), but supplier email failed: ${purchaseResult.meta.emailDelivery.error}`);
      } else {
        setStatusNotice(`Purchase Order #${orderId} placed with ${supplierName} (ORDERED). Click Receive order in Purchase Orders when it arrives at your shop.`);
      }
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to create purchase order.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleBatchSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;

    setSaving(true);
    setFormError("");
    try {
      const response = await apiFetch("/api/v1/batches", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          ...batchForm,
          medicineId: Number(batchForm.medicineId),
          supplierId: Number(batchForm.supplierId),
          quantity: Number(batchForm.quantity),
          purchasePrice: Number(batchForm.purchasePrice),
          sellingPrice: Number(batchForm.sellingPrice),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(
          extractErrorMessage(result, "Unable to receive batch."),
        );
      }

      await refreshInventoryCollections(session.token);
      setBatchFormOpen(false);
      await refreshAuditLogs();
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to receive batch.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openStockForm = (batch: Batch, type: "OUT" | "ADJ") => {
    setStockForm({
      batchId: String(batch.id),
      type,
      quantity: type === "OUT" ? "1" : "0",
      notes: "",
    });
    setFormError("");
    setStockFormOpen(true);
  };

  const handleStockSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;

    setSaving(true);
    setFormError("");
    try {
      const response = await apiFetch("/api/v1/inventory/transactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({
          ...stockForm,
          batchId: Number(stockForm.batchId),
          quantity: Number(stockForm.quantity),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(
          extractErrorMessage(result, "Unable to record stock movement."),
        );
      }

      await refreshInventoryCollections(session.token);
      setStockFormOpen(false);
      await refreshAuditLogs();
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to record stock movement.",
      );
    } finally {
      setSaving(false);
    }
  };

  const sendPurchaseOrder = async (purchaseId: number) => {
    if (!session) return;
    setError("");
    const response = await apiFetch(`/api/v1/purchases/${purchaseId}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({}),
    });
    const result = (await response.json()) as {
      success?: boolean;
      data?: { id: number; supplier?: { name: string } };
      meta?: {
        recipientEmail?: string | null;
        emailDelivery?: { sent?: boolean; skipped?: boolean; error?: string } | null;
      };
      error?: string | ApiErrorPayload;
    };
    if (!response.ok || !result.success) {
      setError(extractErrorMessage(result, "Unable to send purchase order."));
      return;
    }

    await refreshPurchases();
    await refreshAuditLogs();
    const supplierName = result.data?.supplier?.name ?? "supplier";
    if (result.meta?.emailDelivery?.sent && result.meta.recipientEmail) {
      setStatusNotice(`Purchase Order #${purchaseId} sent to ${result.meta.recipientEmail}.`);
    } else {
      setStatusNotice(`Purchase Order #${purchaseId} marked ORDERED for ${supplierName}.`);
    }
  };

  const openReceiveOrderModal = (purchase: Purchase) => {
    setFormError("");
    setReceiveOrderForm({
      purchaseId: purchase.id,
      supplierName: purchase.supplier.name,
      notes: "",
      items: purchase.items.map((item) => ({
        purchaseItemId: item.id,
        medicineId: item.medicineId ?? item.medicine.id ?? 0,
        medicineLabel: item.medicine.brandName
          ? `${item.medicine.genericName} (${item.medicine.brandName})`
          : item.medicine.genericName,
        orderedQuantity: item.quantity,
        batchNumber: item.batchNumber ?? "",
        mfgDate: item.mfgDate ? item.mfgDate.slice(0, 10) : "",
        expiryDate: item.expiryDate ? item.expiryDate.slice(0, 10) : "",
        quantity: String(item.quantity),
        purchasePrice:
          item.purchasePrice !== null && item.purchasePrice !== undefined
            ? String(item.purchasePrice)
            : "",
        sellingPrice:
          item.sellingPrice !== null && item.sellingPrice !== undefined
            ? String(item.sellingPrice)
            : "",
      })),
    });
  };

  const updateReceiveOrderItem = (
    index: number,
    field: keyof Omit<ReceiveOrderLineForm, "purchaseItemId" | "medicineId" | "medicineLabel" | "orderedQuantity">,
    value: string,
  ) => {
    setReceiveOrderForm((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item, itemIndex) =>
              itemIndex === index ? { ...item, [field]: value } : item,
            ),
          }
        : null,
    );
  };

  const handleReceiveOrderSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || !receiveOrderForm) return;

    setSaving(true);
    setFormError("");
    try {
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      };
      const response = await apiFetch(
        `/api/v1/purchases/${receiveOrderForm.purchaseId}/receive`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            ...(receiveOrderForm.notes.trim()
              ? { notes: receiveOrderForm.notes.trim() }
              : {}),
            items: receiveOrderForm.items.map((item) => ({
              purchaseItemId: item.purchaseItemId,
              ...(item.medicineId > 0 ? { medicineId: item.medicineId } : {}),
              batchNumber: item.batchNumber,
              mfgDate: item.mfgDate,
              expiryDate: item.expiryDate,
              quantity: Number(item.quantity),
              purchasePrice: Number(item.purchasePrice),
              sellingPrice: Number(item.sellingPrice),
            })),
          }),
        },
      );
      const result = (await response.json()) as {
        success?: boolean;
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success) {
        throw new Error(
          extractErrorMessage(result, "Unable to receive purchase order."),
        );
      }

      const authHeaders = { Authorization: `Bearer ${session.token}` };
      const alertResponse = await apiFetch("/api/v1/alerts", { headers: authHeaders });
      await refreshInventoryCollections(session.token);
      setAlerts(
        ((await alertResponse.json()) as { data: InventoryAlert[] }).data,
      );
      await refreshPurchases();
      await refreshAuditLogs();
      const receivedId = receiveOrderForm.purchaseId;
      setReceiveOrderForm(null);
      setStatusNotice(`Purchase Order #${receivedId} accepted and added to stock.`);
    } catch (requestError) {
      setFormError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to receive purchase order.",
      );
    } finally {
      setSaving(false);
    }
  };

  const acknowledgeAlert = async (alertId: number) => {
    if (!session) return;
    const response = await apiFetch(`/api/v1/alerts/${alertId}/acknowledge`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${session.token}` },
    });
    if (!response.ok) {
      setError("Unable to acknowledge alert.");
      return;
    }
    const refreshed = await apiFetch("/api/v1/alerts", {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    const result = (await refreshed.json()) as { data: InventoryAlert[] };
    setAlerts(result.data);
    await refreshAuditLogs();
  };

  const handleRetrainMlModel = async () => {
    if (!session || session.user.role !== "Admin" || retrainingMl) return;
    setRetrainingMl(true);
    setMlRetrainMessage("");
    try {
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      };
      const response = await apiFetch("/api/v1/reports/forecast-ml/retrain", {
        method: "POST",
        headers,
        body: JSON.stringify({ exportOperational: true }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        data?: {
          model: string;
          trainingDataSource: string;
          durationMs: number;
        };
        error?: string | ApiErrorPayload;
      };
      if (!response.ok || !result.success || !result.data) {
        throw new Error(
          extractErrorMessage(result.error, "Failed to retrain Python ML model."),
        );
      }

      const authHeaders = { Authorization: `Bearer ${session.token}` };
      const [mlRes, repRes, predRes] = await Promise.all([
        apiFetch("/api/v1/reports/forecast-ml", { headers: authHeaders }),
        apiFetch("/api/v1/reports/replenishment", { headers: authHeaders }),
        effectiveForecastMedicineId !== null
          ? apiFetch(
              `/api/v1/reports/forecast-ml/predictions?medicineId=${effectiveForecastMedicineId}`,
              { headers: authHeaders },
            )
          : Promise.resolve(null),
      ]);

      if (mlRes.ok) {
        const mlJson = (await mlRes.json()) as {
          success?: boolean;
          data?: ForecastMlData;
        };
        if (mlJson.success && mlJson.data) setForecastMl(mlJson.data);
      }
      if (repRes.ok) {
        const repJson = (await repRes.json()) as {
          success?: boolean;
          data?: ReplenishmentRecommendation[];
        };
        if (repJson.success && repJson.data) setReplenishment(repJson.data);
      }
      if (predRes && predRes.ok) {
        const predJson = (await predRes.json()) as {
          success?: boolean;
          data?: LightGbmPrediction;
        };
        if (predJson.success && predJson.data) {
          setLightGbmPrediction(predJson.data);
        }
      }

      setMlRetrainMessage(
        `Retrained ${result.data.model} (${result.data.trainingDataSource}) in ${(result.data.durationMs / 1000).toFixed(1)}s.`,
      );
    } catch (retrainError) {
      setMlRetrainMessage(
        retrainError instanceof Error
          ? retrainError.message
          : "Failed to retrain Python ML model.",
      );
    } finally {
      setRetrainingMl(false);
    }
  };

  const handleLogout = async () => {
    const token = session?.token;
    clearWorkspaceSessionState();
    try {
      if (token) {
        const response = await apiFetch("/api/v1/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          setLoginError(
            "Signed out on this device, but server revocation could not be confirmed.",
          );
        }
      }
    } catch {
      setLoginError(
        "Signed out on this device, but server revocation could not be confirmed.",
      );
    }
  };

  const handleSettingsSessionUpdate = (nextSession: Session) => {
    localStorage.setItem("pharmasense-session", JSON.stringify(nextSession));
    setSession(nextSession);
    void refreshAuditLogs();
  };

  const handleSettingsSessionCleared = (notice: string) => {
    clearWorkspaceSessionState();
    setLoginError(notice);
  };

  const handlePreferencesUpdate = (nextPrefs: UserPreferences) => {
    setUserPreferences(nextPrefs);
    localStorage.setItem("pharmasense-preferences", JSON.stringify(nextPrefs));
  };

  const handleWorkspaceSettingsUpdate = (nextWorkspace: WorkspaceSettings) => {
    setWorkspaceSettings(nextWorkspace);
    setReloadCounter((count) => count + 1);
  };

  const defaultForecastMedicineId =
    report?.topIssuedMedicines?.find((topItem) =>
      medicines.some((medicine) => medicine.id === topItem.medicineId),
    )?.medicineId ?? medicines[0]?.id ?? null;

  const effectiveForecastMedicineId =
    medicines.length > 0
      ? (medicines.some((medicine) => medicine.id === selectedForecastMedicineId)
          ? selectedForecastMedicineId
          : defaultForecastMedicineId)
      : null;
  const selectedLightGbmForecast = lightGbmPrediction?.forecasts?.find(
    (forecast) => forecast.medicineId === effectiveForecastMedicineId,
  );
  const effectiveLightGbmPrediction =
    session && effectiveForecastMedicineId !== null ? lightGbmPrediction : null;

  useEffect(() => {
    if (!sessionToken || effectiveForecastMedicineId === null) {
      return;
    }

    let isMounted = true;
    const fetchBaseline = async () => {
      try {
        const response = await apiFetch(
          `/api/v1/reports/forecast-baseline?medicineId=${effectiveForecastMedicineId}&window=${workspaceSettings.forecastWindowDays}&horizon=${workspaceSettings.forecastHorizonDays}`,
          {
            headers: { Authorization: `Bearer ${sessionToken}` },
          },
        );
        if (!response.ok) {
          if (isMounted) setForecastBaseline(null);
          return;
        }
        const result = (await response.json()) as {
          success?: boolean;
          data?: ForecastBaseline;
        };
        const baseline = result.data;
        if (
          !result.success ||
          !baseline ||
          typeof baseline !== "object" ||
          !baseline.evaluation ||
          !Array.isArray(baseline.forecast)
        ) {
          if (isMounted) setForecastBaseline(null);
          return;
        }
        if (isMounted) setForecastBaseline(baseline);
      } catch {
        if (isMounted) setForecastBaseline(null);
      }
    };

    void fetchBaseline();
    return () => {
      isMounted = false;
    };
  }, [
    sessionToken,
    effectiveForecastMedicineId,
    workspaceSettings.forecastWindowDays,
    workspaceSettings.forecastHorizonDays,
  ]);

  useEffect(() => {
    if (!sessionToken || effectiveForecastMedicineId === null) {
      return;
    }

    let isMounted = true;
    const fetchLightGbmPrediction = async () => {
      try {
        const response = await apiFetch(
          `/api/v1/reports/forecast-ml/predictions?medicineId=${effectiveForecastMedicineId}&horizon=${workspaceSettings.forecastHorizonDays}`,
          { headers: { Authorization: `Bearer ${sessionToken}` } },
        );
        if (!response.ok) {
          if (isMounted) setLightGbmPrediction(null);
          return;
        }
        const result = (await response.json()) as {
          success?: boolean;
          data?: LightGbmPrediction;
        };
        const prediction = result.data;
        if (isMounted) {
          setLightGbmPrediction(
            result.success && prediction && Array.isArray(prediction.forecasts)
              ? prediction
              : null,
          );
        }
      } catch {
        if (isMounted) setLightGbmPrediction(null);
      }
    };

    void fetchLightGbmPrediction();
    return () => {
      isMounted = false;
    };
  }, [sessionToken, effectiveForecastMedicineId, workspaceSettings.forecastHorizonDays]);

  if (!session || resetToken) {
    return (
      <main className="auth-shell min-h-screen">
        <div className="auth-card">
          <section className="auth-hero">
            <div className="auth-brand-row">
              <div className="auth-mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div className="auth-brand">PHARMASENSE</div>
            </div>
            <h1 className="auth-title mt-6">PharmaSense</h1>
            <p className="auth-description mt-3 max-w-md">
              A clearer way to manage medicine inventory, purchasing, and
              operational history.
            </p>

            <div className="auth-feature-list mt-8">
              {[
                "Live stock visibility",
                "Traceable movements",
                "Role-based access",
                "Reorder guidance",
              ].map((feature) => (
                <div key={feature}>{feature}</div>
              ))}
            </div>
            <div className="auth-hero-footer">
              <span className="auth-status-dot" aria-hidden="true" />
              Built for accountable pharmacy operations
            </div>
          </section>

          <section className="auth-form-shell">
            <div className="mb-6">
              <p className="auth-eyebrow">
                {resetToken ? "Password reset" : forgotPasswordMode ? "Account recovery" : "Sign in"}
              </p>
              <h2 className="auth-heading mt-2">
                {resetToken
                  ? "Set a new password"
                  : forgotPasswordMode
                    ? "Reset your password"
                    : "Welcome back"}
              </h2>
              <p className="auth-form-description mt-1">
                {resetToken
                  ? "Replace your temporary password with a new password (minimum 12 characters)."
                  : forgotPasswordMode
                    ? "Enter your account email to receive a 24-hour password reset link."
                    : "Continue to your operational workspace."}
              </p>
            </div>

            {authNotice && (
              <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                {authNotice}
              </p>
            )}

            {loginError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {loginError}
              </p>
            )}

            {resetToken ? (
              <form onSubmit={handlePasswordResetConfirm} className="space-y-4">
                <label className="block text-sm font-medium text-slate-600" htmlFor="reset-new-password">
                  New password
                  <input
                    id="reset-new-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={100}
                    value={resetPasswordForm.newPassword}
                    onChange={(event) =>
                      setResetPasswordForm({ ...resetPasswordForm, newPassword: event.target.value })
                    }
                    className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-slate-800 shadow-sm outline-none transition focus:border-teal-400"
                    required
                  />
                </label>
                <label className="block text-sm font-medium text-slate-600" htmlFor="reset-confirm-password">
                  Confirm new password
                  <input
                    id="reset-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={100}
                    value={resetPasswordForm.confirmPassword}
                    onChange={(event) =>
                      setResetPasswordForm({ ...resetPasswordForm, confirmPassword: event.target.value })
                    }
                    className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-slate-800 shadow-sm outline-none transition focus:border-teal-400"
                    required
                  />
                </label>
                <button
                  type="submit"
                  disabled={loggingIn}
                  className="w-full rounded-xl bg-teal-600 px-4 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {loggingIn ? "Updating password..." : "Update password"}
                </button>
                <button
                  type="button"
                  onClick={() => { clearResetToken(); setLoginError(""); }}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Back to sign in
                </button>
              </form>
            ) : forgotPasswordMode ? (
              <form onSubmit={handleForgotPasswordSubmit} className="space-y-4">
                <label className="block text-sm font-medium text-slate-600" htmlFor="forgot-email">
                  Email address
                  <input
                    id="forgot-email"
                    type="email"
                    autoComplete="username"
                    value={forgotPasswordEmail}
                    onChange={(event) => setForgotPasswordEmail(event.target.value)}
                    className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-slate-800 shadow-sm outline-none transition focus:border-teal-400"
                    required
                  />
                </label>
                <button
                  type="submit"
                  disabled={loggingIn}
                  className="w-full rounded-xl bg-teal-600 px-4 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {loggingIn ? "Sending reset link..." : "Send password reset link"}
                </button>
                <button
                  type="button"
                  onClick={() => { setForgotPasswordMode(false); setLoginError(""); }}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Back to sign in
                </button>
              </form>
            ) : mfaFlow?.stage === "recovery" ? (
              <div className="space-y-4">
                <h3 className="text-lg font-semibold text-slate-900">Save your recovery codes</h3>
                <p className="text-sm text-slate-600">Each code works once if you lose access to your authenticator. Store these somewhere private; they will not be shown again.</p>
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-4 font-mono text-sm text-teal-700" aria-label="One-time MFA recovery codes">
                  {mfaFlow.recoveryCodes.map((code) => <span key={code}>{code}</span>)}
                </div>
                <label className="flex items-start gap-2 text-sm text-slate-600">
                  <input type="checkbox" checked={recoveryCodesSaved} onChange={(event) => setRecoveryCodesSaved(event.target.checked)} className="mt-1 accent-teal-500" />
                  I saved these recovery codes in a secure place.
                </label>
                <button type="button" disabled={!recoveryCodesSaved} onClick={() => startAuthenticatedSession(mfaFlow.session)} className="w-full rounded-xl bg-teal-600 px-4 py-3 font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50">Continue to PharmaSense</button>
              </div>
            ) : mfaFlow ? (
              <form onSubmit={handleMfaSubmit} className="space-y-4">
                {mfaFlow.stage === "setup" ? (
                  <>
                    <h3 className="text-lg font-semibold text-slate-900">Set up an authenticator</h3>
                    <p className="text-sm text-slate-600">Scan this QR code with your authenticator app, then enter its current six-digit code.</p>
                    <MfaQrCode value={mfaFlow.otpauthUrl} />
                    <p className="text-center text-xs font-medium text-slate-500">Can’t scan? Use the manual setup key below.</p>
                    <div className="break-all rounded-xl border border-slate-200 bg-white p-3 font-mono text-sm text-teal-700" aria-label="Authenticator setup key">{mfaFlow.secret}</div>
                    <details className="text-xs text-slate-500"><summary className="cursor-pointer">Manual setup URI</summary><p className="mt-2 break-all">{mfaFlow.otpauthUrl}</p></details>
                  </>
                ) : (
                  <>
                    <h3 className="text-lg font-semibold text-slate-900">Two-step verification</h3>
                    <p className="text-sm text-slate-600">Enter the current code from your authenticator app or one of your unused recovery codes.</p>
                  </>
                )}
                <label className="block text-sm font-medium text-slate-600" htmlFor="mfa-code">
                  {mfaFlow.stage === "setup" ? "Authenticator code" : "Authenticator or recovery code"}
                  <input id="mfa-code" inputMode={mfaFlow.stage === "setup" ? "numeric" : "text"} autoCapitalize="characters" autoCorrect="off" autoComplete="one-time-code" value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 font-mono text-slate-800 outline-none focus:border-teal-400" required />
                </label>
                <button type="submit" disabled={loggingIn} className="w-full rounded-xl bg-teal-600 px-4 py-3 font-semibold text-white disabled:opacity-50">{loggingIn ? "Verifying..." : mfaFlow.stage === "setup" ? "Enable MFA" : "Verify and sign in"}</button>
                <button type="button" onClick={() => { setMfaFlow(null); setMfaCode(""); setLoginError(""); }} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-semibold text-slate-700 hover:bg-slate-100">Back to sign in</button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <label className="block text-sm font-medium text-slate-600" htmlFor="email">
                  Email address
                  <input id="email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-slate-800 shadow-sm outline-none transition focus:border-teal-400" required />
                </label>
                <label className="block text-sm font-medium text-slate-600" htmlFor="password">
                  Password
                  <input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-slate-800 shadow-sm outline-none transition focus:border-teal-400" required />
                </label>
                <button type="submit" disabled={loggingIn} className="w-full rounded-xl bg-teal-600 px-4 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-teal-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 disabled:cursor-not-allowed disabled:opacity-70">{loggingIn ? "Signing in..." : "Sign in to dashboard"}</button>
                <div className="text-right">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotPasswordEmail(email);
                      setForgotPasswordMode(true);
                      setLoginError("");
                      setAuthNotice("");
                    }}
                    className="text-sm font-medium text-teal-700 hover:text-teal-800 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </main>
    );
  }

  const lowStockCount = medicines.filter((medicine) => {
    return availableMedicineUnits(medicine) <= medicine.reorderLevel;
  }).length;
  const queuedRiskCount = forecastRisk.filter(
    (item) => item.riskLevel === "HIGH" || item.riskLevel === "MEDIUM",
  ).length;
  const replenishmentQueue = replenishment.filter(
    (item) => item.status === "REPLENISH",
  );
  const pendingReviewCount = replenishmentQueue.filter(
    (item) => !item.review,
  ).length;
  const approvedReviewCount = replenishmentQueue.filter(
    (item) => item.review?.decision === "APPROVED",
  ).length;
  const canWriteMedicines = [
    "Admin",
    "Pharmacist",
    "Inventory Manager",
  ].includes(session.user.role);
  const canReceiveStock = ["Admin", "Pharmacist", "Inventory Manager"].includes(
    session.user.role,
  );
  const canManageSuppliers = ["Admin", "Inventory Manager"].includes(
    session.user.role,
  );
  const canWriteStock = [
    "Admin",
    "Pharmacist",
    "Inventory Manager",
    "Staff",
  ].includes(session.user.role);
  const canAcknowledgeAlerts = [
    "Admin",
    "Pharmacist",
    "Inventory Manager",
    "Staff",
  ].includes(session.user.role);
  const canViewAudit = ["Admin", "Inventory Manager"].includes(
    session.user.role,
  );
  const canManageUsers = session.user.role === "Admin";
  const canReviewReplenishment = [
    "Admin",
    "Pharmacist",
    "Inventory Manager",
  ].includes(session.user.role);
  const isReadOnlyRole = session.user.role === "Management";
  const filteredMedicines = medicines.filter((medicine) => {
    const search = medicineSearch.trim().toLowerCase();
    return (
      search.length === 0 ||
      medicine.genericName.toLowerCase().includes(search) ||
      medicine.brandName.toLowerCase().includes(search) ||
      medicine.barcode?.toLowerCase().includes(search)
    );
  });
  const filteredSuppliers = suppliers.filter((supplier) =>
    supplier.name.toLowerCase().includes(supplierSearch.trim().toLowerCase()),
  );

  const handleReplenishmentDecision = async (
    medicineId: number,
    decision: Exclude<ReplenishmentDecision, "PENDING">,
  ) => {
    setSavingReplenishmentDecision(true);
    try {
      const response = await apiFetch(
        "/api/v1/reports/replenishment/decision",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify({ medicineId, decision }),
        },
      );
      const result = (await response.json()) as {
        success?: boolean;
        data?: {
          medicineId: number;
          review: NonNullable<ReplenishmentRecommendation["review"]>;
        };
        error?: string | ApiErrorPayload;
      };
      const savedReview = result.data?.review;
      if (!response.ok || !result.success || !savedReview) {
        throw new Error(
          extractErrorMessage(
            result.error,
            "Unable to save the replenishment decision.",
          ),
        );
      }
      setReplenishment((current) =>
        current.map((item) =>
          item.medicineId === medicineId
            ? { ...item, review: savedReview }
            : item,
        ),
      );
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to save the replenishment decision.",
      );
    } finally {
      setSavingReplenishmentDecision(false);
    }
  };

  const isOverview = activeNavTab === "all";
  const showOverviewOr = (...ids: string[]) =>
    isOverview || ids.includes(activeNavTab);
  const showOnly = (...ids: string[]) => ids.includes(activeNavTab);

  const sidebarNavGroups: {
    group: string;
    items: { id: string; label: string; badge?: string }[];
  }[] = [
    {
      group: "Workspace",
      items: [{ id: "all", label: "Overview" }],
    },
    {
      group: "01 · Operations",
      items: [
        {
          id: "section-alerts",
          label: "Alerts",
          badge: alerts.length > 0 ? `${alerts.length}` : undefined,
        },
        {
          id: "section-replenishment",
          label: "Replenishment Queue",
          badge: pendingReviewCount > 0 ? `${pendingReviewCount}` : undefined,
        },
      ],
    },
    {
      group: "02 · Intelligence",
      items: [
        {
          id: "section-forecast",
          label: "Demand Forecast",
          badge: queuedRiskCount > 0 ? `${queuedRiskCount}` : undefined,
        },
        {
          id: "section-analytics",
          label: "ML & Analytics",
          badge: adminStatistics ? "Live" : undefined,
        },
      ],
    },
    {
      group: "03 · Catalog",
      items: [
        {
          id: "section-medicines",
          label: "Formulary Catalog",
          badge: `${medicines.length}`,
        },
      ],
    },
    {
      group: "04 · Ledger & Admin",
      items: [
        { id: "section-categories", label: "Categories" },
        { id: "section-suppliers", label: "Suppliers" },
        { id: "section-purchases", label: "Purchase Orders" },
        { id: "section-batches", label: "Batches & Expiry" },
        { id: "section-transactions", label: "Stock Movements" },
        ...(canViewAudit
          ? [{ id: "section-audit", label: "Audit Trail" }]
          : []),
        ...(canManageUsers
          ? [{ id: "section-users", label: "User Management" }]
          : []),
      ],
    },
    {
      group: "05 · System & Account",
      items: [{ id: "section-settings", label: "Settings" }],
    },
  ];

  const activeSectionLabel =
    sidebarNavGroups
      .flatMap((group) => group.items)
      .find((item) => item.id === activeNavTab)?.label ?? "Section";

  return (
    <div
      className={`dashboard-shell min-h-screen ${
        userPreferences.tableDensity === "compact" ? "density-compact" : ""
      }`}
    >
      <div className="dashboard-layout">
        <aside className="telemetry-sidebar">
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between gap-2.5 px-1 py-1 lg:px-4 lg:py-3.5 lg:border-b lg:border-teal-600/60 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="auth-mark shrink-0">
                  <span />
                  <span />
                  <span />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white tracking-tight truncate">
                    {workspaceSettings.pharmacyName || "PharmaSense"}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-300 shrink-0" />
                    <span className="text-[11px] font-medium text-teal-100/90 truncate">
                      Dispensary Active
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open mobile menu"
                className="lg:hidden !min-h-0 flex items-center gap-2 rounded-full border border-teal-200/35 bg-white/15 !pl-1.5 !pr-2.5 !py-1 shrink-0 max-w-[52%] hover:bg-white/25"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-50 border border-teal-200 text-[10px] font-semibold text-teal-900">
                  {session.user.name
                    .split(" ")
                    .map((part) => part.charAt(0))
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()}
                </span>
                <div className="min-w-0 leading-tight text-left">
                  <p className="text-[11px] font-semibold text-white truncate">
                    {session.user.name}
                  </p>
                  <p className="text-[10px] text-teal-100/90 truncate">
                    {session.user.role}
                  </p>
                </div>
              </button>
            </div>

            <nav ref={sidebarNavRef} aria-label="Workspace navigation" className="telemetry-sidebar-nav">
              {sidebarNavGroups.map((group) => (
                <div key={group.group} className="contents lg:block">
                  <p className="telemetry-sidebar-group-label">{group.group}</p>
                  {group.items.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => navigateToSection(tab.id)}
                      className={`sidebar-nav-item ${
                        activeNavTab === tab.id ? "active" : ""
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span className={activeNavTab === tab.id ? "text-teal-700" : "text-teal-100/90"}>
                          <NavIcon id={tab.id} />
                        </span>
                        <span className="truncate">{tab.label}</span>
                      </span>
                      {tab.badge && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                            tab.id === "section-alerts"
                              ? "bg-rose-500 text-white border border-rose-400"
                              : activeNavTab === tab.id
                                ? "bg-teal-100 text-teal-800"
                                : "bg-white/15 text-teal-50"
                          }`}
                        >
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </div>

          <button
            type="button"
            onClick={() => navigateToSection("section-settings")}
            title="Open Settings"
            className="hidden lg:flex w-full items-center gap-2.5 shrink-0 border-t border-teal-600/60 bg-teal-950/30 px-4 py-3 text-left transition hover:bg-teal-950/50 !rounded-none"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-50 border border-teal-200 text-xs font-semibold text-teal-900">
              {session.user.name
                .split(" ")
                .map((part) => part.charAt(0))
                .join("")
                .slice(0, 2)
                .toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">
                {session.user.name}
              </p>
              <p className="text-[11px] text-teal-100/90 truncate">
                {session.user.role} · Settings
              </p>
            </div>
          </button>
        </aside>

        <div className="dashboard-main">
      {barcodeScannerOpen && !formOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 mobile-sheet-modal flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeBarcodeScanner();
          }}
        >
          <div
            className="barcode-scanner-panel w-full max-w-2xl my-auto max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="barcode-scanner-title"
          >
            <div className="barcode-scanner-header">
              <div>
                <p className="auth-eyebrow">Medicine identification</p>
                <h3 id="barcode-scanner-title">Scan barcode or QR code</h3>
              </div>
              <div className="flex items-center gap-2">
                {scanResult && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanResult(null);
                      setScanLookupError("");
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Scan another
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeBarcodeScanner}
                  className="barcode-scanner-close"
                >
                  Close
                </button>
              </div>
            </div>

            {!scanResult && (
              <>
                <BarcodeScanner
                  embedded
                  onDetected={(value) => {
                    if (userPreferences.autoLookupOnScan) {
                      void handleGlobalScanLookup(value, scanHint);
                    } else {
                      setScanManualCode(value);
                    }
                  }}
                  onClose={closeBarcodeScanner}
                />

                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleGlobalScanLookup(scanManualCode, scanHint);
                  }}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5"
                >
                  <p className="text-xs font-semibold text-slate-700">
                    Or enter / paste a barcode or QR payload manually
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      value={scanManualCode}
                      onChange={(event) => setScanManualCode(event.target.value)}
                      placeholder="e.g. PS-DEMO-001, 0300090012345, or QR text"
                      aria-label="Barcode or QR code value"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
                    />
                    <input
                      value={scanHint}
                      onChange={(event) => setScanHint(event.target.value)}
                      placeholder="Optional label hint (e.g. Paracetamol 500mg)"
                      aria-label="Optional medicine hint"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={scanLookupLoading || !scanManualCode.trim()}
                      className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      {scanLookupLoading ? "Identifying..." : "Identify medicine"}
                    </button>
                  </div>
                </form>
              </>
            )}

            {scanLookupLoading && (
              <p role="status" className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">
                Looking up scanned code in PharmaSense catalog & OpenAI medicine reference...
              </p>
            )}

            {scanLookupError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {scanLookupError}
              </p>
            )}

            {scanResult && (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono text-slate-700 break-all">
                      Scanned: {scanResult.scannedCode}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold uppercase text-slate-600">
                        {scanResult.parsed.format.replace(/_/g, " ")}
                      </span>
                      {scanResult.aiLookup.details && (
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase ${
                            scanResult.aiLookup.details.confidence === "high"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : scanResult.aiLookup.details.confidence === "medium"
                                ? "border-amber-200 bg-amber-50 text-amber-700"
                                : "border-slate-200 bg-white text-slate-600"
                          }`}
                        >
                          {scanResult.aiLookup.details.confidence} confidence
                        </span>
                      )}
                    </div>
                  </div>
                  {(scanResult.parsed.normalizedBarcode ||
                    scanResult.parsed.resolvedUrl ||
                    scanResult.parsed.batchNumber ||
                    scanResult.parsed.expiryDate ||
                    scanResult.parsed.serialNumber) && (
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 pt-1">
                      {scanResult.parsed.resolvedUrl && (
                        <a
                          href={scanResult.parsed.resolvedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 font-semibold text-teal-800 hover:bg-teal-100"
                        >
                          Open QR verification link ↗
                        </a>
                      )}
                      {scanResult.parsed.normalizedBarcode && (
                        <span>
                          Barcode/GTIN: <strong className="font-mono text-slate-800">{scanResult.parsed.normalizedBarcode}</strong>
                        </span>
                      )}
                      {scanResult.parsed.batchNumber && (
                        <span>
                          Batch/Lot: <strong className="font-mono text-slate-800">{scanResult.parsed.batchNumber}</strong>
                        </span>
                      )}
                      {scanResult.parsed.expiryDate && (
                        <span>
                          Expiry: <strong className="font-mono text-slate-800">{scanResult.parsed.expiryDate}</strong>
                        </span>
                      )}
                      {scanResult.parsed.serialNumber && (
                        <span>
                          Serial: <strong className="font-mono text-slate-800">{scanResult.parsed.serialNumber}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {scanResult.inventoryMatch ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
                          In PharmaSense Catalog
                        </p>
                        <h4 className="text-base font-bold text-slate-900">
                          {scanResult.inventoryMatch.brandName} ({scanResult.inventoryMatch.genericName})
                        </h4>
                      </div>
                      <span className="rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white">
                        Stock: {scanResult.inventoryMatch.totalStock} {scanResult.inventoryMatch.unit}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-700 pt-1">
                      <div>
                        <span className="text-slate-500 block">Category</span>
                        <strong>{scanResult.inventoryMatch.categoryName ?? "General"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Dosage / form</span>
                        <strong>{scanResult.inventoryMatch.dosageForm ?? "Standard"}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Active batches</span>
                        <strong>{scanResult.inventoryMatch.activeBatchCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Next expiry</span>
                        <strong>
                          {scanResult.inventoryMatch.nextExpiryDate
                            ? scanResult.inventoryMatch.nextExpiryDate.slice(0, 10)
                            : "None"}
                        </strong>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600">
                    Not currently in your local PharmaSense inventory catalog.
                  </div>
                )}

                {scanResult.aiLookup.status === "not_configured" && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    AI medicine details are unavailable locally because <code>OpenAPI_KEY</code> is not configured on this API instance.
                  </p>
                )}

                {scanResult.aiLookup.status === "error" && (
                  <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                    {scanResult.aiLookup.error ?? "OpenAI lookup failed for this scan."}
                  </p>
                )}

                {scanResult.aiLookup.details && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
                          {scanResult.aiLookup.status === "ok"
                            ? `AI Medicine Reference (${scanResult.aiLookup.model ?? "OpenAI"})`
                            : "Reference Monograph (openFDA / Catalog fallback)"}
                        </p>
                        <h4 className="text-base font-bold text-slate-900">
                          {scanResult.aiLookup.details.identified
                            ? [scanResult.aiLookup.details.brandName, scanResult.aiLookup.details.genericName]
                                .filter(Boolean)
                                .join(" · ")
                            : "Exact packaging match needs a label hint"}
                        </h4>
                      </div>
                      {scanResult.aiLookup.details.therapeuticClass && (
                        <span className="rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 text-xs font-medium text-teal-800">
                          {scanResult.aiLookup.details.therapeuticClass}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600">
                      {scanResult.aiLookup.details.identificationBasis}
                    </p>

                    {scanResult.aiLookup.details.identified && (
                      <div className="space-y-2.5 text-xs text-slate-700">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5">
                          <div>
                            <span className="text-slate-500 block">Manufacturer</span>
                            <strong>{scanResult.aiLookup.details.manufacturer ?? "See box label"}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Dosage / form</span>
                            <strong>{scanResult.aiLookup.details.dosageForm ?? "N/A"}</strong>
                          </div>
                          <div>
                            <span className="text-slate-500 block">Suggested category</span>
                            <strong>{scanResult.aiLookup.details.suggestedCategory ?? "General"}</strong>
                          </div>
                        </div>

                        {scanResult.aiLookup.details.activeIngredients.length > 0 && (
                          <div>
                            <span className="font-semibold text-slate-800">Active ingredients: </span>
                            {scanResult.aiLookup.details.activeIngredients.join(", ")}
                          </div>
                        )}

                        {scanResult.aiLookup.details.indications.length > 0 && (
                          <div>
                            <span className="font-semibold text-slate-800">Common uses: </span>
                            {scanResult.aiLookup.details.indications.join("; ")}
                          </div>
                        )}

                        {scanResult.aiLookup.details.usageNotes && (
                          <div>
                            <span className="font-semibold text-slate-800">Administration & usage: </span>
                            {scanResult.aiLookup.details.usageNotes}
                          </div>
                        )}

                        {scanResult.aiLookup.details.storageConditions && (
                          <div>
                            <span className="font-semibold text-slate-800">Storage: </span>
                            {scanResult.aiLookup.details.storageConditions}
                          </div>
                        )}

                        {scanResult.aiLookup.details.warnings.length > 0 && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
                            <span className="font-semibold block mb-1">Key warnings:</span>
                            <ul className="list-disc pl-4 space-y-0.5">
                              {scanResult.aiLookup.details.warnings.map((warning) => (
                                <li key={warning}>{warning}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-2">
                      {scanResult.aiLookup.details.disclaimer}
                    </p>
                  </div>
                )}

                {!scanResult.aiLookup.details?.identified && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                    <p className="text-xs text-slate-600">
                      Opaque tracking QR links or retail barcodes (such as 1mg QR shortlinks) do not encode the medicine name. Enter the brand or generic name printed on the box below to look up free openFDA drug details.
                    </p>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleGlobalScanLookup(scanResult.scannedCode, scanHint);
                      }}
                      className="flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        value={scanHint}
                        onChange={(event) => setScanHint(event.target.value)}
                        placeholder="Type printed brand/generic name (e.g. Amoxicillin, Paracetamol)..."
                        aria-label="Packaging hint for medicine lookup"
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800"
                      />
                      <button
                        type="submit"
                        disabled={scanLookupLoading || !scanHint.trim()}
                        className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        Identify with hint
                      </button>
                    </form>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMedicineSearch(
                        scanResult.inventoryMatch?.barcode ??
                          scanResult.parsed.normalizedBarcode ??
                          scanResult.scannedCode,
                      );
                      closeBarcodeScanner();
                      navigateToSection("section-medicines");
                    }}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Filter in Catalog
                  </button>
                  {canWriteMedicines && !scanResult.inventoryMatch && (
                    <button
                      type="button"
                      onClick={() => applyScanResultToNewMedicine(scanResult)}
                      className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      Pre-fill Add Medicine
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <header className="dashboard-header px-4 py-3 sm:px-6">
        <div className="max-w-[1400px] mx-auto flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <h1 className="text-base font-semibold text-slate-900 sm:text-lg tracking-tight whitespace-nowrap">
              Inventory command center
            </h1>
            <span
              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${roleMeta.tone}`}
            >
              {session.user.role}
            </span>
            <span className="hidden sm:inline text-xs font-medium text-teal-900/75 truncate">
              {roleMeta.accessLabel}
            </span>
          </div>

          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 w-full xl:w-auto">
            <div className="relative flex items-center flex-1 min-w-[215px] sm:flex-initial">
              <svg className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={topCatalogSearchRef}
                type="text"
                value={medicineSearch}
                onChange={(e) => {
                  setMedicineSearch(e.target.value);
                  if (e.target.value.length > 0 && activeNavTab !== "section-medicines") {
                    navigateToSection("section-medicines");
                  }
                }}
                placeholder="Search catalog (Cmd+K)..."
                className="catalog-search-input w-full sm:w-60 text-xs rounded-lg border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
              />
              <kbd className="hidden sm:inline-block absolute right-1.5 px-1 py-0.5 text-[9px] font-mono text-slate-400 bg-slate-50 border border-slate-200 rounded pointer-events-none">
                ⌘K
              </kbd>
            </div>
            <button
              type="button"
              onClick={openBarcodeScanner}
              aria-label="Scan Barcode"
              className="scan-code-button flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
              title="Scan Barcode (Cmd+B)"
            >
              <svg className="w-3.5 h-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 7V5a2 2 0 0 1 2-2h2" />
                <path d="M17 3h2a2 2 0 0 1 2 2v2" />
                <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
                <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
                <line x1="7" y1="12" x2="17" y2="12" />
              </svg>
              <span className="sm:hidden">Scan</span>
              <span className="hidden sm:inline">Scan Barcode</span>
              <span className="hidden sm:inline text-[9px] font-mono px-1 rounded bg-slate-100 border border-slate-200 text-slate-500">⌘B</span>
            </button>
            <button
              type="button"
              onClick={() => navigateToSection("section-settings")}
              className={`hidden sm:inline-flex rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
                activeNavTab === "section-settings"
                  ? "border-teal-700 bg-teal-700 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              Account settings
            </button>
            <button
              onClick={() => void handleLogout()}
              className="hidden sm:inline-flex rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 whitespace-nowrap transition hover:bg-slate-50 hover:text-slate-900"
            >
              Sign out
            </button>
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="sm:hidden inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50"
            >
              Menu
            </button>
          </div>
        </div>
      </header>

          <div className="dashboard-container p-4 pb-24 sm:p-5 sm:pb-24 lg:p-6">
        {activeNavTab !== "section-settings" && (canWriteMedicines || canReceiveStock || canManageSuppliers || canManageUsers) && (
          <div className="mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap min-w-0">
              {canWriteMedicines && (
                <button
                  onClick={openCreateForm}
                  className="shrink-0 whitespace-nowrap rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-semibold text-white transition border border-teal-700"
                >
                  + Add Medicine
                </button>
              )}
              {canReceiveStock && (
                <button
                  onClick={openCreatePurchaseForm}
                  disabled={medicines.length === 0 || suppliers.length === 0}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:text-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 transition disabled:cursor-not-allowed disabled:opacity-45"
                >
                  New Purchase Order
                </button>
              )}
              {canManageSuppliers && (
                <button
                  onClick={openCreateSupplierForm}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  + Supplier
                </button>
              )}
              {canWriteMedicines && (
                <button
                  onClick={() => {
                    setEditingCategory(null);
                    setCategoryForm({ name: "", description: "" });
                    setFormError("");
                    setCategoryFormOpen(true);
                  }}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                >
                  + Category
                </button>
              )}
              {canManageUsers && (
                <button
                  onClick={openCreateUserForm}
                  aria-label="Add a new user"
                  className="shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Add user
                </button>
              )}
              {canManageUsers && (
                <button
                  type="button"
                  onClick={() => {
                    setDemoSeedError("");
                    setDemoCredentialsCopied(false);
                    setDemoSeedOpen(true);
                  }}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100"
                >
                  Load demo data
                </button>
              )}
            </div>
            <span className="hidden lg:inline shrink-0 text-xs text-slate-500">
              {medicines.length} SKUs · {batches.length} batches · {purchases.length} purchases
            </span>
          </div>
        )}

      {!isOverview && (
        <nav aria-label="Section breadcrumb" className="mb-4 flex items-center gap-2 text-xs text-slate-500">
          <button
            type="button"
            onClick={() => navigateToSection("all")}
            className="!min-h-0 !px-2 !py-1 rounded-md border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 hover:text-teal-700"
          >
            ← Overview
          </button>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <span className="font-semibold text-slate-800">{activeSectionLabel}</span>
        </nav>
      )}

      {error && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError("")}
            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusNotice && (
        <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice("")}
            className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {stockFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setStockFormOpen(false);
          }}
        >
          <form
            onSubmit={handleStockSave}
            role="dialog"
            aria-modal="true"
            aria-labelledby="stock-form-title"
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="flex items-center justify-between mb-5 border-b border-slate-200 pb-4">
              <h2 id="stock-form-title" className="text-xl font-bold text-slate-900">
                {stockForm.type === "OUT" ? "Issue stock" : "Adjust stock"}
              </h2>
              <button
                type="button"
                onClick={() => setStockFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            {formScanNotice && (
              <p role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
                {formScanNotice}
              </p>
            )}
            <p className="text-sm text-teal-700 font-medium mb-4">
              {
                batches.find((batch) => String(batch.id) === stockForm.batchId)
                  ?.medicine.genericName
              }{" "}
              - batch{" "}
              {
                batches.find((batch) => String(batch.id) === stockForm.batchId)
                  ?.batchNumber
              }
            </p>
            <label className="block text-sm font-medium text-slate-600 mb-4">
              {stockForm.type === "ADJ"
                ? "Adjustment quantity (+/-)"
                : "Quantity issued"}
              <input
                type="number"
                min={stockForm.type === "OUT" ? "1" : undefined}
                value={stockForm.quantity}
                onChange={(event) =>
                  setStockForm({ ...stockForm, quantity: event.target.value })
                }
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                required
              />
            </label>
            <label className="block text-sm font-medium text-slate-600">
              Reason or notes
              <textarea
                value={stockForm.notes}
                onChange={(event) =>
                  setStockForm({ ...stockForm, notes: event.target.value })
                }
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                rows={3}
                required
              />
            </label>
            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStockFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save movement"}
              </button>
            </div>
          </form>
        </div>
      )}

      {purchaseFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPurchaseFormOpen(false);
          }}
        >
          <form
            onSubmit={handlePurchaseSave}
            role="dialog"
            aria-modal="true"
            aria-labelledby="purchase-form-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="flex items-center justify-between mb-5 border-b border-slate-200 pb-4">
              <div>
                <h2 id="purchase-form-title" className="text-xl font-bold text-slate-900">
                  Create Purchase Order
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Select supplier and ordered quantities to place an order. Batch numbers, dates, and pricing are added when the delivery arrives.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPurchaseFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="block text-sm font-medium text-slate-600">
                Supplier
                <select
                  value={purchaseForm.supplierId}
                  onChange={(event) => {
                    const nextSupplierId = event.target.value;
                    const chosenSupplier = suppliers.find(
                      (supplier) => String(supplier.id) === nextSupplierId,
                    );
                    setPurchaseForm({
                      ...purchaseForm,
                      supplierId: nextSupplierId,
                      supplierEmail: getSupplierEmail(chosenSupplier),
                    });
                  }}
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                >
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-600">
                Supplier email (optional)
                <input
                  type="email"
                  value={purchaseForm.supplierEmail}
                  onChange={(event) =>
                    setPurchaseForm({
                      ...purchaseForm,
                      supplierEmail: event.target.value,
                    })
                  }
                  placeholder="orders@supplier.com"
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                />
              </label>
            </div>

            <div className="mt-5 space-y-4">
              {purchaseForm.items.map((item, index) => (
                <fieldset key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <legend className="font-semibold text-slate-900">Line item {index + 1}</legend>
                    {purchaseForm.items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setPurchaseForm((current) => ({
                          ...current,
                          items: current.items.filter((_, itemIndex) => itemIndex !== index),
                        }))}
                        className="text-sm font-medium text-rose-600 hover:text-rose-700"
                      >
                        Remove item
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="text-sm font-medium text-slate-600">
                      Medicine
                      <select
                        value={item.medicineId}
                        onChange={(event) => updatePurchaseItem(index, "medicineId", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      >
                        <option value="" disabled>Select medicine</option>
                        {medicines.map((medicine) => (
                          <option key={medicine.id} value={medicine.id}>
                            {medicine.genericName} ({medicine.brandName})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-sm font-medium text-slate-600">
                      Quantity to order
                      <input type="number" min="1" value={item.quantity} onChange={(event) => updatePurchaseItem(index, "quantity", event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2" required />
                    </label>
                  </div>
                </fieldset>
              ))}
              <button
                type="button"
                onClick={() => setPurchaseForm((current) => ({
                  ...current,
                  items: [...current.items, emptyPurchaseLine(medicines[0] ? String(medicines[0].id) : "")],
                }))}
                disabled={purchaseForm.items.length >= 100}
                className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-sm font-semibold text-teal-700 hover:bg-teal-100 disabled:opacity-50"
              >
                Add line item
              </button>
            </div>
            <label className="block text-sm font-medium text-slate-600 mt-4">
              Order notes
              <textarea
                value={purchaseForm.notes}
                onChange={(event) =>
                  setPurchaseForm({
                    ...purchaseForm,
                    notes: event.target.value,
                  })
                }
                placeholder="Delivery instructions or supplier PO reference..."
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                rows={2}
              />
            </label>
            <div className="flex flex-wrap justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setPurchaseFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                value="draft"
                disabled={saving}
                className="rounded-lg border border-slate-300 bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save as draft"}
              </button>
              <button
                type="submit"
                value="order"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Sending..." : "Send order to supplier"}
              </button>
            </div>
          </form>
        </div>
      )}

      {receiveOrderForm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReceiveOrderForm(null);
          }}
        >
          <form
            onSubmit={handleReceiveOrderSubmit}
            role="dialog"
            aria-modal="true"
            aria-labelledby="receive-order-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="flex items-center justify-between mb-5 border-b border-slate-200 pb-4">
              <div>
                <h2 id="receive-order-title" className="text-xl font-bold text-slate-900">
                  Receive Order #{receiveOrderForm.purchaseId}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Delivery from {receiveOrderForm.supplierName} — enter batch details, delivered quantities, and prices to add items to stock.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiveOrderForm(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            <div className="space-y-4">
              {receiveOrderForm.items.map((item, index) => (
                <fieldset key={item.purchaseItemId} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <legend className="font-semibold text-slate-900">
                      {item.medicineLabel}
                    </legend>
                    <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                      Ordered: {item.orderedQuantity}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <label className="text-sm font-medium text-slate-600">
                      Batch number
                      <input
                        value={item.batchNumber}
                        onChange={(event) => updateReceiveOrderItem(index, "batchNumber", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      />
                    </label>
                    <label className="text-sm font-medium text-slate-600">
                      Quantity received
                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={(event) => updateReceiveOrderItem(index, "quantity", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      />
                    </label>
                    <label className="text-sm font-medium text-slate-600">
                      Manufacturing date
                      <input
                        type="date"
                        value={item.mfgDate}
                        onChange={(event) => updateReceiveOrderItem(index, "mfgDate", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      />
                    </label>
                    <label className="text-sm font-medium text-slate-600">
                      Expiry date
                      <input
                        type="date"
                        value={item.expiryDate}
                        onChange={(event) => updateReceiveOrderItem(index, "expiryDate", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      />
                    </label>
                    <label className="text-sm font-medium text-slate-600">
                      Purchase price per unit
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.purchasePrice}
                        onChange={(event) => updateReceiveOrderItem(index, "purchasePrice", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      />
                    </label>
                    <label className="text-sm font-medium text-slate-600">
                      Selling price per unit
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.sellingPrice}
                        onChange={(event) => updateReceiveOrderItem(index, "sellingPrice", event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                        required
                      />
                    </label>
                  </div>
                </fieldset>
              ))}
            </div>
            <label className="block text-sm font-medium text-slate-600 mt-4">
              Delivery / invoice notes (optional)
              <textarea
                value={receiveOrderForm.notes}
                onChange={(event) =>
                  setReceiveOrderForm({
                    ...receiveOrderForm,
                    notes: event.target.value,
                  })
                }
                placeholder="Supplier invoice number, package condition, or partial delivery remarks..."
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                rows={2}
              />
            </label>
            <div className="flex flex-wrap justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setReceiveOrderForm(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Adding to stock..." : "Accept & Add Stock"}
              </button>
            </div>
          </form>
        </div>
      )}

      {batchFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBatchFormOpen(false);
          }}
        >
          <form
            onSubmit={handleBatchSave}
            role="dialog"
            aria-modal="true"
            aria-labelledby="batch-form-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="flex items-center justify-between mb-5 border-b border-slate-200 pb-4">
              <div>
                <h2 id="batch-form-title" className="text-xl font-bold text-slate-900">
                  Add Stock Batch
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Add a single batch directly into stock without creating a purchase order.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            {formScanNotice && (
              <p role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
                {formScanNotice}
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="text-sm font-medium text-slate-600">
                Medicine
                <select
                  value={batchForm.medicineId}
                  onChange={(event) =>
                    setBatchForm({
                      ...batchForm,
                      medicineId: event.target.value,
                    })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                >
                  <option value="" disabled>
                    Select medicine
                  </option>
                  {medicines.map((medicine) => (
                    <option key={medicine.id} value={medicine.id}>
                      {medicine.genericName} ({medicine.brandName})
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-600">
                Supplier
                <select
                  value={batchForm.supplierId}
                  onChange={(event) =>
                    setBatchForm({
                      ...batchForm,
                      supplierId: event.target.value,
                    })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                >
                  <option value="" disabled>
                    Select supplier
                  </option>
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-600">
                Batch number
                <input
                  value={batchForm.batchNumber}
                  onChange={(event) =>
                    setBatchForm({
                      ...batchForm,
                      batchNumber: event.target.value,
                    })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Quantity received
                <input
                  type="number"
                  min="0"
                  value={batchForm.quantity}
                  onChange={(event) =>
                    setBatchForm({ ...batchForm, quantity: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Manufacturing date
                <input
                  type="date"
                  value={batchForm.mfgDate}
                  onChange={(event) =>
                    setBatchForm({ ...batchForm, mfgDate: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Expiry date
                <input
                  type="date"
                  value={batchForm.expiryDate}
                  onChange={(event) =>
                    setBatchForm({
                      ...batchForm,
                      expiryDate: event.target.value,
                    })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Purchase price per unit
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={batchForm.purchasePrice}
                  onChange={(event) =>
                    setBatchForm({
                      ...batchForm,
                      purchasePrice: event.target.value,
                    })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Selling price per unit
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={batchForm.sellingPrice}
                  onChange={(event) =>
                    setBatchForm({
                      ...batchForm,
                      sellingPrice: event.target.value,
                    })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
            </div>
            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setBatchFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Adding..." : "Add to stock"}
              </button>
            </div>
          </form>
        </div>
      )}

      {userFormOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setUserFormOpen(false);
          }}
        >
          <form
            onSubmit={handleUserSave}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setUserFormOpen(false);
              }
            }}
            aria-labelledby="user-form-title"
            aria-modal="true"
            role="dialog"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="mb-5 flex items-center justify-between border-b border-slate-200 pb-4">
              <h2
                id="user-form-title"
                className="text-xl font-bold text-slate-900"
              >
                {editingUser ? "Edit user" : "Add user"}
              </h2>
              <button
                type="button"
                onClick={() => setUserFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p
                role="alert"
                className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
              >
                {formError}
              </p>
            )}
            <div className="space-y-4">
              <label className="block text-sm font-medium text-slate-600">
                Name
                <input
                  value={userForm.name}
                  onChange={(event) =>
                    setUserForm({ ...userForm, name: event.target.value })
                  }
                  autoComplete="name"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                  required
                />
              </label>
              <label className="block text-sm font-medium text-slate-600">
                Email
                <input
                  type="email"
                  value={userForm.email}
                  onChange={(event) =>
                    setUserForm({ ...userForm, email: event.target.value })
                  }
                  autoComplete="email"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                  required
                />
              </label>
              <label className="block text-sm font-medium text-slate-600">
                Role
                <select
                  value={userForm.roleId}
                  onChange={(event) =>
                    setUserForm({ ...userForm, roleId: event.target.value })
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                  required
                >
                  <option value="" disabled>
                    Select a role
                  </option>
                  {managedRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
              {editingUser && (
                <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm font-medium text-slate-600">
                  <input
                    type="checkbox"
                    checked={userForm.active}
                    disabled={
                      editingUser.id === session.user.id ||
                      (editingUser.role.name === "Admin" &&
                        editingUser.active &&
                        managedUsers.filter(
                          (user) => user.role.name === "Admin" && user.active,
                        ).length <= 1)
                    }
                    onChange={(event) =>
                      setUserForm({ ...userForm, active: event.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 accent-teal-500"
                  />
                  <span>
                    Account active
                    <span className="mt-1 block text-xs font-normal text-slate-500">
                      Deactivation blocks sign-in and invalidates existing
                      sessions.
                    </span>
                  </span>
                </label>
              )}
              {editingUser && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                  <span className="text-slate-600">Authenticator MFA: {editingUser.mfaEnabled ? "enabled" : "not enrolled"}</span>
                  {editingUser.mfaEnabled && editingUser.id !== session.user.id && (
                    <button type="button" onClick={() => void handleUserMfaReset()} disabled={saving} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 font-semibold text-amber-700 hover:bg-amber-100 disabled:opacity-50">Reset MFA</button>
                  )}
                </div>
              )}
              <div className="block text-sm font-medium text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="user-temp-password">
                    {editingUser
                      ? "Reset password (optional)"
                      : "Temporary password"}
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowTemporaryPassword((current) => !current)}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      {showTemporaryPassword ? "Hide" : "Show"}
                    </button>
                    <button
                      type="button"
                      onClick={generateTemporaryPassword}
                      className="rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-700 hover:bg-teal-100"
                    >
                      Generate
                    </button>
                  </div>
                </div>
                <input
                  id="user-temp-password"
                  type={showTemporaryPassword ? "text" : "password"}
                  value={userForm.password}
                  onChange={(event) =>
                    setUserForm({ ...userForm, password: event.target.value })
                  }
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={100}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2"
                  required={!editingUser}
                />
                <span className="mt-1 block text-xs font-normal text-slate-500">
                  {editingUser
                    ? "Leave blank to keep the current password. Setting a password emails the user."
                    : "Use at least 12 characters. Login details and a reset link will be emailed."}
                </span>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <div>
                {editingUser && editingUser.id !== session.user.id && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleDeleteUser(editingUser)}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Delete user
                  </button>
                )}
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setUserFormOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || managedRoles.length === 0}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingUser
                      ? "Save changes"
                      : "Create user"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {supplierFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSupplierFormOpen(false);
          }}
        >
          <form
            onSubmit={handleSupplierSave}
            role="dialog"
            aria-modal="true"
            aria-labelledby="supplier-form-title"
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="flex items-center justify-between mb-5 border-b border-slate-200 pb-4">
              <h2 id="supplier-form-title" className="text-xl font-bold text-slate-900">
                {editingSupplier ? "Edit supplier" : "Add supplier"}
              </h2>
              <button
                type="button"
                onClick={() => setSupplierFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            {formScanNotice && (
              <p role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
                {formScanNotice}
              </p>
            )}
            <label className="block text-sm font-medium text-slate-600 mb-4">
              Supplier name
              <input
                value={supplierForm.name}
                onChange={(event) =>
                  setSupplierForm({ ...supplierForm, name: event.target.value })
                }
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                required
              />
            </label>
            <label className="block text-sm font-medium text-slate-600 mb-4">
              Supplier email (for purchase orders)
              <input
                type="email"
                value={supplierForm.email}
                onChange={(event) =>
                  setSupplierForm({ ...supplierForm, email: event.target.value })
                }
                placeholder="orders@supplier.com"
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
              />
            </label>
            <label className="block text-sm font-medium text-slate-600">
              Contact details
              <textarea
                value={supplierForm.contactInfo}
                onChange={(event) =>
                  setSupplierForm({
                    ...supplierForm,
                    contactInfo: event.target.value,
                  })
                }
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                rows={3}
              />
            </label>
            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setSupplierFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save supplier"}
              </button>
            </div>
          </form>
        </div>
      )}

      {categoryFormOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCategoryFormOpen(false);
          }}
        >
          <form
            onSubmit={handleCategorySave}
            role="dialog"
            aria-modal="true"
            aria-labelledby="category-form-title"
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="flex items-center justify-between mb-5 border-b border-slate-200 pb-4">
              <h2 id="category-form-title" className="text-xl font-bold text-slate-900">
                {editingCategory ? "Edit category" : "Add category"}
              </h2>
              <button
                type="button"
                onClick={() => setCategoryFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            {formScanNotice && (
              <p role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
                {formScanNotice}
              </p>
            )}
            <label className="block text-sm font-medium text-slate-600 mb-4">
              Category name
              <input
                value={categoryForm.name}
                onChange={(event) =>
                  setCategoryForm({ ...categoryForm, name: event.target.value })
                }
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                required
              />
            </label>
            <label className="block text-sm font-medium text-slate-600">
              Description
              <textarea
                value={categoryForm.description}
                onChange={(event) =>
                  setCategoryForm({
                    ...categoryForm,
                    description: event.target.value,
                  })
                }
                className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                rows={3}
              />
            </label>
            <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCategoryFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save category"}
              </button>
            </div>
          </form>
        </div>
      )}

      {formOpen && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/40 flex items-start justify-center p-4 sm:p-6"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFormOpen(false);
          }}
        >
          <form
            onSubmit={handleMedicineSave}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setFormOpen(false);
                return;
              }
              if (event.key !== "Tab") return;

              const focusableElements =
                event.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                );
              const firstElement = focusableElements[0];
              const lastElement =
                focusableElements[focusableElements.length - 1];
              if (event.shiftKey && document.activeElement === firstElement) {
                event.preventDefault();
                lastElement?.focus();
              } else if (
                !event.shiftKey &&
                document.activeElement === lastElement
              ) {
                event.preventDefault();
                firstElement?.focus();
              }
            }}
            aria-labelledby="medicine-form-title"
            aria-modal="true"
            role="dialog"
            className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 pb-0 sm:p-6 sm:pb-0 shadow-xs"
          >
            <div className="flex items-center justify-between mb-4 sm:mb-5 border-b border-slate-200 pb-3 sm:pb-4">
              <h2
                id="medicine-form-title"
                className="text-xl font-bold text-slate-900"
              >
                {editingMedicine ? "Edit medicine" : "Add medicine"}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            {formError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {formError}
              </p>
            )}
            {formScanNotice && (
              <p role="status" className="mb-4 rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-800">
                {formScanNotice}
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="text-sm font-medium text-slate-600">
                Generic name
                <input
                  ref={medicineNameInputRef}
                  value={form.genericName}
                  onChange={(event) =>
                    setForm({ ...form, genericName: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Brand name
                <input
                  value={form.brandName}
                  onChange={(event) =>
                    setForm({ ...form, brandName: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Manufacturer
                <input
                  value={form.manufacturer}
                  onChange={(event) =>
                    setForm({ ...form, manufacturer: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Dosage / form
                <input
                  value={form.dosageForm}
                  onChange={(event) =>
                    setForm({ ...form, dosageForm: event.target.value })
                  }
                  placeholder="e.g. 500 mg tablet"
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                <span className="flex min-h-[24px] items-center justify-between gap-3">
                  Barcode
                  <button
                    type="button"
                    onClick={() => setBarcodeScannerOpen(true)}
                    className="scan-code-button scan-code-button--compact"
                  >
                    Scan code
                  </button>
                </span>
                <input
                  value={form.barcode}
                  onChange={(event) =>
                    setForm({ ...form, barcode: event.target.value })
                  }
                  placeholder="Scan or enter a barcode"
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                <span className="flex min-h-[24px] items-center">Category</span>
                <select
                  value={form.categoryId}
                  onChange={(event) =>
                    setForm({ ...form, categoryId: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                >
                  <option value="" disabled>
                    Select a category
                  </option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-600">
                Unit
                <input
                  value={form.unit}
                  onChange={(event) =>
                    setForm({ ...form, unit: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="text-sm font-medium text-slate-600">
                Reorder level
                <input
                  type="number"
                  min="0"
                  value={form.reorderLevel}
                  onChange={(event) =>
                    setForm({ ...form, reorderLevel: event.target.value })
                  }
                  className="mt-1.5 w-full border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2"
                  required
                />
              </label>
              <label className="flex items-center gap-3 text-sm font-medium text-slate-600 md:col-span-2">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(event) =>
                    setForm({ ...form, active: event.target.checked })
                  }
                  className="h-4 w-4 accent-teal-500"
                />
                Active medicine
              </label>
            </div>
            {barcodeScannerOpen && (
              <BarcodeScanner
                onDetected={(value) => {
                  void handleFormScanDetected(value);
                }}
                onClose={() => setBarcodeScannerOpen(false)}
              />
            )}
            <div className="sticky bottom-0 -mx-4 sm:-mx-6 mt-5 flex justify-end gap-3 border-t border-slate-200 bg-white px-4 sm:px-6 py-3.5 z-10">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || categories.length === 0}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save medicine"}
              </button>
            </div>
          </form>
        </div>
      )}

      {medicines.length === 0 && !loading && (
        <div className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs  relative overflow-hidden">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Formulary Setup
                </span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 tracking-tight">
                Set up your medicine inventory
              </h3>
              <p className="text-sm text-slate-600 max-w-2xl">
                Add your active pharmaceutical formulations, create a supplier purchase order, or add a stock batch to begin tracking stock levels, automated reorder thresholds, and demand forecasts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {canWriteMedicines && (
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="rounded-xl bg-teal-700 hover:bg-teal-800 px-4 py-2 text-sm font-semibold text-white shadow-sm transition border border-teal-700"
                >
                  Quick Add Formulation
                </button>
              )}
              {canReceiveStock && (
                <button
                  type="button"
                  onClick={openCreatePurchaseForm}
                  className="rounded-xl border border-slate-200 bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition"
                >
                  New Purchase Order
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {isOverview && (
      <div id="section-metrics" className="dashboard-metric-grid grid grid-cols-1 md:grid-cols-4 gap-4 mb-5">
        <div className="rounded-xl border border-teal-200 bg-teal-50/80 p-4 shadow-xs transition hover:border-teal-300">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-teal-900/80">Formulary SKUs</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-teal-700 border border-teal-200/70">
              <NavIcon id="section-medicines" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <p className="metric-value text-2xl font-bold tabular-nums tracking-tight text-slate-900">
              {medicines.length}
            </p>
            <span className="text-xs font-semibold text-teal-700">
              {medicines.filter((m) => m.active).length} Active
            </span>
          </div>
        </div>

        {(() => {
          const criticalAlertCount =
            alerts.filter(
              (alert) =>
                alert.type === "LOW_STOCK" || alert.type === "OUT_OF_STOCK",
            ).length || lowStockCount;
          const hasCriticalAlerts = criticalAlertCount > 0;
          return (
            <div
              className={`rounded-xl border p-4 shadow-xs transition ${
                hasCriticalAlerts
                  ? "border-rose-200 bg-rose-50/85 hover:border-rose-300"
                  : "border-emerald-200 bg-emerald-50/80 hover:border-emerald-300"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className={`text-xs font-semibold ${hasCriticalAlerts ? "text-rose-900/80" : "text-emerald-900/80"}`}>Stock Alerts</span>
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
                    hasCriticalAlerts
                      ? "bg-rose-100 text-rose-600 border-rose-200/70"
                      : "bg-emerald-100 text-emerald-700 border-emerald-200/70"
                  }`}
                >
                  <NavIcon id="section-alerts" />
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <p
                  className={`metric-value text-2xl font-bold tabular-nums tracking-tight ${
                    hasCriticalAlerts ? "text-rose-700" : "text-slate-900"
                  }`}
                >
                  {criticalAlertCount}
                </p>
                <span className={`text-xs font-semibold ${hasCriticalAlerts ? "text-rose-700" : "text-emerald-700"}`}>
                  {hasCriticalAlerts ? "Requires action" : "Within buffer"}
                </span>
              </div>
            </div>
          );
        })()}

        <div
          className={`rounded-xl border p-4 shadow-xs transition ${
            queuedRiskCount > 0
              ? "border-amber-200 bg-amber-50/85 hover:border-amber-300"
              : "border-indigo-200 bg-indigo-50/75 hover:border-indigo-300"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className={`text-xs font-semibold ${queuedRiskCount > 0 ? "text-amber-900/80" : "text-indigo-900/80"}`}>Forecast Watchlist</span>
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
                queuedRiskCount > 0
                  ? "bg-amber-100 text-amber-700 border-amber-200/70"
                  : "bg-indigo-100 text-indigo-700 border-indigo-200/70"
              }`}
            >
              <NavIcon id="section-forecast" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <p className="metric-value text-2xl font-bold tabular-nums tracking-tight text-slate-900">
              {queuedRiskCount}
            </p>
            <span className={`text-xs font-semibold ${queuedRiskCount > 0 ? "text-amber-700" : "text-indigo-700"}`}>
              7-day horizon
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-sky-200 bg-sky-50/85 p-4 shadow-xs transition hover:border-sky-300">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-sky-900/80">Review Queue</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 border border-sky-200/70">
              <NavIcon id="section-replenishment" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <p className="metric-value text-2xl font-bold tabular-nums tracking-tight text-slate-900">
              {pendingReviewCount}
            </p>
            <span className="text-xs font-semibold text-sky-700">
              {pendingReviewCount > 0 ? "Pending sign-off" : `${approvedReviewCount} approved`}
            </span>
          </div>
        </div>
      </div>
      )}

      {/* Section 01: Operational Alerts & Replenishment */}
      {showOverviewOr("section-alerts", "section-replenishment") && (
      <div className="mb-5 space-y-3">
        {!isOverview && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
              <span className="section-kicker">01 · Operations &amp; Triage</span>
              <h2 className="text-base font-semibold text-slate-900 tracking-tight">
                Stock Alerts &amp; Replenishment Queue
              </h2>
            </div>
            {isReadOnlyRole && (
              <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700">
                Read-only oversight view
              </span>
            )}
          </div>
        )}

      <div className={`grid gap-5 items-start ${isOverview ? "grid-cols-1 xl:grid-cols-12" : "grid-cols-1"}`}>
      {showOverviewOr("section-alerts") && (
      <section id="section-alerts" className={`dashboard-section mb-0 bg-rose-50/35 border-rose-200/80 ${isOverview ? "xl:col-span-5" : ""}`}>
        <div className="px-5 py-3.5 border-b border-rose-200/70 bg-rose-50/80 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Inventory alerts</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Active threshold &amp; expiry exceptions
            </p>
          </div>
          {isOverview && alerts.length > 0 ? (
            <button
              type="button"
              onClick={() => navigateToSection("section-alerts")}
              className="text-xs font-semibold text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              View all ({alerts.length})
            </button>
          ) : alerts.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "critical", "warning"] as const).map((level) => {
                const count =
                  level === "all"
                    ? alerts.length
                    : alerts.filter((a) => a.severity === level).length;
                const active = alertSeverityFilter === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setAlertSeverityFilter(level)}
                    className={`!min-h-0 !px-2 !py-1 rounded-md border text-[11px] font-semibold capitalize whitespace-nowrap transition ${
                      active
                        ? "border-rose-300 bg-white text-rose-700 shadow-2xs"
                        : "border-transparent bg-rose-100/70 text-slate-600 hover:bg-white"
                    }`}
                  >
                    {level} ({count})
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        {alerts.length === 0 ? (
          <div className="dashboard-empty-state">
            <span className="dashboard-empty-icon dashboard-empty-icon-success" aria-hidden="true">✓</span>
            <div>
              <p className="dashboard-empty-title">Inventory is clear</p>
              <p>No stock or expiry alerts need attention right now.</p>
            </div>
          </div>
        ) : (
          <div className={`divide-y divide-slate-100 ${!isOverview ? "max-h-[540px] overflow-y-auto" : ""}`}>
            {(isOverview
              ? alerts.slice(0, 5)
              : alerts.filter(
                  (a) => alertSeverityFilter === "all" || a.severity === alertSeverityFilter,
                )
            ).map((alert) => {
              const badgeTone =
                alert.severity === "critical"
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : "bg-amber-50 text-amber-700 border-amber-200";
              return (
                <div
                  key={alert.id}
                  className={`px-5 py-3 border-l-[3px] bg-white/85 flex items-center justify-between gap-3 hover:bg-white transition ${
                    alert.severity === "critical" ? "border-l-rose-500" : "border-l-amber-400"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] font-medium text-slate-900 leading-snug">
                        {alert.message}
                      </p>
                      <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold border ${badgeTone}`}>
                        {alert.type.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      Qty: <span className="text-slate-700 font-medium">{alert.quantity}</span> ·{" "}
                      <span className="capitalize">{alert.status.toLowerCase()}</span>
                    </p>
                  </div>
                  {alert.status === "OPEN" && canAcknowledgeAlerts && (
                    <button
                      onClick={() => void acknowledgeAlert(alert.id)}
                      className="shrink-0 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 text-xs font-medium transition"
                    >
                      Acknowledge
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {showOverviewOr("section-replenishment") && (
      <section id="section-replenishment" className={`dashboard-section mb-0 bg-teal-50/35 border-teal-200/80 ${isOverview ? "xl:col-span-7" : ""}`}>
        <div className="px-5 py-3.5 border-b border-teal-200/70 bg-teal-50/80 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Replenishment recommendations
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Advisory reorder quantities combining recent run-rate and LightGBM 7-day demand
            </p>
          </div>
          {isOverview && replenishmentQueue.length > 0 ? (
            <button
              type="button"
              onClick={() => navigateToSection("section-replenishment")}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 whitespace-nowrap"
            >
              {pendingReviewCount > 0 ? `${pendingReviewCount} Pending` : `View all (${replenishmentQueue.length})`}
            </button>
          ) : pendingReviewCount > 0 ? (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200 whitespace-nowrap">
              {pendingReviewCount} Pending Review
            </span>
          ) : null}
        </div>
        {replenishmentQueue.length === 0 ? (
          <div className="dashboard-empty-state">
            <span className="dashboard-empty-icon dashboard-empty-icon-purple" aria-hidden="true">↗</span>
            <div>
              <p className="dashboard-empty-title">No review actions yet</p>
              <p>Replenishment suggestions will appear when recent demand indicates a stock risk.</p>
            </div>
          </div>
        ) : (
          <div className={`overflow-x-auto bg-white/90 ${!isOverview ? "max-h-[540px] overflow-y-auto" : ""}`}>
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Stock</th>
                  <th>LightGBM</th>
                  <th className="text-right">Order</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(isOverview ? replenishmentQueue.slice(0, 5) : replenishmentQueue).map((item) => {
                  const decision = item.review?.decision ?? "PENDING";
                  const decisionTone = {
                    PENDING: "text-slate-600 bg-slate-100 border-slate-200",
                    APPROVED: "text-emerald-700 bg-emerald-50 border-emerald-200",
                    DISMISSED: "text-amber-700 bg-amber-50 border-amber-200",
                  }[decision];
                  return (
                    <tr key={item.medicineId}>
                      <td>
                        <div className="font-medium text-slate-900">{item.medicineName}</div>
                        {!isOverview && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{item.explanation}</div>
                        )}
                        {item.review && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Reviewed by {item.review.reviewer.name} on{" "}
                            {new Date(item.review.reviewedAt).toLocaleDateString()}
                          </div>
                        )}
                      </td>
                      <td className="tabular-nums whitespace-nowrap">
                        <span className={item.currentUnits <= item.reorderLevel ? "font-semibold text-rose-600" : "text-slate-700"}>
                          {item.currentUnits} units
                        </span>
                        <div className="text-[11px] text-slate-500">{item.averageDailyDemand.toFixed(1)}/day avg</div>
                      </td>
                      <td className="tabular-nums text-slate-700">
                        {item.mlPredictedDailyDemand != null ? (
                          <div>
                            <div className="whitespace-nowrap">
                              LightGBM 7d: {item.mlPredictedDailyDemand.toFixed(2)}/day
                            </div>
                            {item.mlRecommendedUnits != null && (
                              <div className="text-[11px] text-slate-500">
                                {item.mlRecommendedUnits} units projected
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Baseline</span>
                        )}
                      </td>
                      <td className="text-right tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {item.recommendedUnits}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canReviewReplenishment && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleReplenishmentDecision(item.medicineId, "APPROVED")}
                                className="rounded-md bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-45"
                                disabled={savingReplenishmentDecision || decision === "APPROVED"}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReplenishmentDecision(item.medicineId, "DISMISSED")}
                                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                                disabled={savingReplenishmentDecision || decision === "DISMISSED"}
                              >
                                Dismiss
                              </button>
                            </>
                          )}
                          {decision === "APPROVED" && canReceiveStock && (
                            <button
                              type="button"
                              onClick={() => openPurchaseFormForReplenishment(item)}
                              className="rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-700 hover:bg-teal-100"
                            >
                              Create Purchase Order
                            </button>
                          )}
                          {(!canReviewReplenishment || decision !== "PENDING") && (
                            <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold border ${decisionTone}`}>
                              {decision === "PENDING" ? "Pending" : decision === "APPROVED" ? "Approved" : "Dismissed"}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
      </div>
      </div>
      )}

      {isOverview && (() => {
        const highRisk = forecastRisk.filter((r) => r.riskLevel === "HIGH").length;
        const mediumRisk = forecastRisk.filter((r) => r.riskLevel === "MEDIUM").length;
        const lowRisk = forecastRisk.filter((r) => r.riskLevel === "LOW").length;
        const totalRisk = Math.max(1, highRisk + mediumRisk + lowRisk);
        const availUnits = Math.max(0, report?.totalUnits ?? 0);
        const issuedUnits = Math.max(0, report?.issuedUnits ?? 0);
        const totalFlow = Math.max(1, availUnits + issuedUnits);
        const topMini = (report?.topIssuedMedicines ?? []).slice(0, 4);
        const topMiniMax = Math.max(1, ...topMini.map((m) => m.quantityIssued));

        return (
        <section aria-label="Overview Analytics Bar" className="mt-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200/70 bg-indigo-50/45 px-4 py-2.5 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-slate-500">01 · Operations &amp; Triage</span>
              <span className="text-slate-300">|</span>
              <span className="font-semibold text-slate-500">02 · Demand Intelligence &amp; ML:</span>
              <span>{queuedRiskCount} risk SKUs</span>
              <span>·</span>
              <span>{forecastMl?.metrics?.model ?? "Baseline ready"}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigateToSection("section-forecast")}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Demand Forecast
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("section-analytics")}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                ML &amp; Analytics
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("section-medicines")}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Formulary Catalog
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-teal-200">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Stock Mix &amp; Flow
                </p>
                <button
                  type="button"
                  onClick={() => navigateToSection("section-analytics")}
                  className="!min-h-0 !p-0 text-xs font-semibold text-teal-700 hover:text-teal-800 tabular-nums"
                >
                  {availUnits.toLocaleString()} on hand →
                </button>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  style={{ width: `${Math.round((availUnits / totalFlow) * 100)}%` }}
                  className="bg-teal-600"
                  title="Units available"
                />
                <div
                  style={{ width: `${Math.round((issuedUnits / totalFlow) * 100)}%` }}
                  className="bg-sky-500"
                  title="Units issued"
                />
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-teal-600" />
                  Available ({availUnits.toLocaleString()})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-500" />
                  Issued ({issuedUnits.toLocaleString()})
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-rose-200">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Stockout Risk Spectrum
                </p>
                <button
                  type="button"
                  onClick={() => navigateToSection("section-forecast")}
                  className="!min-h-0 !p-0 text-xs font-semibold text-rose-700 hover:text-rose-800 tabular-nums"
                >
                  {highRisk} High · {mediumRisk} Med →
                </button>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  style={{ width: `${Math.round((highRisk / totalRisk) * 100)}%` }}
                  className="bg-rose-500"
                />
                <div
                  style={{ width: `${Math.round((mediumRisk / totalRisk) * 100)}%` }}
                  className="bg-amber-400"
                />
                <div
                  style={{ width: `${Math.round((lowRisk / totalRisk) * 100)}%` }}
                  className="bg-emerald-500"
                />
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  High {highRisk}
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  Watch {mediumRisk}
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  Healthy {lowRisk}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-indigo-200">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Top Dispensary SKUs
                </p>
                <button
                  type="button"
                  onClick={() => navigateToSection("section-medicines")}
                  className="!min-h-0 !p-0 text-[11px] font-semibold text-indigo-700 hover:text-indigo-800"
                >
                  {forecastMl?.available ? "ML Active →" : "Catalog →"}
                </button>
              </div>
              {topMini.length === 0 ? (
                <p className="text-xs text-slate-400 py-1">Awaiting stock issue volume</p>
              ) : (
                <div className="grid grid-cols-4 gap-2 items-end h-11 pt-1">
                  {topMini.map((item) => {
                    const barPct = Math.max(18, Math.round((item.quantityIssued / topMiniMax) * 100));
                    return (
                      <div key={item.medicineId} className="flex flex-col items-center gap-1 h-full justify-end min-w-0">
                        <div className="w-full flex items-end justify-center flex-1 bg-slate-100 rounded-sm overflow-hidden">
                          <div
                            style={{ height: `${barPct}%` }}
                            className="w-full bg-teal-600 rounded-t-sm"
                            title={`${item.medicineName}: ${item.quantityIssued} units`}
                          />
                        </div>
                        <span className="text-[10px] text-slate-600 truncate w-full text-center">
                          {item.medicineName}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
        );
      })()}

      {/* Section 02: Demand Risk & LightGBM Forecasting */}
      {showOnly("section-forecast", "section-analytics") && (
      <div className="mb-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <span className="section-kicker">02 · Demand Intelligence &amp; ML</span>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900 tracking-tight">
              Stockout Risk &amp; LightGBM Demand Forecasting
            </h2>
          </div>
        </div>

      {showOnly("section-forecast") && (
      <section id="section-forecast" className="dashboard-section bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
        <div className="p-6 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">Forecast risk</h2>
            <p className="text-sm text-slate-500 mt-1">
              Prioritized demand-risk overview sorted by urgency and stock cover days.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
            <span className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200">
              {forecastRisk.length} Active SKUs
            </span>
            {forecastRisk.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllForecastRisk((prev) => !prev)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {showAllForecastRisk ? "Show top 6" : `Show all ${forecastRisk.length}`}
              </button>
            )}
          </div>
        </div>
        {forecastRisk.length === 0 ? (
          <div className="dashboard-empty-state">
            <span className="dashboard-empty-icon" aria-hidden="true">◌</span>
            <div>
              <p className="dashboard-empty-title">Forecasting is ready for data</p>
              <p>Issue stock over time to build demand history and surface risk signals here.</p>
            </div>
          </div>
        ) : (() => {
          const priorityRank: Record<ForecastRisk["riskLevel"], number> = {
            HIGH: 0,
            MEDIUM: 1,
            LOW: 2,
            INSUFFICIENT_DATA: 3,
          };
          const sortedRisk = [...forecastRisk].sort(
            (a, b) => priorityRank[a.riskLevel] - priorityRank[b.riskLevel],
          );
          const visibleRisk = showAllForecastRisk ? sortedRisk : sortedRisk.slice(0, 6);
          const riskCounts = {
            HIGH: forecastRisk.filter((r) => r.riskLevel === "HIGH").length,
            MEDIUM: forecastRisk.filter((r) => r.riskLevel === "MEDIUM").length,
            LOW: forecastRisk.filter((r) => r.riskLevel === "LOW").length,
            INSUFFICIENT_DATA: forecastRisk.filter((r) => r.riskLevel === "INSUFFICIENT_DATA").length,
          };
          const runwayItems = sortedRisk
            .filter((r) => r.coverDays !== null)
            .slice(0, 5);
          const maxCover = Math.max(14, ...runwayItems.map((r) => r.coverDays ?? 0));

          return (
          <div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 px-5 pt-5">
              <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-3">
                  Risk tier distribution
                </h3>
                <DonutRing
                  centerValue={`${forecastRisk.length}`}
                  centerLabel="SKUs"
                  segments={[
                    { label: "High risk (<7d cover)", value: riskCounts.HIGH, color: "#ef4444" },
                    { label: "Medium watchlist", value: riskCounts.MEDIUM, color: "#f59e0b" },
                    { label: "Healthy coverage", value: riskCounts.LOW, color: "#10b981" },
                    ...(riskCounts.INSUFFICIENT_DATA > 0
                      ? [{ label: "Insufficient history", value: riskCounts.INSUFFICIENT_DATA, color: "#94a3b8" }]
                      : []),
                  ]}
                />
              </div>

              <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Stock cover runway (days)
                  </h3>
                  <span className="text-[11px] font-medium text-slate-500">
                    7-day critical safety buffer
                  </span>
                </div>
                {runwayItems.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">No active cover-day runway estimates available.</p>
                ) : (
                  <div className="space-y-2.5">
                    {runwayItems.map((item) => {
                      const days = item.coverDays ?? 0;
                      const barPct = Math.min(100, Math.round((days / maxCover) * 100));
                      const barColor =
                        item.riskLevel === "HIGH"
                          ? "bg-rose-500"
                          : item.riskLevel === "MEDIUM"
                            ? "bg-amber-500"
                            : "bg-emerald-500";
                      return (
                        <div key={`runway-${item.medicineId}`} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800 truncate">{item.medicineName}</span>
                            <span className="tabular-nums font-semibold text-slate-700 shrink-0 ml-2">
                              {days.toFixed(1)}d
                            </span>
                          </div>
                          <div className="relative h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              style={{ width: `${Math.max(4, barPct)}%` }}
                              className={`h-full rounded-full ${barColor}`}
                            />
                            <div
                              style={{ left: `${Math.round((7 / maxCover) * 100)}%` }}
                              className="absolute inset-y-0 w-0.5 bg-slate-700/60"
                              title="7-day critical threshold"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

          <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3 max-h-[420px] overflow-y-auto">
            {visibleRisk.map((item) => {
              const riskTone = {
                LOW: "bg-emerald-50 text-emerald-700 border-emerald-200",
                MEDIUM: "bg-amber-50 text-amber-700 border-amber-200",
                HIGH: "bg-rose-50 text-rose-700 border-rose-200",
                INSUFFICIENT_DATA:
                  "bg-slate-100 text-slate-600 border-slate-300",
              }[item.riskLevel];
              const monitoringTone = {
                OK: "bg-emerald-50 text-emerald-700 border-emerald-200",
                WATCH: "bg-amber-50 text-amber-700 border-amber-200",
                INSUFFICIENT_DATA:
                  "bg-slate-100 text-slate-600 border-slate-300",
              }[item.monitoringStatus ?? "OK"];
              const cardTone = {
                LOW: "border-emerald-200/80 border-t-[3px] border-t-emerald-500 bg-gradient-to-b from-emerald-50/45 to-white hover:border-emerald-300",
                MEDIUM: "border-amber-200/80 border-t-[3px] border-t-amber-500 bg-gradient-to-b from-amber-50/50 to-white hover:border-amber-300",
                HIGH: "border-rose-200/80 border-t-[3px] border-t-rose-500 bg-gradient-to-b from-rose-50/55 to-white hover:border-rose-300",
                INSUFFICIENT_DATA:
                  "border-slate-200 border-t-[3px] border-t-slate-400 bg-slate-50 hover:border-slate-300",
              }[item.riskLevel];
              return (
                <div
                  key={item.medicineId}
                  className={`rounded-xl border p-4 transition-all shadow-xs ${cardTone}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {item.medicineName}
                      </p>
                      <p className="text-xs text-slate-500">
                        Current stock: {item.currentStock}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${riskTone}`}
                      >
                        {item.riskLevel}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${monitoringTone}`}
                      >
                        {item.monitoringStatus ?? "OK"}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                    <div>
                      <p className="text-slate-500">Daily demand</p>
                      <p className="mt-0.5 font-semibold text-slate-800 tabular-nums">
                        {item.predictedDailyDemand.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Cover days</p>
                      <p className="mt-0.5 font-semibold text-slate-800 tabular-nums">
                        {item.coverDays === null ? "n/a" : item.coverDays.toFixed(1)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">7d projected</p>
                      <p className="mt-0.5 font-semibold text-slate-800 tabular-nums">
                        {item.projectedStockAfter7Days.toFixed(1)}
                      </p>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-slate-500 pt-2 border-t border-slate-200">{item.message}</p>
                </div>
              );
            })}
          </div>
          </div>
          );
        })()}
      </section>
      )}

      {report && showOnly("section-analytics") && (
        <div id="section-analytics" className="space-y-6">
          {session.user.role === "Admin" && adminStatistics && (() => {
            const received = adminStatistics.last30Days?.unitsReceived ?? 0;
            const issued = adminStatistics.last30Days?.unitsIssued ?? 0;
            const adjusted = adminStatistics.last30Days?.adjustedUnits ?? 0;
            const totalMovement = Math.max(1, received + issued + adjusted);
            const receivedPct = Math.round((received / totalMovement) * 100);
            const issuedPct = Math.round((issued / totalMovement) * 100);
            const adjustedPct = Math.max(0, 100 - receivedPct - issuedPct);

            return (
            <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs  relative overflow-hidden">
              <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-teal-50 text-teal-700 border border-teal-200 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      Operational Oversight
                    </span>
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 tracking-tight">Admin inventory statistics</h2>
                  <p className="text-sm text-slate-500">
                    Full operational totals and recent stock movement, visible only to Admin.
                  </p>
                </div>
                <p className="text-xs text-slate-500 flex items-center gap-1.5 self-start sm:self-end">
                  Updated {new Date(adminStatistics.generatedAt).toLocaleString()}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
                {[
                  ["Users", `${adminStatistics.activeUsers} active / ${adminStatistics.users} total`, "border-t-indigo-500 from-indigo-50/50"],
                  ["Medicines", `${adminStatistics.activeMedicines} active / ${adminStatistics.medicines} total`, "border-t-teal-500 from-teal-50/50"],
                  ["Suppliers", adminStatistics.suppliers, "border-t-sky-500 from-sky-50/50"],
                  ["Batches", adminStatistics.batches, "border-t-violet-500 from-violet-50/50"],
                  ["Open alerts", `${adminStatistics.openAlerts} / ${adminStatistics.alerts}`, "border-t-rose-500 from-rose-50/50"],
                  ["Reviews", adminStatistics.replenishmentReviews, "border-t-amber-500 from-amber-50/50"],
                ].map(([label, value, accent]) => (
                  <div key={String(label)} className={`rounded-xl border border-slate-200 border-t-[3px] bg-gradient-to-b to-white p-4 shadow-xs transition-all ${accent}`}>
                    <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{label}</p>
                    <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">{value}</p>
                  </div>
                ))}
              </div>

              <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5 shadow-inner">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-slate-900 flex items-center gap-2">
                    <span>Last 30 days</span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">Throughput Velocity</span>
                  </h3>
                  <span className="text-xs text-slate-500 hidden sm:inline">Movement Aggregates</span>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="rounded-lg bg-white p-3 border border-slate-200">
                    <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Transactions</p>
                    <p className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{adminStatistics.last30Days?.transactionCount ?? 0}</p>
                  </div>
                  <div className="rounded-lg bg-white p-3 border border-slate-200">
                    <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Units received</p>
                    <p className="mt-1 text-xl font-bold text-emerald-700 tabular-nums">{adminStatistics.last30Days?.unitsReceived ?? 0}</p>
                  </div>
                  <div className="rounded-lg bg-white p-3 border border-slate-200">
                    <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Units issued</p>
                    <p className="mt-1 text-xl font-bold text-sky-700 tabular-nums">{adminStatistics.last30Days?.unitsIssued ?? 0}</p>
                  </div>
                  <div className="rounded-lg bg-white p-3 border border-slate-200">
                    <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Adjusted units</p>
                    <p className="mt-1 text-xl font-bold text-amber-700 tabular-nums">{adminStatistics.last30Days?.adjustedUnits ?? 0}</p>
                  </div>
                </div>

                {/* Visual Proportional Flow Bar */}
                <div className="mt-4 pt-3 border-t border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-2">
                    <span>Stock Movement Ratio</span>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500"></span> Received ({receivedPct}%)</span>
                      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-500"></span> Issued ({issuedPct}%)</span>
                      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500"></span> Adjusted ({adjustedPct}%)</span>
                    </div>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden flex">
                    <div style={{ width: `${receivedPct}%` }} className="bg-emerald-500 transition-all" title="Received" />
                    <div style={{ width: `${issuedPct}%` }} className="bg-sky-500 transition-all" title="Issued" />
                    <div style={{ width: `${adjustedPct}%` }} className="bg-amber-500 transition-all" title="Adjusted" />
                  </div>
                </div>
              </div>
            </section>
          );})()}
          <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs ">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                  Inventory analytics
                </h2>
                <p className="text-sm text-slate-500">
                  Operational metrics from recorded inventory activity.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="bg-gradient-to-b from-sky-50/50 to-white p-5 rounded-xl border border-slate-200 border-t-[3px] border-t-sky-500 transition-all shadow-xs">
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Suppliers</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
                  {report.supplierCount}
                </p>
              </div>
              <div className="bg-gradient-to-b from-violet-50/50 to-white p-5 rounded-xl border border-slate-200 border-t-[3px] border-t-violet-500 transition-all shadow-xs">
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Batches</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
                  {report.batchCount}
                </p>
              </div>
              <div className="bg-gradient-to-b from-emerald-50/50 to-white p-5 rounded-xl border border-slate-200 border-t-[3px] border-t-emerald-500 transition-all shadow-xs">
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Units available</p>
                <p className="text-2xl font-bold text-emerald-700 tabular-nums mt-1">
                  {report.totalUnits}
                </p>
              </div>
              <div className="bg-gradient-to-b from-teal-50/50 to-white p-5 rounded-xl border border-slate-200 border-t-[3px] border-t-teal-600 transition-all shadow-xs">
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Units issued</p>
                <p className="text-2xl font-bold text-teal-700 tabular-nums mt-1">
                  {report.issuedUnits}
                </p>
              </div>
              <div className="bg-gradient-to-b from-indigo-50/50 to-white p-5 rounded-xl border border-slate-200 border-t-[3px] border-t-indigo-500 transition-all shadow-xs">
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Inventory cost</p>
                <p className="text-2xl font-bold text-indigo-700 tabular-nums mt-1">
                  {report.inventoryCost.toFixed(2)}
                </p>
              </div>
            </div>

            <div className="mt-6 grid gap-5 lg:grid-cols-2">
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-5 sm:p-6 shadow-xs">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-bold text-slate-900">
                    Most issued medicines
                  </h3>
                  <span className="text-xs text-teal-700">High Turnover Dispensary Queue</span>
                </div>
                {report.topIssuedMedicines.length === 0 ? (
                  <p className="text-slate-500 text-sm">
                    No stock-out activity has been recorded yet.
                  </p>
                ) : (() => {
                  const maxIssued = Math.max(1, ...report.topIssuedMedicines.map(m => m.quantityIssued));
                  return (
                  <div className="space-y-2.5">
                    {report.topIssuedMedicines.map((medicine, idx) => {
                      const pct = Math.round((medicine.quantityIssued / maxIssued) * 100);
                      return (
                      <div
                        key={medicine.medicineId}
                        className="p-3 rounded-lg bg-white border border-slate-200 transition"
                      >
                        <div className="flex items-center justify-between text-sm mb-1.5">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                              #{idx + 1}
                            </span>
                            <span className="font-medium text-slate-900">
                              {medicine.medicineName}
                            </span>
                          </div>
                          <span className="text-slate-600 text-xs tabular-nums">
                            {medicine.quantityIssued} units issued
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            style={{ width: `${pct}%` }}
                            className="h-full rounded-full bg-teal-600 transition-all"
                          />
                        </div>
                      </div>
                    );})}
                  </div>
                );})()}
              </div>

              <div className="bg-slate-50 rounded-xl border border-slate-200 p-5 sm:p-6 shadow-xs">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-bold text-slate-900">
                    Category stock distribution
                  </h3>
                  <span className="text-xs text-slate-500">Units on hand by therapeutic class</span>
                </div>
                {(() => {
                  const palette = ["#0f766e", "#0284c7", "#6366f1", "#d97706", "#059669"];
                  const categoryTotals = categories.map((cat, idx) => {
                    const units = medicines
                      .filter((m) => m.categoryId === cat.id)
                      .reduce(
                        (sum, m) =>
                          sum + m.batches.reduce((bSum, b) => bSum + Math.max(0, b.quantity), 0),
                        0,
                      );
                    return {
                      label: cat.name,
                      value: units,
                      color: palette[idx % palette.length],
                    };
                  });
                  const totalUnits = categoryTotals.reduce((sum, c) => sum + c.value, 0);
                  if (categoryTotals.length === 0 || totalUnits === 0) {
                    return (
                      <p className="text-slate-500 text-sm">
                        Add categories and receive batches to visualize inventory mix.
                      </p>
                    );
                  }
                  return (
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <DonutRing
                        centerValue={totalUnits.toLocaleString()}
                        centerLabel="Units"
                        segments={categoryTotals}
                      />
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="mt-6 bg-slate-50 rounded-xl border border-slate-200 p-6 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900">Research model evaluation</h3>
                  <p className="mt-1 text-sm text-slate-500">
                    {forecastMl?.metrics?.data_source === "operational"
                      ? "Operational demand evaluation (advisory model; governance sign-off required before autonomous use)."
                      : "Synthetic research data only. These metrics are not production forecasts."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                  {forecastMl?.available && (
                    <span className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {forecastMl.metrics?.data_source === "operational"
                        ? "Operational Model Evaluation"
                        : "Research Model Evaluation"}
                    </span>
                  )}
                  {session.user.role === "Admin" && (
                    <button
                      type="button"
                      onClick={() => void handleRetrainMlModel()}
                      disabled={retrainingMl}
                      className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-700 transition hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {retrainingMl ? "Retraining Python ML..." : "Retrain Python ML model"}
                    </button>
                  )}
                </div>
              </div>
              {mlRetrainMessage && (
                <p className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-700">
                  {mlRetrainMessage}
                </p>
              )}
              {!forecastMl?.available || !forecastMl.metrics ? (
                <p className="mt-3 text-sm text-slate-500">
                  No evaluated research model is currently available.
                </p>
              ) : (() => {
                const mae = forecastMl.metrics.metrics.mae;
                const rmse = forecastMl.metrics.metrics.rmse;
                const baseline = forecastMl.metrics.metrics.baseline_naive_mae;
                const ma7Mae = forecastMl.metrics.metrics.baseline_moving_average_7_mae;
                const improvement = baseline > 0 ? (((baseline - mae) / baseline) * 100).toFixed(1) : "0.0";
                const isOperational = forecastMl.metrics.data_source === "operational";

                return (
                <div className="mt-4 space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Model / dataset</p>
                      <p className="mt-1 font-semibold text-slate-900 text-sm">
                        {forecastMl.metrics.model} / {forecastMl.metrics.dataset}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">MAE / RMSE (units)</p>
                      <p className="mt-1 text-2xl font-bold text-teal-700 tabular-nums">
                        {mae.toFixed(2)} <span className="text-sm font-medium text-slate-500">/ {rmse.toFixed(2)}</span>
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Naive baseline MAE</p>
                      <p className="mt-1 text-2xl font-bold text-slate-600 tabular-nums">
                        {baseline.toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">7-day MA baseline MAE</p>
                      <p className="mt-1 text-2xl font-bold text-slate-600 tabular-nums">
                        {ma7Mae != null ? ma7Mae.toFixed(2) : "n/a"}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-teal-200 bg-teal-50 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-teal-800">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-teal-600 shrink-0" />
                      Model Error Gain: <strong>{improvement}% lower error</strong> vs naive baseline
                      {forecastMl.metrics.data_profile && (
                        <span className="text-slate-600 ml-2">
                          ({forecastMl.metrics.data_profile.rows.toLocaleString()} rows · {forecastMl.metrics.data_profile.medicines} medicines · {forecastMl.metrics.data_profile.unique_days} days)
                        </span>
                      )}
                    </span>
                    <span className="text-slate-600 hidden sm:inline">
                      {isOperational ? "Calibrated on operational demand series" : "Calibrated on synthetic series"}
                    </span>
                  </div>

                  {(forecastMl.metrics.metrics.top_feature_importance?.length > 0 ||
                    (forecastMl.metrics.model_selection?.comparison?.length ?? 0) > 0) && (
                    <div className="grid gap-4 lg:grid-cols-2">
                      {forecastMl.metrics.metrics.top_feature_importance?.length > 0 && (
                        <div className="rounded-xl border border-slate-200 bg-white p-4">
                          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-3">
                            Top signal drivers
                          </h4>
                          <div className="space-y-2">
                            {(() => {
                              const topFeatures = forecastMl.metrics.metrics.top_feature_importance.slice(0, 5);
                              const maxImportance = Math.max(1, ...topFeatures.map((item) => item.importance));
                              return topFeatures.map((item) => (
                                <div key={item.feature} className="space-y-1">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="text-slate-700 font-medium">{item.feature}</span>
                                    <span className="text-slate-500 tabular-nums">{Math.round(item.importance)}</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                    <div
                                      style={{ width: `${Math.round((item.importance / maxImportance) * 100)}%` }}
                                      className="h-full rounded-full bg-teal-600"
                                    />
                                  </div>
                                </div>
                              ));
                            })()}
                          </div>
                        </div>
                      )}

                      {(forecastMl.metrics.model_selection?.comparison?.length ?? 0) > 0 && (
                        <div className="rounded-xl border border-slate-200 bg-white p-4">
                          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-3">
                            Rolling CV model benchmark
                          </h4>
                          <div className="space-y-2">
                            {(() => {
                              const entries = forecastMl.metrics.model_selection!.comparison.slice(0, 5);
                              const maxMae = Math.max(0.01, ...entries.map((e) => e.mean_mae));
                              return entries.map((entry) => {
                                const isSelected = entry.model === forecastMl.metrics!.model;
                                const barPct = Math.max(10, Math.round((entry.mean_mae / maxMae) * 100));
                                return (
                                  <div
                                    key={entry.model}
                                    className={`rounded-lg px-2.5 py-2 text-xs ${
                                      isSelected
                                        ? "bg-teal-50 border border-teal-200 text-teal-800 font-semibold"
                                        : "bg-slate-50 border border-slate-200/80 text-slate-700"
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                      <span className="font-medium truncate">
                                        {entry.model}
                                        {isSelected && " (active)"}
                                      </span>
                                      <span className="tabular-nums text-slate-600 shrink-0">
                                        MAE {entry.mean_mae.toFixed(3)} · RMSE {entry.mean_rmse.toFixed(3)}
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full rounded-full bg-white border border-slate-200/70 overflow-hidden">
                                      <div
                                        style={{ width: `${barPct}%` }}
                                        className={`h-full rounded-full ${isSelected ? "bg-teal-600" : "bg-slate-400"}`}
                                      />
                                    </div>
                                  </div>
                                );
                              });
                            })()}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );})()}
            </div>

            <div className="mt-6 bg-slate-50 rounded-xl border border-slate-200 p-6 shadow-xs">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h3 className="font-bold text-slate-900">Forecast baseline</h3>
                  <p className="text-sm text-slate-500 mt-1">
                    Model evaluation and next-period demand outlook.
                  </p>
                </div>
                <label className="text-sm text-slate-600">
                  <span className="sr-only">Select forecast item</span>
                  <select
                    value={effectiveForecastMedicineId ?? ""}
                    onChange={(event) =>
                      setSelectedForecastMedicineId(Number(event.target.value))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-2 md:w-64 focus:border-teal-600 focus:outline-none"
                    disabled={medicines.length === 0}
                  >
                    {medicines.map((medicine) => (
                      <option key={medicine.id} value={medicine.id}>
                        {medicine.genericName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {!forecastBaseline ? (
                <p className="mt-4 text-slate-500 text-sm">
                  Forecast baseline is unavailable for the selected medicine.
                </p>
              ) : (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs uppercase tracking-[0.16em] text-slate-500">
                        MAE
                      </p>
                      <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                        {forecastBaseline.evaluation?.mae == null
                          ? "n/a"
                          : Number(forecastBaseline.evaluation.mae).toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs uppercase tracking-[0.16em] text-slate-500">
                        Observations
                      </p>
                      <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                        {forecastBaseline.evaluation?.observations ?? 0}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs uppercase tracking-[0.16em] text-slate-500">
                        Status
                      </p>
                      <p className="mt-1 text-lg font-bold text-teal-700 tabular-nums flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        {forecastBaseline.evaluation?.readiness?.status ===
                        "READY_FOR_BASELINE"
                          ? "Ready"
                          : "Insufficient history"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold text-slate-900">
                        LightGBM next-day prediction
                        {effectiveLightGbmPrediction?.model && (
                          <span className="ml-2 text-xs font-normal text-indigo-700">
                            ({effectiveLightGbmPrediction.model})
                          </span>
                        )}
                      </h4>
                      <span className="rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-xs font-medium text-indigo-700">
                        {!effectiveLightGbmPrediction
                          ? "Model unavailable"
                          : effectiveLightGbmPrediction.trainingDataSource === "synthetic"
                            ? "Synthetic training data"
                            : "Operational training data"}
                      </span>
                    </div>
                    {!selectedLightGbmForecast ? (
                      <p className="mt-2 text-sm text-slate-600">
                        The model prediction is unavailable. Check the API model artifact and try again.
                      </p>
                    ) : selectedLightGbmForecast.status === "READY" ? (
                      <div className="mt-2 space-y-1 text-sm text-slate-700">
                        <p>
                          Predicted demand for {selectedLightGbmForecast.forecastDate}: {" "}
                          <strong className="text-teal-700">{selectedLightGbmForecast.predictedQuantity?.toFixed(2)} units</strong>
                          <span className="ml-2 text-indigo-700">
                            ({selectedLightGbmForecast.historyDays} history days, {selectedLightGbmForecast.demandDays} active demand days)
                          </span>
                        </p>
                        {selectedLightGbmForecast.predictedAverageDailyDemand != null && (
                          <p className="text-xs text-slate-600">
                            7-day LightGBM average outlook:{" "}
                            <strong className="text-indigo-700">{selectedLightGbmForecast.predictedAverageDailyDemand.toFixed(2)} units/day</strong>
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-slate-500">
                        Not enough recorded demand for this medicine. The model needs 30 days of history.
                      </p>
                    )}
                    {effectiveLightGbmPrediction?.trainingDataSource === "synthetic" && (
                      <p className="mt-2 text-xs text-indigo-700/80">
                        Demo inference uses this medicine's recent stock issues, but the model was trained on synthetic data and is not production-calibrated.
                      </p>
                    )}
                  </div>

                  <div className="mt-6">
                    <h4 className="font-semibold text-slate-900 mb-3 flex items-center justify-between">
                      <span>Next {forecastBaseline.forecast.length} day forecast</span>
                      <span className="text-xs text-slate-500">LightGBM ML vs 7-day moving average</span>
                    </h4>
                    <ForecastTrajectoryChart
                      points={forecastBaseline.forecast.map((point, index) => {
                        const mlPoint =
                          selectedLightGbmForecast?.status === "READY"
                            ? selectedLightGbmForecast.horizonForecast?.[index]
                            : undefined;
                        return {
                          dateLabel: new Date(mlPoint?.date ?? point.date).toLocaleDateString(
                            undefined,
                            { month: "short", day: "numeric" },
                          ),
                          baseline: Number(point.predictedQuantity ?? 0),
                          ml: mlPoint?.predictedQuantity,
                        };
                      })}
                    />
                    <div className="space-y-2">
                      {forecastBaseline.forecast.map((point, index) => {
                        const mlPoint = selectedLightGbmForecast?.status === "READY"
                          ? selectedLightGbmForecast.horizonForecast?.[index]
                          : undefined;
                        return (
                          <div
                            key={`${forecastBaseline.medicineId}-${point.date}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                          >
                            <span className="font-medium text-slate-700">
                              {new Date(mlPoint?.date ?? point.date).toLocaleDateString()}
                            </span>
                            <div className="flex items-center gap-4 tabular-nums">
                              {mlPoint && (
                                <span className="text-indigo-700 font-semibold">
                                  ML: {mlPoint.predictedQuantity.toFixed(2)} units
                                </span>
                              )}
                              <span className="text-teal-700 font-semibold">
                                Baseline: {Number(point.predictedQuantity ?? 0).toFixed(2)} units
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      )}
      </div>
      )}

      {/* Section 03: Formulary Catalog */}
      {showOnly("section-medicines") && (
      <div className="mb-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between mb-4">
          <div>
            <p className="section-kicker">03 · Formulary Catalog</p>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Medicine Inventory & Reorder Thresholds
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-500">
            Showing {filteredMedicines.length} of {medicines.length} items
          </span>
        </div>

      <div id="section-medicines" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
        <div className="p-6 border-b border-slate-200 bg-slate-50 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Inventory Overview
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Comprehensive catalog of pharmaceutical formulations and current stock levels
            </p>
          </div>
          <label className="text-sm text-slate-600">
            <span className="sr-only">Search medicines</span>
            <input
              type="search"
              value={medicineSearch}
              onChange={(event) => setMedicineSearch(event.target.value)}
              placeholder="Search by name or barcode"
              className="w-full md:w-80 border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2 text-sm focus:border-teal-400 focus:outline-none"
            />
          </label>
        </div>
        <div className="overflow-x-auto overflow-y-auto max-h-[440px]">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Generic Name</th>
                <th className="px-6 py-4">Brand Name</th>
                <th className="px-6 py-4">Manufacturer</th>
                <th className="px-6 py-4">Unit</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4">Reorder Level</th>
                {canWriteMedicines && <th className="px-6 py-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td
                    colSpan={canWriteMedicines ? 7 : 6}
                    className="inventory-empty-cell"
                  >
                    Loading inventory data...
                  </td>
                </tr>
              ) : filteredMedicines.length === 0 && !error ? (
                <tr>
                  <td
                    colSpan={canWriteMedicines ? 7 : 6}
                    className="inventory-empty-cell"
                  >
                    {medicines.length === 0
                      ? "No medicines have been added yet."
                      : "No medicines match this search."}
                  </td>
                </tr>
              ) : (
                filteredMedicines.map((med) => (
                  <tr key={med.id} className="hover:bg-slate-50 transition">
                    <td className="px-6 py-4 font-semibold text-slate-900">
                      {med.genericName}
                    </td>
                    <td className="px-6 py-4 text-slate-600 text-sm">{med.brandName}</td>
                    <td className="px-6 py-4 text-slate-500 text-sm">
                      {med.manufacturer || "-"}
                    </td>
                    <td className="px-6 py-4 text-slate-600 text-sm">{med.unit}</td>
                    <td className="px-6 py-4">
                      {med.active ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Active
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-slate-600 text-sm">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className={availableMedicineUnits(med) <= med.reorderLevel ? "text-rose-600 font-bold" : availableMedicineUnits(med) <= med.reorderLevel * 2 ? "text-amber-700 font-semibold" : "text-teal-700 font-semibold"}>
                            {availableMedicineUnits(med)}
                          </span>
                          <span className="text-slate-500">/</span>
                          <span className="text-slate-500">{med.reorderLevel}</span>
                        </div>
                        <div className="w-20 h-1 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              availableMedicineUnits(med) <= med.reorderLevel
                                ? "bg-rose-500"
                                : availableMedicineUnits(med) <= med.reorderLevel * 2
                                ? "bg-amber-400"
                                : "bg-teal-400"
                            }`}
                            style={{
                              width: `${Math.min(100, (availableMedicineUnits(med) / Math.max(med.reorderLevel * 2.5, 1)) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    {canWriteMedicines && (
                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={() => openEditForm(med)}
                          className="text-teal-700 hover:text-teal-700 font-medium"
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
      )}

      {/* Section 04: Ledger & Administration */}
      {showOnly(
        "section-categories",
        "section-suppliers",
        "section-purchases",
        "section-batches",
        "section-transactions",
        "section-audit",
        "section-users",
      ) && (
      <div className="mb-8 space-y-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="section-kicker">04 · Ledger & Administration</p>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              Master Data, Stock Ledgers & Governance
            </h2>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {batches.length} batches · {purchases.length} purchases · {transactions.length} movements
          </span>
        </div>

          {showOnly("section-categories") && (
          <section id="section-categories" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
            <div className="p-6 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">Categories</h2>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                {categories.length}
              </span>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[320px]">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4">Category</th>
                    <th className="px-6 py-4">Description</th>
                    {canWriteMedicines && <th className="px-6 py-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {categories.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canWriteMedicines ? 3 : 2}
                        className="px-6 py-8 text-center text-slate-500"
                      >
                        No categories have been added yet.
                      </td>
                    </tr>
                  ) : (
                    categories.map((category) => (
                      <tr key={category.id} className="hover:bg-slate-50 transition">
                        <td className="px-6 py-4 font-semibold text-slate-900">
                          {category.name}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {category.description || "-"}
                        </td>
                        {canWriteMedicines && (
                          <td className="px-6 py-4 text-right">
                            <button
                              onClick={() => openEditCategoryForm(category)}
                              className="text-teal-700 hover:text-teal-700 font-medium"
                            >
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {showOnly("section-suppliers") && (
          <section id="section-suppliers" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
            <div className="p-6 border-b border-slate-200 bg-slate-50 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">Suppliers</h2>
                <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                  {filteredSuppliers.length}
                </span>
              </div>
              <label>
                <span className="sr-only">Search suppliers</span>
                <input
                  type="search"
                  value={supplierSearch}
                  onChange={(event) => setSupplierSearch(event.target.value)}
                  placeholder="Search suppliers"
                  className="w-full md:w-64 border border-slate-200 bg-white text-slate-800 rounded-lg px-3 py-2 text-sm focus:border-teal-400 focus:outline-none"
                />
              </label>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[320px]">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4">Supplier</th>
                    <th className="px-6 py-4">Contact</th>
                    <th className="px-6 py-4">Batches</th>
                    {canManageSuppliers && <th className="px-6 py-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSuppliers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canManageSuppliers ? 4 : 3}
                        className="px-6 py-8 text-center text-slate-500"
                      >
                        {suppliers.length === 0
                          ? "No suppliers have been added yet."
                          : "No suppliers match this search."}
                      </td>
                    </tr>
                  ) : (
                    filteredSuppliers.map((supplier) => (
                      <tr key={supplier.id} className="hover:bg-slate-50 transition">
                        <td className="px-6 py-4 font-semibold text-slate-900">
                          {supplier.name}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {supplier.email
                            ? `${supplier.email}${supplier.contactInfo ? ` · ${supplier.contactInfo}` : ""}`
                            : supplier.contactInfo || "-"}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {supplier._count?.batches ?? 0}
                        </td>
                        {canManageSuppliers && (
                          <td className="px-6 py-4 text-right">
                            <button
                              onClick={() => openEditSupplierForm(supplier)}
                              className="text-teal-700 hover:text-teal-700 font-medium"
                            >
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {canManageUsers && showOnly("section-users") && (
            <section id="section-users" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs ">
              <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 p-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                      User access
                    </h2>
                    <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                      {managedUsers.length}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    Manage account details and assigned roles.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDemoSeedError("");
                      setDemoCredentialsCopied(false);
                      setDemoSeedOpen(true);
                    }}
                    className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-100"
                  >
                    Load demo data
                  </button>
                  <button
                    onClick={openCreateUserForm}
                    className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 shadow-xs disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Add user
                  </button>
                </div>
              </div>
              {userActionNotice && (
                <div
                  role="status"
                  className={`mx-6 mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                    userActionNotice.tone === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : userActionNotice.tone === "warning"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                >
                  <span>{userActionNotice.message}</span>
                  <button
                    type="button"
                    onClick={() => setUserActionNotice(null)}
                    className="text-xs font-semibold underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <div className="overflow-x-auto overflow-y-auto max-h-[340px]">
                <table className="w-full text-left">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-6 py-4">Name</th>
                      <th className="px-6 py-4">Email</th>
                      <th className="px-6 py-4">Role</th>
                      <th className="px-6 py-4">Account status</th>
                      <th className="px-6 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {managedUsers.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-6 py-8 text-center text-slate-500"
                        >
                          No user accounts found.
                        </td>
                      </tr>
                    ) : (
                      managedUsers.map((user) => (
                        <tr key={user.id} className="hover:bg-slate-50 transition">
                          <td className="px-6 py-4 font-semibold text-slate-900">
                            {user.name}
                          </td>
                          <td className="px-6 py-4 text-slate-600 text-sm">
                            {user.email}
                          </td>
                          <td className="px-6 py-4 text-slate-600 text-sm">
                            {user.role.name}
                          </td>
                          <td className="px-6 py-4 text-sm">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
                                user.active
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-rose-50 text-rose-700 border-rose-200"
                              }`}
                            >
                              {user.active ? "Active" : "Deactivated"}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-right space-x-3">
                            <button
                              type="button"
                              disabled={!user.active || saving}
                              onClick={() => void handleSendResetLink(user)}
                              className="text-xs font-semibold text-slate-600 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Send reset link
                            </button>
                            <button
                              onClick={() => openEditUserForm(user)}
                              className="font-medium text-teal-700 hover:text-teal-700"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={user.id === session.user.id || saving}
                              onClick={() => void handleDeleteUser(user)}
                              className="text-xs font-semibold text-rose-600 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {showOnly("section-purchases") && (
          <section id="section-purchases" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
            <div className="p-6 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Purchase Orders
              </h2>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                {purchases.length}
              </span>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[360px]">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4">Order</th>
                    <th className="px-6 py-4">Supplier</th>
                    <th className="px-6 py-4">Items</th>
                    <th className="px-6 py-4">Created</th>
                    <th className="px-6 py-4">Status</th>
                    {canReceiveStock && <th className="px-6 py-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchases.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canReceiveStock ? 6 : 5}
                        className="px-6 py-8 text-center text-slate-500"
                      >
                        No purchase orders have been recorded yet.
                      </td>
                    </tr>
                  ) : (
                    purchases.map((purchase) => (
                      <tr key={purchase.id} className="hover:bg-slate-50 transition">
                        <td className="px-6 py-4 font-semibold text-slate-900">
                          #{purchase.id}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {purchase.supplier.name}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {purchase.items
                            .map(
                              (item) =>
                                `${item.medicine.genericName} (${item.quantity})`,
                            )
                            .join(", ")}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {new Date(purchase.createdAt).toLocaleString()}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
                              purchase.status === "RECEIVED"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : purchase.status === "ORDERED"
                                  ? "bg-sky-50 text-sky-700 border-sky-200"
                                  : "bg-slate-100 text-slate-700 border-slate-200"
                            }`}
                          >
                            {purchase.status}
                          </span>
                        </td>
                        {canReceiveStock && (
                          <td className="px-6 py-4 text-right space-x-3">
                            {purchase.status === "DRAFT" && (
                              <button
                                type="button"
                                onClick={() => void sendPurchaseOrder(purchase.id)}
                                className="text-slate-600 hover:text-teal-700 font-medium text-sm"
                              >
                                Send to supplier
                              </button>
                            )}
                            {purchase.status !== "RECEIVED" && (
                              <button
                                type="button"
                                onClick={() => openReceiveOrderModal(purchase)}
                                className="text-teal-700 hover:text-teal-800 font-semibold text-sm"
                              >
                                Receive order
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {showOnly("section-batches") && (() => {
          const warningDays = workspaceSettings.expiryWarningDays;
          const attentionBatchesCount = batches.filter((b) => {
            const diffDays = (new Date(b.expiryDate).getTime() - Date.now()) / 86_400_000;
            return isExpiryDatePast(b.expiryDate) || diffDays <= warningDays;
          }).length;
          const visibleBatches =
            batchExpiryFilter === "attention"
              ? batches.filter((b) => {
                  const diffDays = (new Date(b.expiryDate).getTime() - Date.now()) / 86_400_000;
                  return isExpiryDatePast(b.expiryDate) || diffDays <= warningDays;
                })
              : batches;

          return (
          <section id="section-batches" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
            <div className="p-6 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                  Received batches
                </h2>
                <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                  {visibleBatches.length}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {batches.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setBatchExpiryFilter("all")}
                      className={`!min-h-0 !px-2.5 !py-1 rounded-md border text-xs font-medium ${
                        batchExpiryFilter === "all"
                          ? "border-teal-300 bg-teal-50 text-teal-700"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      All ({batches.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchExpiryFilter("attention")}
                      className={`!min-h-0 !px-2.5 !py-1 rounded-md border text-xs font-medium ${
                        batchExpiryFilter === "attention"
                          ? "border-amber-300 bg-amber-50 text-amber-800"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Expiring / Expired ({attentionBatchesCount})
                    </button>
                  </div>
                )}
                {canReceiveStock && (
                  <button
                    type="button"
                    onClick={openCreateBatchForm}
                    disabled={medicines.length === 0 || suppliers.length === 0}
                    className="!min-h-0 !px-3 !py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Add Stock Batch
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[360px]">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4">Batch</th>
                    <th className="px-6 py-4">Medicine</th>
                    <th className="px-6 py-4">Supplier</th>
                    <th className="px-6 py-4">Expiry</th>
                    <th className="px-6 py-4 text-right">Quantity</th>
                    {canWriteStock && <th className="px-6 py-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleBatches.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canWriteStock ? 6 : 5}
                        className="px-6 py-8 text-center text-slate-500"
                      >
                        {batches.length === 0
                          ? "No batches have been received yet."
                          : "No expired or expiring batches found."}
                      </td>
                    </tr>
                  ) : (
                    visibleBatches.map((batch) => {
                      const expired = isExpiryDatePast(batch.expiryDate);
                      const daysUntilExpiry =
                        (new Date(batch.expiryDate).getTime() - Date.now()) / 86_400_000;
                      const expiringSoon = !expired && daysUntilExpiry <= warningDays;
                      return (
                      <tr key={batch.id} className="hover:bg-slate-50 transition">
                        <td className="px-6 py-4 font-semibold text-slate-900">
                          {batch.batchNumber}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {batch.medicine.genericName}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {batch.supplier.name}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={expired ? "text-rose-600 font-semibold" : ""}>
                              {new Date(batch.expiryDate).toLocaleDateString()}
                            </span>
                            {expired ? (
                              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                                Expired
                              </span>
                            ) : expiringSoon ? (
                              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                Expiring soon
                              </span>
                            ) : (
                              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Valid
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm text-right tabular-nums">
                          {batch.quantity}
                        </td>
                        {canWriteStock && (
                          <td className="px-6 py-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openStockForm(batch, "OUT")}
                              disabled={expired}
                              className="mr-3 font-medium text-teal-700 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Issue
                            </button>
                            <button
                              type="button"
                              onClick={() => openStockForm(batch, "ADJ")}
                              className="text-slate-600 text-sm hover:text-slate-900 font-medium"
                            >
                              Adjust
                            </button>
                          </td>
                        )}
                      </tr>
                    );})
                  )}
                </tbody>
              </table>
            </div>
          </section>
          );})()}

          {showOnly("section-transactions") && (
          <section id="section-transactions" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
            <div className="p-6 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Stock transaction history
              </h2>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                {transactions.length}
              </span>
            </div>
            <div className="overflow-x-auto overflow-y-auto max-h-[360px]">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4">Time</th>
                    <th className="px-6 py-4">Medicine</th>
                    <th className="px-6 py-4">Batch</th>
                    <th className="px-6 py-4">Type</th>
                    <th className="px-6 py-4">Quantity</th>
                    <th className="px-6 py-4">Recorded by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-6 py-8 text-center text-slate-500"
                      >
                        No stock movements have been recorded yet.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((transaction) => (
                      <tr key={transaction.id} className="hover:bg-slate-50 transition">
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {new Date(transaction.timestamp).toLocaleString()}
                        </td>
                        <td className="px-6 py-4 font-semibold text-slate-900">
                          {transaction.batch.medicine.genericName}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {transaction.batch.batchNumber}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          <span
                            className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold border ${
                              transaction.type === "IN"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : transaction.type === "OUT"
                                  ? "bg-sky-50 text-sky-700 border-sky-200"
                                  : "bg-amber-50 text-amber-700 border-amber-200"
                            }`}
                          >
                            {transaction.type}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm tabular-nums">
                          {transaction.quantity}
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-sm">
                          {transaction.user.name}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {canViewAudit && showOnly("section-audit") && (
            <section id="section-audit" className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden ">
              <div className="p-6 border-b border-slate-200 bg-slate-50">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                        Audit log
                      </h2>
                      <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                        {auditLogs.length}
                      </span>
                    </div>
                    <p className="text-sm text-slate-500 mt-1">
                      Recent operational changes recorded by the system.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label>
                      <span className="sr-only">Search audit log</span>
                      <input
                        type="search"
                        value={auditSearch}
                        onChange={(event) => setAuditSearch(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void refreshAuditLogs();
                        }}
                        placeholder="Search audit events"
                        className="w-full rounded-lg border border-slate-200 bg-white text-slate-800 placeholder-slate-500 px-3 py-2 text-sm focus:border-teal-400 focus:outline-none md:w-64"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void refreshAuditLogs()}
                      className="rounded-xl bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 shadow-xs"
                    >
                      Search
                    </button>
                    <button
                      type="button"
                      onClick={exportAuditLogs}
                      disabled={auditLogs.length === 0}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Export CSV
                    </button>
                    {auditSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setAuditSearch("");
                          void refreshAuditLogs("");
                        }}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="px-6 py-4">Time</th>
                      <th className="px-6 py-4">Action</th>
                      <th className="px-6 py-4">Entity</th>
                      <th className="px-6 py-4">User</th>
                      <th className="px-6 py-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-6 py-8 text-center text-slate-500"
                        >
                          No audit events have been recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50 transition">
                          <td className="px-6 py-4 text-slate-600 text-sm">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                          <td className="px-6 py-4 font-semibold text-slate-900">
                            {log.action.replaceAll("_", " ")}
                          </td>
                          <td className="px-6 py-4 text-slate-600 text-sm">
                            {log.entity}
                            {log.entityId === null ? "" : ` #${log.entityId}`}
                          </td>
                          <td className="px-6 py-4 text-slate-600 text-sm">
                            {log.user.name} ({log.user.role.name})
                          </td>
                          <td className="px-6 py-4 text-slate-600 text-sm max-w-sm truncate">
                            {log.details ?? "-"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
      </div>
      )}
          {showOnly("section-settings") && (
            <SettingsScreen
              session={session}
              roleMeta={roleMeta}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              userPreferences={userPreferences}
              workspaceSettings={workspaceSettings}
              capabilities={systemCapabilities}
              mlAvailable={Boolean(forecastMl?.available)}
              canWriteMedicines={canWriteMedicines}
              canReceiveStock={canReceiveStock}
              canManageSuppliers={canManageSuppliers}
              canWriteStock={canWriteStock}
              canAcknowledgeAlerts={canAcknowledgeAlerts}
              canReviewReplenishment={canReviewReplenishment}
              canViewAudit={canViewAudit}
              canManageUsers={canManageUsers}
              onSessionUpdate={handleSettingsSessionUpdate}
              onSessionCleared={handleSettingsSessionCleared}
              onPreferencesUpdate={handlePreferencesUpdate}
              onWorkspaceSettingsUpdate={handleWorkspaceSettingsUpdate}
              onNavigateSection={navigateToSection}
              onOpenDemoSeed={() => {
                setDemoSeedError("");
                setDemoCredentialsCopied(false);
                setDemoSeedOpen(true);
              }}
              onExportMedicines={exportMedicinesCsv}
              onExportSuppliers={exportSuppliersCsv}
              onExportAuditLogs={canViewAudit ? exportAuditLogs : undefined}
              onLogout={handleLogout}
              extractErrorMessage={extractErrorMessage}
            />
          )}
          </div>
        </div>
      </div>

      {demoSeedOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget && !seedingDemo) {
              setDemoSeedOpen(false);
            }
          }}
        >
          <form
            onSubmit={handleDemoSeed}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !seedingDemo) {
                event.preventDefault();
                setDemoSeedOpen(false);
              }
            }}
            aria-labelledby="demo-seed-title"
            aria-modal="true"
            role="dialog"
            className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h2 id="demo-seed-title" className="text-xl font-bold text-slate-900">
                  Load demo workspace
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Populate sample inventory, 45-day LightGBM demand history, alerts, and RBAC accounts for demonstrations.
                </p>
              </div>
              <button
                type="button"
                disabled={seedingDemo}
                onClick={() => setDemoSeedOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            {demoSeedError && (
              <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {demoSeedError}
              </p>
            )}

            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
                <p className="font-semibold text-slate-800">What this seeds (idempotent — safe to re-run):</p>
                <p>• 7 therapeutic categories, 5 demo suppliers, 26 medicines, and ~50 batches</p>
                <p>• 45 days of stock OUT demand history to activate Demand Forecast, LightGBM ML, and Replenishment Queue</p>
                <p>• Low-stock, out-of-stock, and expiring-soon alerts without modifying your Admin account</p>
              </div>

              <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={demoSeedIncludeRoles}
                  onChange={(event) => setDemoSeedIncludeRoles(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-teal-600"
                />
                <span>
                  <span className="font-semibold text-slate-900">
                    Create demo RBAC role accounts (Pharmacist, Inventory Manager, Staff, Management)
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    Generates unique 16-character passwords shown once below so you can demonstrate every role live.
                  </span>
                </span>
              </label>

              {demoSeedResult && (
                <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-emerald-900">
                      Demo workspace loaded: {demoSeedResult.medicinesSeeded} medicines, {demoSeedResult.batchesSeeded} batches, {demoSeedResult.transactionsCreated} new movements, {demoSeedResult.alertsActive} alerts.
                    </p>
                    {demoSeedResult.demoAccounts.some((account) => account.temporaryPassword) && (
                      <button
                        type="button"
                        onClick={() => {
                          const lines = demoSeedResult.demoAccounts
                            .map((account) =>
                              `${account.role}: ${account.email} | ${account.temporaryPassword ?? "(already existed — reset in User Management if needed)"}`,
                            )
                            .join("\n");
                          void navigator.clipboard?.writeText(lines);
                          setDemoCredentialsCopied(true);
                        }}
                        className="rounded-lg border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        {demoCredentialsCopied ? "Copied" : "Copy credentials"}
                      </button>
                    )}
                  </div>

                  {demoSeedResult.demoAccounts.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-emerald-200 bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                          <tr>
                            <th className="px-3 py-2">Role</th>
                            <th className="px-3 py-2">Email</th>
                            <th className="px-3 py-2">Password (shown once)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {demoSeedResult.demoAccounts.map((account) => (
                            <tr key={account.email}>
                              <td className="px-3 py-2 font-semibold text-slate-800">{account.role}</td>
                              <td className="px-3 py-2 font-mono text-slate-700">{account.email}</td>
                              <td className="px-3 py-2 font-mono text-teal-800">
                                {account.temporaryPassword ?? "Already exists (unchanged)"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={seedingDemo}
                onClick={() => setDemoSeedOpen(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                {demoSeedResult ? "Done" : "Cancel"}
              </button>
              <button
                type="submit"
                disabled={seedingDemo}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {seedingDemo ? "Seeding demo data..." : demoSeedResult ? "Re-run demo seed" : "Seed demo data"}
              </button>
            </div>
          </form>
        </div>
      )}

      <nav aria-label="Mobile quick navigation" className="mobile-bottom-nav lg:hidden">
        <button
          type="button"
          onClick={() => navigateToSection("all")}
          className={`mobile-bottom-tab ${activeNavTab === "all" ? "active" : ""}`}
        >
          <NavIcon id="all" />
          <span>Overview</span>
        </button>
        <button
          type="button"
          onClick={() => navigateToSection("section-alerts")}
          className={`mobile-bottom-tab ${activeNavTab === "section-alerts" ? "active" : ""}`}
        >
          <span className="relative inline-flex">
            <NavIcon id="section-alerts" />
            {alerts.length > 0 && (
              <span className="absolute -right-2 -top-1 rounded-full bg-rose-600 px-1 text-[9px] font-bold leading-tight text-white">
                {alerts.length > 99 ? "99+" : alerts.length}
              </span>
            )}
          </span>
          <span>Alerts</span>
        </button>
        <button
          type="button"
          onClick={openBarcodeScanner}
          className="mobile-bottom-tab text-teal-700"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 7V5a2 2 0 0 1 2-2h2" />
            <path d="M17 3h2a2 2 0 0 1 2 2v2" />
            <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
            <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
            <line x1="7" y1="12" x2="17" y2="12" />
          </svg>
          <span>Scan</span>
        </button>
        <button
          type="button"
          onClick={() => navigateToSection("section-medicines")}
          className={`mobile-bottom-tab ${activeNavTab === "section-medicines" ? "active" : ""}`}
        >
          <NavIcon id="section-medicines" />
          <span>Catalog</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          aria-expanded={mobileDrawerOpen}
          className={`mobile-bottom-tab ${mobileDrawerOpen ? "active" : ""}`}
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
          <span>Menu</span>
        </button>
      </nav>

      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 lg:hidden"
          onClick={(event) => {
            if (event.target === event.currentTarget) setMobileDrawerOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mobile workspace menu"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setMobileDrawerOpen(false);
              }
            }}
            className="mobile-app-drawer flex h-full w-[min(86vw,340px)] flex-col bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-teal-800 bg-gradient-to-r from-teal-800 to-teal-700 px-4 py-3.5 text-white">
              <div>
                <p className="text-sm font-bold text-white">PharmaSense</p>
                <p className="text-xs text-teal-100">
                  {session.user.name} · {session.user.role}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-lg border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
              {sidebarNavGroups.map((group) => (
                <div key={group.group}>
                  <p className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                    {group.group}
                  </p>
                  <div className="space-y-1">
                    {group.items.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => navigateToSection(tab.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
                          activeNavTab === tab.id
                            ? "bg-teal-50 text-teal-800 font-semibold"
                            : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <NavIcon id={tab.id} />
                          <span>{tab.label}</span>
                        </span>
                        {tab.badge && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                            {tab.badge}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsTab("profile");
                    navigateToSection("section-settings");
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Account settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsTab("security");
                    navigateToSection("section-settings");
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Change password
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  void handleLogout();
                }}
                className="w-full rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-700"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
