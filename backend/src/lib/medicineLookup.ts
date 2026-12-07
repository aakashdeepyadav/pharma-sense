import prisma from './prisma';

export type ParsedScanFormat =
  | 'gs1_digital_link'
  | 'gs1_element_string'
  | 'json_qr'
  | 'url_qr'
  | 'gtin_barcode'
  | 'internal_code'
  | 'text_qr';

export type ParsedScanInfo = {
  rawCode: string;
  format: ParsedScanFormat;
  resolvedUrl: string | null;
  normalizedBarcode: string | null;
  candidateBarcodes: string[];
  batchNumber: string | null;
  expiryDate: string | null;
  serialNumber: string | null;
  structuredFields: Record<string, string>;
};

export type OpenFdaMatch = {
  brandName: string | null;
  genericName: string | null;
  labelerName: string | null;
  dosageForm: string | null;
  productNdc: string | null;
  activeIngredients: string[];
  pharmClass: string[];
  indications?: string[];
  usageNotes?: string | null;
  warnings?: string[];
  storageConditions?: string | null;
};

export type MedicineAiDetails = {
  identified: boolean;
  confidence: 'high' | 'medium' | 'low';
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
};

export type ScannedInventoryMedicine = {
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
};

export type MedicineScanLookupResult = {
  scannedCode: string;
  parsed: ParsedScanInfo;
  inventoryMatch: ScannedInventoryMedicine | null;
  openFdaMatch: OpenFdaMatch | null;
  aiLookup: {
    configured: boolean;
    model: string | null;
    status: 'ok' | 'not_configured' | 'error';
    error?: string;
    details: MedicineAiDetails | null;
  };
};

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export function getOpenAiApiKey(): string {
  return (
    process.env.OpenAPI_KEY
    ?? process.env.OPENAI_API_KEY
    ?? ''
  ).trim();
}

export function getOpenAiModel(): string {
  return (process.env.OPENAI_MODEL ?? DEFAULT_OPENAI_MODEL).trim() || DEFAULT_OPENAI_MODEL;
}

function parseGs1Expiry(yymmdd: string): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const ddRaw = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || ddRaw > 31) return null;
  const fullYear = 2000 + yy;
  const day = ddRaw === 0 ? new Date(Date.UTC(fullYear, mm, 0)).getUTCDate() : ddRaw;
  const candidate = new Date(Date.UTC(fullYear, mm - 1, day));
  if (
    Number.isNaN(candidate.getTime())
    || candidate.getUTCMonth() !== mm - 1
    || candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return candidate.toISOString().slice(0, 10);
}

function expandGtinCandidates(value: string): string[] {
  const candidates = new Set<string>();
  const trimmed = value.trim();
  if (!trimmed) return [];
  candidates.add(trimmed);
  if (/^\d{14}$/.test(trimmed) && trimmed.startsWith('0')) {
    const ean13 = trimmed.slice(1);
    candidates.add(ean13);
    if (ean13.startsWith('0')) {
      candidates.add(ean13.slice(1));
    }
  } else if (/^\d{13}$/.test(trimmed)) {
    candidates.add(`0${trimmed}`);
    if (trimmed.startsWith('0')) {
      candidates.add(trimmed.slice(1));
    }
  } else if (/^\d{12}$/.test(trimmed)) {
    candidates.add(`0${trimmed}`);
    candidates.add(`00${trimmed}`);
  }
  return Array.from(candidates);
}

function extractGs1AiFields(input: string) {
  let gtin: string | null = null;
  let batchNumber: string | null = null;
  let expiryDate: string | null = null;
  let serialNumber: string | null = null;

  // Parenthesized format e.g. (01)08901234567892(17)270630(10)LOT123
  const parenRegex = /\((\d{2,4})\)([^()]+)/g;
  let match: RegExpExecArray | null;
  let matchedParen = false;
  while ((match = parenRegex.exec(input)) !== null) {
    matchedParen = true;
    const [, ai, val] = match;
    if (ai === '01' && /^\d{8,14}$/.test(val.trim())) gtin = val.trim();
    else if (ai === '10') batchNumber = val.trim().slice(0, 100);
    else if (ai === '17') expiryDate = parseGs1Expiry(val.trim().slice(0, 6));
    else if (ai === '21') serialNumber = val.trim().slice(0, 100);
  }
  if (matchedParen) {
    return { matched: true, gtin, batchNumber, expiryDate, serialNumber };
  }

  // Raw GS1 element string without parentheses starting with 01 + 14 digits
  const stripped = input.replace(/^\x1d/, '');
  const rawMatch = /^01(\d{14})(.*)$/.exec(stripped);
  if (rawMatch) {
    gtin = rawMatch[1];
    let rest = rawMatch[2];
    const parts = rest.split('\x1d').filter(Boolean);
    for (const part of parts.length > 0 ? parts : rest ? [rest] : []) {
      let cursor = part;
      while (cursor.length >= 2) {
        if (cursor.startsWith('17') && /^\d{6}/.test(cursor.slice(2, 8))) {
          expiryDate = parseGs1Expiry(cursor.slice(2, 8));
          cursor = cursor.slice(8);
        } else if (cursor.startsWith('10')) {
          batchNumber = cursor.slice(2).trim().slice(0, 100);
          cursor = '';
        } else if (cursor.startsWith('21')) {
          serialNumber = cursor.slice(2).trim().slice(0, 100);
          cursor = '';
        } else {
          break;
        }
      }
    }
    return { matched: true, gtin, batchNumber, expiryDate, serialNumber };
  }

  return { matched: false, gtin, batchNumber, expiryDate, serialNumber };
}

export function parseScannedCode(rawInput: string): ParsedScanInfo {
  const rawCode = rawInput.trim();
  const structuredFields: Record<string, string> = {};
  let format: ParsedScanFormat = 'text_qr';
  let resolvedUrl: string | null = null;
  let normalizedBarcode: string | null = null;
  let batchNumber: string | null = null;
  let expiryDate: string | null = null;
  let serialNumber: string | null = null;
  const candidateSet = new Set<string>([rawCode]);

  // 1. JSON QR payload
  if (rawCode.startsWith('{') && rawCode.endsWith('}')) {
    try {
      const parsedJson = JSON.parse(rawCode) as Record<string, unknown>;
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        format = 'json_qr';
        for (const [key, val] of Object.entries(parsedJson)) {
          if (typeof val === 'string' || typeof val === 'number') {
            structuredFields[key] = String(val).trim();
          }
        }
        const barcodeVal = structuredFields.gtin ?? structuredFields.barcode ?? structuredFields.code ?? structuredFields.ndc;
        if (barcodeVal) {
          normalizedBarcode = barcodeVal;
          for (const candidate of expandGtinCandidates(barcodeVal)) candidateSet.add(candidate);
        }
        batchNumber = structuredFields.batchNumber ?? structuredFields.batch ?? structuredFields.lot ?? null;
        expiryDate = structuredFields.expiryDate ?? structuredFields.expiry ?? structuredFields.exp ?? null;
        serialNumber = structuredFields.serialNumber ?? structuredFields.serial ?? null;
        return {
          rawCode,
          format,
          resolvedUrl,
          normalizedBarcode,
          candidateBarcodes: Array.from(candidateSet),
          batchNumber,
          expiryDate,
          serialNumber,
          structuredFields,
        };
      }
    } catch {
      // Treat as plain text QR if invalid JSON
    }
  }

  // 2. URL / domain-style QR / GS1 Digital Link QR (e.g. https://... or QR.1MG.COM/...)
  const looksLikeDomainUrl = /^[a-z0-9-]+(\.[a-z0-9-]+)+\.[a-z]{2,}(\/[^\s]*)?$/i.test(rawCode);
  if (/^https?:\/\//i.test(rawCode) || looksLikeDomainUrl) {
    try {
      const normalizedInput = /^https?:\/\//i.test(rawCode) ? rawCode : `https://${rawCode}`;
      const url = new URL(normalizedInput);
      resolvedUrl = url.toString();
      const segments = url.pathname.split('/').filter(Boolean);
      const gs1Index = segments.indexOf('01');
      if (gs1Index !== -1 && segments[gs1Index + 1] && /^\d{8,14}$/.test(segments[gs1Index + 1])) {
        format = 'gs1_digital_link';
        normalizedBarcode = segments[gs1Index + 1];
        for (const candidate of expandGtinCandidates(normalizedBarcode)) candidateSet.add(candidate);
        for (let idx = gs1Index + 2; idx + 1 < segments.length; idx += 2) {
          const ai = segments[idx];
          const val = decodeURIComponent(segments[idx + 1]);
          if (ai === '10') batchNumber = val.slice(0, 100);
          else if (ai === '17') expiryDate = parseGs1Expiry(val.slice(0, 6)) ?? expiryDate;
          else if (ai === '21') serialNumber = val.slice(0, 100);
        }
      } else {
        format = 'url_qr';
      }
      url.searchParams.forEach((val, key) => {
        if (val.trim()) structuredFields[key] = val.trim();
      });
      if (!batchNumber && (structuredFields['10'] || structuredFields.lot || structuredFields.batch)) {
        batchNumber = (structuredFields['10'] || structuredFields.lot || structuredFields.batch).slice(0, 100);
      }
      if (!expiryDate && structuredFields['17']) {
        expiryDate = parseGs1Expiry(structuredFields['17'].slice(0, 6));
      }
      if (!serialNumber && structuredFields['21']) {
        serialNumber = structuredFields['21'].slice(0, 100);
      }
      return {
        rawCode,
        format,
        resolvedUrl,
        normalizedBarcode,
        candidateBarcodes: Array.from(candidateSet),
        batchNumber,
        expiryDate,
        serialNumber,
        structuredFields,
      };
    } catch {
      // Fallback below
    }
  }

  // 3. GS1 element string
  const gs1 = extractGs1AiFields(rawCode);
  if (gs1.matched) {
    format = 'gs1_element_string';
    normalizedBarcode = gs1.gtin;
    if (normalizedBarcode) {
      for (const candidate of expandGtinCandidates(normalizedBarcode)) candidateSet.add(candidate);
    }
    return {
      rawCode,
      format,
      resolvedUrl,
      normalizedBarcode,
      candidateBarcodes: Array.from(candidateSet),
      batchNumber: gs1.batchNumber,
      expiryDate: gs1.expiryDate,
      serialNumber: gs1.serialNumber,
      structuredFields,
    };
  }

  // 4. Plain GTIN / EAN / UPC digits or short internal SKU/barcode
  if (/^\d{8,14}$/.test(rawCode)) {
    format = 'gtin_barcode';
    normalizedBarcode = rawCode;
    for (const candidate of expandGtinCandidates(rawCode)) candidateSet.add(candidate);
  } else if (/^[A-Za-z0-9._-]{3,50}$/.test(rawCode)) {
    format = 'internal_code';
    normalizedBarcode = rawCode;
  }

  return {
    rawCode,
    format,
    resolvedUrl,
    normalizedBarcode,
    candidateBarcodes: Array.from(candidateSet),
    batchNumber,
    expiryDate,
    serialNumber,
    structuredFields,
  };
}

function buildUsNdcCandidates(digits: string): string[] {
  // US 12-digit UPC starting with 3 or 13/14-digit EAN/GTIN wrapping 03... encodes a 10-digit NDC in the middle 10 digits.
  let tenDigits: string | null = null;
  if (/^3\d{11}$/.test(digits)) {
    tenDigits = digits.slice(1, 11);
  } else if (/^03\d{11}$/.test(digits)) {
    tenDigits = digits.slice(2, 12);
  } else if (/^003\d{11}$/.test(digits)) {
    tenDigits = digits.slice(3, 13);
  } else if (/^\d{10}$/.test(digits)) {
    tenDigits = digits;
  }
  if (!tenDigits) return [];

  return [
    `${tenDigits.slice(0, 4)}-${tenDigits.slice(4, 8)}-${tenDigits.slice(8, 10)}`,
    `${tenDigits.slice(0, 5)}-${tenDigits.slice(5, 8)}-${tenDigits.slice(8, 10)}`,
    `${tenDigits.slice(0, 5)}-${tenDigits.slice(5, 9)}-${tenDigits.slice(9, 10)}`,
  ];
}

export async function lookupOpenFdaByBarcode(
  digits: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenFdaMatch | null> {
  if (!digits || !/^\d{10,14}$/.test(digits)) return null;
  const ndcCandidates = buildUsNdcCandidates(digits);
  if (ndcCandidates.length === 0) return null;

  try {
    const queryClause = ndcCandidates
      .map((ndc) => `packaging.package_ndc:"${ndc}"`)
      .join('+OR+');
    const response = await fetchImpl(
      `https://api.fda.gov/drug/ndc.json?search=${encodeURIComponent(queryClause).replace(/%2BOR%2B/g, '+OR+')}&limit=1`,
      { signal: AbortSignal.timeout(2500) },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      results?: {
        brand_name?: string;
        generic_name?: string;
        labeler_name?: string;
        dosage_form?: string;
        product_ndc?: string;
        active_ingredients?: { name?: string; strength?: string }[];
        pharm_class?: string[];
      }[];
    };
    const item = payload.results?.[0];
    if (!item) return null;
    return {
      brandName: item.brand_name?.trim() || null,
      genericName: item.generic_name?.trim() || null,
      labelerName: item.labeler_name?.trim() || null,
      dosageForm: item.dosage_form?.trim() || null,
      productNdc: item.product_ndc?.trim() || null,
      activeIngredients: (item.active_ingredients ?? [])
        .map((ing) => [ing.name, ing.strength].filter(Boolean).join(' ').trim())
        .filter(Boolean),
      pharmClass: (item.pharm_class ?? []).filter(Boolean),
    };
  } catch {
    return null;
  }
}

function summarizeFdaText(value: string[] | undefined, maxLength = 260): string | null {
  const raw = value?.[0]?.replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  return raw.length > maxLength ? `${raw.slice(0, maxLength - 1).trimEnd()}…` : raw;
}

export async function lookupOpenFdaByName(
  rawName: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<OpenFdaMatch | null> {
  const cleaned = (rawName ?? '')
    .replace(/\b\d+(\.\d+)?\s*(mg|mcg|g|ml|iu|%)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 3) return null;

  const primaryToken = cleaned.split(' ').filter((w) => w.length >= 3).slice(0, 2).join(' ');
  if (!primaryToken) return null;

  try {
    const queryExpr = `(openfda.brand_name:"${primaryToken}"+OR+openfda.generic_name:"${primaryToken}")`;
    const response = await fetchImpl(
      `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(queryExpr).replace(/%2BOR%2B/g, '+OR+')}&limit=1`,
      { signal: AbortSignal.timeout(3000) },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      results?: {
        openfda?: {
          brand_name?: string[];
          generic_name?: string[];
          manufacturer_name?: string[];
          dosage_form?: string[];
          product_ndc?: string[];
          substance_name?: string[];
          pharm_class_epc?: string[];
          route?: string[];
        };
        active_ingredient?: string[];
        purpose?: string[];
        indications_and_usage?: string[];
        dosage_and_administration?: string[];
        warnings?: string[];
        storage_and_handling?: string[];
      }[];
    };
    const item = payload.results?.[0];
    if (!item) return null;

    const indications = [
      summarizeFdaText(item.purpose, 220),
      summarizeFdaText(item.indications_and_usage, 260),
    ].filter((text): text is string => Boolean(text));
    const warnings = [summarizeFdaText(item.warnings, 260)].filter((text): text is string => Boolean(text));

    return {
      brandName: item.openfda?.brand_name?.[0]?.trim() || null,
      genericName: item.openfda?.generic_name?.[0]?.trim() || null,
      labelerName: item.openfda?.manufacturer_name?.[0]?.trim() || null,
      dosageForm: item.openfda?.dosage_form?.[0]?.trim() || item.openfda?.route?.[0]?.trim() || null,
      productNdc: item.openfda?.product_ndc?.[0]?.trim() || null,
      activeIngredients: (
        item.openfda?.substance_name
        ?? (item.active_ingredient ? [summarizeFdaText(item.active_ingredient, 160) ?? ''] : [])
      )
        .map((val) => val.trim())
        .filter(Boolean),
      pharmClass: (item.openfda?.pharm_class_epc ?? []).filter(Boolean),
      indications,
      usageNotes: summarizeFdaText(item.dosage_and_administration, 260),
      warnings,
      storageConditions: summarizeFdaText(item.storage_and_handling, 220),
    };
  } catch {
    return null;
  }
}

const MEDICINE_DETAILS_JSON_SCHEMA = {
  name: 'medicine_scan_details',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'identified',
      'confidence',
      'genericName',
      'brandName',
      'manufacturer',
      'dosageForm',
      'unit',
      'suggestedCategory',
      'therapeuticClass',
      'activeIngredients',
      'indications',
      'usageNotes',
      'warnings',
      'storageConditions',
      'identificationBasis',
      'disclaimer',
    ],
    properties: {
      identified: { type: 'boolean' },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      genericName: { type: ['string', 'null'] },
      brandName: { type: ['string', 'null'] },
      manufacturer: { type: ['string', 'null'] },
      dosageForm: { type: ['string', 'null'] },
      unit: { type: ['string', 'null'] },
      suggestedCategory: { type: ['string', 'null'] },
      therapeuticClass: { type: ['string', 'null'] },
      activeIngredients: { type: 'array', items: { type: 'string' } },
      indications: { type: 'array', items: { type: 'string' } },
      usageNotes: { type: ['string', 'null'] },
      warnings: { type: 'array', items: { type: 'string' } },
      storageConditions: { type: ['string', 'null'] },
      identificationBasis: { type: 'string' },
      disclaimer: { type: 'string' },
    },
  },
} as const;

function inferCategoryFromOpenFda(
  pharmClass: string[],
  availableCategories: string[],
): string | null {
  const joined = pharmClass.join(' ').toLowerCase();
  const findCat = (keyword: string) =>
    availableCategories.find((cat) => cat.toLowerCase().includes(keyword)) ?? null;
  if (joined.includes('antibacterial') || joined.includes('penicillin') || joined.includes('antibiotic')) {
    return findCat('antibiotic');
  }
  if (joined.includes('nonsteroidal') || joined.includes('analgesic')) return findCat('analgesic');
  if (joined.includes('antihypertensive') || joined.includes('statin') || joined.includes('beta-blocker')) {
    return findCat('cardio');
  }
  if (joined.includes('insulin') || joined.includes('hypoglycemic') || joined.includes('biguanide')) {
    return findCat('diabet');
  }
  if (joined.includes('bronchodilator') || joined.includes('corticosteroid') || joined.includes('antihistamine')) {
    return findCat('respirat');
  }
  if (joined.includes('vitamin')) return findCat('vitamin');
  return availableCategories[0] ?? null;
}

function buildFallbackDetails(input: {
  parsed: ParsedScanInfo;
  hint?: string;
  inventoryMatch: ScannedInventoryMedicine | null;
  openFdaMatch: OpenFdaMatch | null;
  availableCategories: string[];
}): MedicineAiDetails | null {
  const { inventoryMatch, openFdaMatch, availableCategories } = input;
  if (!inventoryMatch && !openFdaMatch) {
    return null;
  }

  const genericName = inventoryMatch?.genericName ?? openFdaMatch?.genericName ?? input.hint?.trim() ?? null;
  const brandName = inventoryMatch?.brandName ?? openFdaMatch?.brandName ?? null;
  const basisParts: string[] = [];
  if (inventoryMatch) basisParts.push(`Matched local PharmaSense catalog barcode ${inventoryMatch.barcode ?? input.parsed.rawCode}`);
  if (openFdaMatch) basisParts.push('Matched public openFDA drug reference');

  return {
    identified: Boolean(genericName || brandName),
    confidence: inventoryMatch ? 'high' : 'medium',
    genericName,
    brandName,
    manufacturer: inventoryMatch?.manufacturer ?? openFdaMatch?.labelerName ?? null,
    dosageForm: inventoryMatch?.dosageForm ?? openFdaMatch?.dosageForm ?? null,
    unit: inventoryMatch?.unit ?? 'Tablet',
    suggestedCategory:
      inventoryMatch?.categoryName
      ?? (openFdaMatch ? inferCategoryFromOpenFda(openFdaMatch.pharmClass, availableCategories) : null),
    therapeuticClass: openFdaMatch?.pharmClass?.[0] ?? null,
    activeIngredients: openFdaMatch?.activeIngredients ?? (genericName ? [genericName] : []),
    indications: openFdaMatch?.indications ?? [],
    usageNotes: openFdaMatch?.usageNotes ?? null,
    warnings: openFdaMatch?.warnings ?? [],
    storageConditions: openFdaMatch?.storageConditions ?? null,
    identificationBasis: `${basisParts.join(' and ')}.`,
    disclaimer: 'Reference information for inventory support only; verify physical packaging label before dispensing.',
  };
}

export async function lookupMedicineDetailsWithOpenAi(
  input: {
    parsed: ParsedScanInfo;
    hint?: string;
    inventoryMatch: ScannedInventoryMedicine | null;
    openFdaMatch: OpenFdaMatch | null;
    availableCategories: string[];
  },
  fetchImpl: typeof fetch = fetch,
): Promise<MedicineScanLookupResult['aiLookup']> {
  const apiKey = getOpenAiApiKey();
  if (!apiKey) {
    return {
      configured: false,
      model: null,
      status: 'not_configured',
      details: null,
    };
  }

  const model = getOpenAiModel();
  const baseUrl = (process.env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_BASE_URL).trim().replace(/\/+$/, '');

  const systemPrompt = [
    'You are a clinical pharmacy inventory assistant for PharmaSense.',
    'Given a scanned barcode or QR code payload, parsed GS1/JSON/URL metadata, optional user hint, optional openFDA match, and optional local inventory match, return structured JSON medicine details.',
    'Accuracy rules:',
    '1. If a local inventory match or openFDA match or explicit QR text/JSON/GS1 product label identifies the medicine, set identified=true and populate accurate reference monograph details.',
    '2. If the input is only an opaque numeric barcode (e.g. random EAN/UPC digits) or an opaque short QR URL (like qr.1mg.com/...) with NO inventory match, NO openFDA match, NO user hint, and no drug name inside the payload, NEVER fabricate or guess a random medicine name: set identified=false, confidence="low", leave genericName/brandName/manufacturer/dosageForm as null, and explain in identificationBasis that opaque tracking QRs/barcodes need a label hint or catalog match.',
    '3. Match suggestedCategory to one of the availableCategories when appropriate.',
    '4. Always keep usageNotes and warnings concise, factual, non-prescriptive, and suitable for pharmacy inventory staff.',
    '5. Always set disclaimer to: "Reference information for inventory support only; verify physical packaging label before dispensing."',
  ].join('\n');

  const userPayload = {
    scannedCode: input.parsed.rawCode,
    format: input.parsed.format,
    resolvedUrl: input.parsed.resolvedUrl,
    normalizedBarcode: input.parsed.normalizedBarcode,
    batchNumber: input.parsed.batchNumber,
    expiryDate: input.parsed.expiryDate,
    structuredFields: input.parsed.structuredFields,
    hint: input.hint ?? null,
    availableCategories: input.availableCategories,
    inventoryMatch: input.inventoryMatch
      ? {
          genericName: input.inventoryMatch.genericName,
          brandName: input.inventoryMatch.brandName,
          manufacturer: input.inventoryMatch.manufacturer,
          dosageForm: input.inventoryMatch.dosageForm,
          unit: input.inventoryMatch.unit,
          categoryName: input.inventoryMatch.categoryName,
          barcode: input.inventoryMatch.barcode,
        }
      : null,
    openFdaMatch: input.openFdaMatch,
  };

  try {
    let response: Response | null = null;
    let errorCode: string | undefined;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: JSON.stringify(userPayload) },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: MEDICINE_DETAILS_JSON_SCHEMA,
          },
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (response.ok) break;

      try {
        const errJson = (await response.json()) as { error?: { code?: string; type?: string } };
        errorCode = errJson.error?.code ?? errJson.error?.type;
      } catch {
        errorCode = undefined;
      }

      if (response.status === 429 && errorCode !== 'insufficient_quota' && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      const status = response?.status ?? 500;
      const friendlyError =
        errorCode === 'insufficient_quota'
          ? 'OpenAI quota exceeded for OpenAPI_KEY (429 insufficient_quota) — check billing/credits on platform.openai.com, or rely on free openFDA / catalog lookup below.'
          : `OpenAI lookup returned HTTP ${status}${errorCode ? ` (${errorCode})` : ''}`;
      return {
        configured: true,
        model,
        status: 'error',
        error: friendlyError,
        details: null,
      };
    }

    const body = (await response.json()) as {
      choices?: { message?: { content?: string | null } }[];
    };
    const rawContent = body.choices?.[0]?.message?.content;
    if (!rawContent) {
      return {
        configured: true,
        model,
        status: 'error',
        error: 'OpenAI returned an empty response',
        details: null,
      };
    }

    const details = JSON.parse(rawContent) as MedicineAiDetails;
    return {
      configured: true,
      model,
      status: 'ok',
      details,
    };
  } catch {
    return {
      configured: true,
      model,
      status: 'error',
      error: 'Unable to reach OpenAI medicine lookup service',
      details: null,
    };
  }
}

export async function lookupScannedMedicine(
  input: { code: string; hint?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<MedicineScanLookupResult> {
  const parsed = parseScannedCode(input.code);
  const now = new Date();

  const [matchedMedicine, categories, barcodeOpenFda] = await Promise.all([
    prisma.medicine.findFirst({
      where: {
        OR: parsed.candidateBarcodes.map((barcode) => ({
          barcode: { equals: barcode, mode: 'insensitive' },
        })),
      },
      include: {
        category: true,
        batches: {
          orderBy: { expiryDate: 'asc' },
        },
      },
    }),
    prisma.category.findMany({
      select: { name: true },
      orderBy: { name: 'asc' },
    }),
    lookupOpenFdaByBarcode(parsed.normalizedBarcode, fetchImpl),
  ]);

  const inventoryMatch: ScannedInventoryMedicine | null = matchedMedicine
    ? {
        id: matchedMedicine.id,
        genericName: matchedMedicine.genericName,
        brandName: matchedMedicine.brandName,
        manufacturer: matchedMedicine.manufacturer,
        dosageForm: matchedMedicine.dosageForm,
        barcode: matchedMedicine.barcode,
        unit: matchedMedicine.unit,
        reorderLevel: matchedMedicine.reorderLevel,
        active: matchedMedicine.active,
        categoryId: matchedMedicine.categoryId,
        categoryName: matchedMedicine.category?.name ?? null,
        totalStock: matchedMedicine.batches.reduce((sum, batch) => sum + batch.quantity, 0),
        activeBatchCount: matchedMedicine.batches.filter(
          (batch) => batch.quantity > 0 && batch.expiryDate >= now,
        ).length,
        nextExpiryDate:
          matchedMedicine.batches
            .filter((batch) => batch.quantity > 0 && batch.expiryDate >= now)
            .at(0)
            ?.expiryDate.toISOString() ?? null,
      }
    : null;

  const fallbackQueryName =
    input.hint?.trim()
    || parsed.structuredFields.genericName
    || parsed.structuredFields.brandName
    || parsed.structuredFields.name
    || inventoryMatch?.genericName
    || (parsed.format === 'text_qr' && !/^[\w./:-]+$/i.test(parsed.rawCode) ? parsed.rawCode : null);

  let openFdaMatch = barcodeOpenFda;
  if (!openFdaMatch && fallbackQueryName) {
    openFdaMatch = await lookupOpenFdaByName(fallbackQueryName, fetchImpl);
  } else if (openFdaMatch && !openFdaMatch.indications?.length && (openFdaMatch.genericName || openFdaMatch.brandName)) {
    const labelExtra = await lookupOpenFdaByName(openFdaMatch.genericName ?? openFdaMatch.brandName, fetchImpl);
    if (labelExtra) {
      openFdaMatch = {
        ...openFdaMatch,
        indications: labelExtra.indications,
        usageNotes: labelExtra.usageNotes,
        warnings: labelExtra.warnings,
        storageConditions: labelExtra.storageConditions,
      };
    }
  }

  const aiLookup = await lookupMedicineDetailsWithOpenAi(
    {
      parsed,
      hint: input.hint,
      inventoryMatch,
      openFdaMatch,
      availableCategories: categories.map((cat) => cat.name),
    },
    fetchImpl,
  );

  if (!aiLookup.details && (openFdaMatch || inventoryMatch)) {
    aiLookup.details = buildFallbackDetails({
      parsed,
      hint: input.hint,
      inventoryMatch,
      openFdaMatch,
      availableCategories: categories.map((cat) => cat.name),
    });
  }

  return {
    scannedCode: parsed.rawCode,
    parsed,
    inventoryMatch,
    openFdaMatch,
    aiLookup,
  };
}
