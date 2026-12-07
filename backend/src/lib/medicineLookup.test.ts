import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getOpenAiApiKey,
  lookupMedicineDetailsWithOpenAi,
  parseScannedCode,
} from './medicineLookup';

describe('Barcode & QR medicine lookup utilities', () => {
  it('parses GS1 Digital Link QR URLs with GTIN, expiry date, lot, and serial number', () => {
    const parsed = parseScannedCode(
      'https://id.gs1.org/01/08901234567892/10/LOT-AX9/17/270630/21/SER42',
    );
    assert.equal(parsed.format, 'gs1_digital_link');
    assert.equal(parsed.normalizedBarcode, '08901234567892');
    assert.equal(parsed.batchNumber, 'LOT-AX9');
    assert.equal(parsed.expiryDate, '2027-06-30');
    assert.equal(parsed.serialNumber, 'SER42');
    assert.ok(parsed.candidateBarcodes.includes('8901234567892'));
  });

  it('parses parenthesized GS1 element strings and JSON QR payloads', () => {
    const gs1 = parseScannedCode('(01)00300090012345(17)280200(10)BATCH77');
    assert.equal(gs1.format, 'gs1_element_string');
    assert.equal(gs1.normalizedBarcode, '00300090012345');
    assert.equal(gs1.expiryDate, '2028-02-29');
    assert.equal(gs1.batchNumber, 'BATCH77');

    const jsonQr = parseScannedCode(
      JSON.stringify({ name: 'Paracetamol 500mg', barcode: '8901112223334', batch: 'PCM-9', exp: '2027-11-15' }),
    );
    assert.equal(jsonQr.format, 'json_qr');
    assert.equal(jsonQr.normalizedBarcode, '8901112223334');
    assert.equal(jsonQr.batchNumber, 'PCM-9');
    assert.equal(jsonQr.expiryDate, '2027-11-15');

    const domainQr = parseScannedCode('QR.1MG.COM/5LEN2HCFS7EKCW2N');
    assert.equal(domainQr.format, 'url_qr');
    assert.equal(domainQr.resolvedUrl, 'https://qr.1mg.com/5LEN2HCFS7EKCW2N');
  });

  it('surfaces insufficient_quota cleanly when OpenAI returns HTTP 429', async () => {
    const previousOpenApi = process.env.OpenAPI_KEY;
    process.env.OpenAPI_KEY = 'sk-quota-test-key';
    try {
      let calls = 0;
      const res = await lookupMedicineDetailsWithOpenAi(
        {
          parsed: parseScannedCode('QR.1MG.COM/5LEN2HCFS7EKCW2N'),
          inventoryMatch: null,
          openFdaMatch: null,
          availableCategories: ['Analgesics'],
        },
        async () => {
          calls += 1;
          return new Response(
            JSON.stringify({
              error: {
                message: 'You exceeded your current quota, please check your plan and billing details.',
                type: 'insufficient_quota',
                code: 'insufficient_quota',
              },
            }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          );
        },
      );
      assert.equal(calls, 1);
      assert.equal(res.status, 'error');
      assert.match(res.error ?? '', /insufficient_quota/i);
    } finally {
      if (previousOpenApi === undefined) delete process.env.OpenAPI_KEY;
      else process.env.OpenAPI_KEY = previousOpenApi;
    }
  });

  it('uses OpenAPI_KEY cleanly and skips gracefully when unconfigured', async () => {
    const previousOpenApi = process.env.OpenAPI_KEY;
    const previousOpenAi = process.env.OPENAI_API_KEY;
    delete process.env.OpenAPI_KEY;
    delete process.env.OPENAI_API_KEY;

    try {
      assert.equal(getOpenAiApiKey(), '');
      const skipped = await lookupMedicineDetailsWithOpenAi({
        parsed: parseScannedCode('PS-DEMO-001'),
        inventoryMatch: null,
        openFdaMatch: null,
        availableCategories: ['Analgesics'],
      });
      assert.equal(skipped.configured, false);
      assert.equal(skipped.status, 'not_configured');
      assert.equal(skipped.details, null);

      process.env.OpenAPI_KEY = 'sk-test-openapi-key';
      assert.equal(getOpenAiApiKey(), 'sk-test-openapi-key');

      let capturedAuth = '';
      const mockDetails = {
        identified: true,
        confidence: 'high',
        genericName: 'Ibuprofen',
        brandName: 'Advil',
        manufacturer: 'Haleon',
        dosageForm: '200 mg tablet',
        unit: 'tablet',
        suggestedCategory: 'Analgesics',
        therapeuticClass: 'NSAID',
        activeIngredients: ['Ibuprofen 200 mg'],
        indications: ['Pain relief', 'Fever reduction'],
        usageNotes: 'Take with food or milk to reduce stomach upset.',
        warnings: ['Avoid in active peptic ulcer disease.'],
        storageConditions: 'Store at 20-25°C away from moisture.',
        identificationBasis: 'Matched local inventory barcode PS-DEMO-001.',
        disclaimer: 'Reference information for inventory support only; verify physical packaging label before dispensing.',
      };

      const res = await lookupMedicineDetailsWithOpenAi(
        {
          parsed: parseScannedCode('PS-DEMO-001'),
          inventoryMatch: null,
          openFdaMatch: null,
          availableCategories: ['Analgesics'],
        },
        async (_url, init) => {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          capturedAuth = headers.Authorization ?? '';
          return new Response(
            JSON.stringify({ choices: [{ message: { content: JSON.stringify(mockDetails) } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      );

      assert.equal(capturedAuth, 'Bearer sk-test-openapi-key');
      assert.equal(res.configured, true);
      assert.equal(res.status, 'ok');
      assert.equal(res.details?.genericName, 'Ibuprofen');
    } finally {
      if (previousOpenApi === undefined) delete process.env.OpenAPI_KEY;
      else process.env.OpenAPI_KEY = previousOpenApi;
      if (previousOpenAi === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousOpenAi;
    }
  });
});
