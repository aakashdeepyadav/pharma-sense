import { expect, test, type Page } from "@playwright/test";

async function mockDashboardApi(
  page: Page,
  role: string,
  includeReplenishment = false,
  includeSecondMedicinePage = false,
  failPurchaseReceive = false,
  includeAlerts = false,
) {
  let review: {
    decision: "APPROVED" | "DISMISSED";
    notes: null;
    reviewedAt: string;
    reviewer: { id: number; name: string };
  } | null = null;
  let savedPurchase: {
    id: number;
    status: "DRAFT" | "ORDERED" | "RECEIVED";
    notes?: string | null;
    createdAt: string;
    orderedAt?: string | null;
    receivedAt: string | null;
    supplier: { name: string; email?: string | null };
    createdBy: { name: string };
    items: {
      id: number;
      medicineId: number;
      batchNumber: string | null;
      mfgDate?: string | null;
      expiryDate?: string | null;
      quantity: number;
      purchasePrice?: number | null;
      sellingPrice?: number | null;
      medicine: { id: number; genericName: string; brandName?: string };
    }[];
  } | null = null;

  await page.route("**/api/v1/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    let response: unknown = { success: true, data: [] };
    let status = 200;

    if (pathname.endsWith("/purchases/1/send")) {
      if (savedPurchase) {
        savedPurchase.status = "ORDERED";
        savedPurchase.orderedAt = "2026-10-19T10:05:00.000Z";
      }
      response = {
        success: true,
        data: savedPurchase,
        meta: { recipientEmail: null, emailDelivery: null },
      };
    } else if (pathname.endsWith("/purchases/1/receive")) {
      if (failPurchaseReceive) {
        status = 409;
        response = { success: false, error: { code: "DUPLICATE_BATCH", message: "A batch with this medicine and batch number already exists" } };
      } else {
        const receivePayload = route.request().postDataJSON() as {
          notes?: string;
          items?: { purchaseItemId?: number; batchNumber: string; mfgDate: string; expiryDate: string; quantity: number; purchasePrice: number; sellingPrice: number }[];
        } | null;
        if (savedPurchase) {
          savedPurchase.status = "RECEIVED";
          savedPurchase.receivedAt = "2026-10-19T12:00:00.000Z";
          if (receivePayload?.items) {
            savedPurchase.items = savedPurchase.items.map((item, idx) => {
              const incoming = receivePayload.items?.[idx];
              return incoming
                ? {
                    ...item,
                    batchNumber: incoming.batchNumber,
                    mfgDate: incoming.mfgDate,
                    expiryDate: incoming.expiryDate,
                    quantity: incoming.quantity,
                    purchasePrice: incoming.purchasePrice,
                    sellingPrice: incoming.sellingPrice,
                  }
                : item;
            });
          }
        }
        response = { success: true, data: savedPurchase };
      }
    } else if (pathname.endsWith("/purchases")) {
      if (route.request().method() === "POST") {
        const request = route.request().postDataJSON() as {
          status?: "DRAFT" | "ORDERED";
          supplierEmail?: string;
          notes?: string;
          items: { medicineId: number; quantity: number }[];
        };
        const nextStatus = request.status ?? "DRAFT";
        savedPurchase = {
          id: 1,
          status: nextStatus,
          notes: request.notes ?? null,
          createdAt: "2026-10-19T10:00:00.000Z",
          orderedAt: nextStatus === "ORDERED" ? "2026-10-19T10:00:00.000Z" : null,
          receivedAt: null,
          supplier: { name: "QA supplier", email: request.supplierEmail ?? null },
          createdBy: { name: "QA User" },
          items: request.items.map((item, index) => ({
            id: index + 1,
            medicineId: item.medicineId,
            batchNumber: null,
            mfgDate: null,
            expiryDate: null,
            quantity: item.quantity,
            purchasePrice: null,
            sellingPrice: null,
            medicine: { id: item.medicineId, genericName: "QA medicine", brandName: "QA brand" },
          })),
        };
        response = {
          success: true,
          data: savedPurchase,
          ...(nextStatus === "ORDERED"
            ? {
                meta: {
                  recipientEmail: request.supplierEmail ?? null,
                  emailDelivery: request.supplierEmail
                    ? { sent: true, skipped: false, messageId: "po-1" }
                    : null,
                },
              }
            : {}),
        };
      } else {
        response = { success: true, data: savedPurchase ? [savedPurchase] : [] };
      }
    } else if (pathname.endsWith("/reports/replenishment/decision")) {
      const request = route.request().postDataJSON() as {
        medicineId: number;
        decision: "APPROVED" | "DISMISSED";
      };
      review = {
        decision: request.decision,
        notes: null,
        reviewedAt: "2026-10-18T10:00:00.000Z",
        reviewer: { id: 1, name: "QA User" },
      };
      response = {
        success: true,
        data: { medicineId: request.medicineId, review },
      };
    } else if (pathname.endsWith("/reports/replenishment")) {
      response = {
        success: true,
        data: includeReplenishment
          ? [
              {
                medicineId: 1,
                medicineName: "QA medicine",
                currentUnits: 0,
                reorderLevel: 5,
                averageDailyDemand: 0,
                targetDays: 14,
                targetStock: 5,
                recommendedUnits: 5,
                mlPredictedDailyDemand: 4.5,
                mlRecommendedUnits: 68,
                status: "REPLENISH",
                explanation: "Test recommendation",
                review,
              },
            ]
          : [],
      };
    } else if (pathname.endsWith("/reports/forecast-ml/predictions")) {
      response = {
        success: true,
        data: {
          model: "lightgbm_l1_tuned",
          trainingDataSource: "operational",
          trainedAt: "2026-12-05T18:00:00.000Z",
          inferenceDataSource: "recent_stock_out_transactions",
          horizonDays: 7,
          forecasts: [
            {
              medicineId: 1,
              medicineName: "QA medicine",
              forecastDate: "2026-12-06",
              predictedQuantity: 4.75,
              predictedAverageDailyDemand: 4.5,
              horizonForecast: [
                { date: "2026-12-06", predictedQuantity: 4.75 },
                { date: "2026-12-07", predictedQuantity: 4.25 },
                { date: "2026-12-08", predictedQuantity: 4.5 },
                { date: "2026-12-09", predictedQuantity: 4.6 },
                { date: "2026-12-10", predictedQuantity: 4.55 },
                { date: "2026-12-11", predictedQuantity: 4.45 },
                { date: "2026-12-12", predictedQuantity: 4.4 },
              ],
              status: "READY",
              historyDays: 30,
              demandDays: 30,
            },
          ],
        },
      };
    } else if (pathname.endsWith("/reports/forecast-ml/retrain")) {
      response = {
        success: true,
        data: {
          model: "lightgbm_l1_tuned",
          trainingDataSource: "operational",
          trainedAt: "2026-12-06T01:00:00.000Z",
          exportedOperational: true,
          durationMs: 1420,
          summary: {},
        },
      };
    } else if (pathname.endsWith("/reports/forecast-ml")) {
      response = {
        success: true,
        data: {
          available: true,
          metrics: {
            model: "lightgbm_l1_tuned",
            dataset: "research\\data\\operational_demand.csv",
            data_source: "operational",
            metrics: {
              mae: 0.39,
              rmse: 1.01,
              baseline_naive_mae: 1.07,
              baseline_moving_average_7_mae: 1.71,
              train_rows: 15580,
              test_rows: 3900,
              top_feature_importance: [
                { feature: "lag_1", importance: 940 },
                { feature: "same_weekday_mean_4w", importance: 620 },
              ],
            },
            model_selection: {
              selected_model: "lightgbm_l1_tuned",
              best_benchmark_model: "lightgbm_l1_tuned",
              deployable_model: "lightgbm_l1_tuned",
              comparison: [
                { model: "lightgbm_l1_tuned", deployable: true, mean_mae: 0.408, mean_rmse: 1.074 },
                { model: "extra_trees", deployable: false, mean_mae: 0.512, mean_rmse: 1.138 },
              ],
            },
            data_profile: {
              rows: 20080,
              medicines: 20,
              unique_days: 1004,
              date_from: "2024-01-01T00:00:00+00:00",
              date_to: "2026-09-30T00:00:00+00:00",
            },
            feature_names: ["day_of_week", "lag_1"],
            notes: [],
          },
          replenishmentExample: null,
        },
      };
    } else if (pathname.endsWith("/reports/forecast-baseline")) {
      response = {
        success: true,
        data: {
          medicineId: 1,
          medicineName: "QA medicine",
          model: "moving_average",
          window: 7,
          horizon: 7,
          forecast: Array.from({ length: 7 }, (_, index) => ({
            date: `2026-12-${String(6 + index).padStart(2, "0")}`,
            predictedQuantity: 4.2,
          })),
          evaluation: {
            mae: 1.1,
            observations: 90,
            readiness: {
              totalDays: 90,
              daysWithDemand: 60,
              zeroDemandDays: 30,
              observationRate: 0.67,
              status: "READY_FOR_BASELINE",
            },
          },
        },
      };
    } else if (pathname.endsWith("/auth/login")) {
      response = {
        success: true,
        data: {
          token: "browser-test-token",
          user: { name: "QA User", role },
        },
      };
    } else if (
      pathname.endsWith("/auth/me") &&
      route.request().method() === "PATCH"
    ) {
      response = {
        success: true,
        data: {
          id: 1,
          name: "Updated QA User",
          email: "updated.qa@pharmasense.local",
          role,
        },
      };
    } else if (pathname.endsWith("/medicines")) {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get("page") ?? "1");
      const medicine = (id: number, genericName: string) => ({
        id,
        genericName,
        brandName: `Brand ${id}`,
        categoryId: 1,
        manufacturer: null,
        dosageForm: null,
        barcode: null,
        active: true,
        unit: "Tablet",
        reorderLevel: 2,
        batches: [{ quantity: 10, expiryDate: "2035-01-01T00:00:00.000Z" }],
      });
      response = {
        success: true,
        data: pageNumber === 2 && includeSecondMedicinePage
          ? [medicine(2, "Second page medicine")]
          : [medicine(1, "QA medicine")],
        ...(includeSecondMedicinePage ? { meta: { totalPages: 2 } } : {}),
      };
    } else if (pathname.endsWith("/suppliers")) {
      response = {
        success: true,
        data: [{ id: 1, name: "QA supplier", contactInfo: null, _count: { batches: 1 } }],
      };
    } else if (pathname.endsWith("/categories")) {
      response = {
        success: true,
        data: [{ id: 1, name: "QA category", description: null }],
      };
    } else if (pathname.endsWith("/batches")) {
      response = {
        success: true,
        data: [
          {
            id: 1,
            medicineId: 1,
            supplierId: 1,
            batchNumber: "QA-BATCH-1",
            mfgDate: "2026-01-01",
            expiryDate: "2028-01-01",
            quantity: 10,
            purchasePrice: 1,
            sellingPrice: 2,
            medicine: { genericName: "QA medicine", brandName: "QA brand" },
            supplier: { name: "QA supplier" },
          },
        ],
      };
    } else if (pathname.endsWith("/users/roles")) {
      response = {
        success: true,
        data: [
          { id: 1, name: "Admin" },
          { id: 2, name: "Inventory Manager" },
          { id: 3, name: "Pharmacist" },
          { id: 4, name: "Staff" },
          { id: 5, name: "Management" },
        ],
      };
    } else if (pathname.endsWith("/users")) {
      response = {
        success: true,
        data: [
          {
            id: 1,
            name: "QA Admin",
            email: "admin@pharmasense.local",
            active: true,
            role: { id: 1, name: "Admin" },
          },
        ],
      };
    } else if (pathname.endsWith("/reports/summary")) {
      response = {
        success: true,
        data: {
          medicineCount: 0,
          supplierCount: 0,
          batchCount: 0,
          totalUnits: 0,
          inventoryCost: 0,
          issuedUnits: 0,
          topIssuedMedicines: [],
        },
      };
    } else if (pathname.endsWith("/alerts")) {
      response = {
        success: true,
        data: includeAlerts
          ? [
              {
                id: 1,
                medicineId: 1,
                type: "LOW_STOCK",
                severity: "warning",
                status: "OPEN",
                message: "QA medicine stock is below reorder threshold",
                quantity: 0,
              },
            ]
          : [],
      };
    } else if (pathname.endsWith("/audit-logs")) {
      response = {
        success: true,
        data: [
          {
            id: 1,
            action: "MEDICINE_CREATED",
            entity: "Medicine",
            entityId: 1,
            details: null,
            createdAt: "2026-10-03T12:00:00.000Z",
            user: { name: "QA Admin", role: { name: "Admin" } },
          },
        ],
      };
    }

    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(response),
    });
  });
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Email address").fill("qa@pharmasense.local");
  await page.getByLabel("Password").fill("test-password");
  await page.getByRole("button", { name: "Sign in to dashboard" }).click();
}

test("shows a useful error for rejected credentials", async ({ page }) => {
  await page.route("**/api/v1/auth/login", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password.",
        },
      }),
    });
  });

  await signIn(page);

  await expect(page.getByRole("alert")).toHaveText("Invalid email or password.");
});

test("enrolls an authenticator and requires saving recovery codes", async ({ page }) => {
  await mockDashboardApi(page, "Admin");
  await page.route("**/api/v1/auth/login", async (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ success: true, data: { mfaSetupRequired: true, challengeToken: "enrollment-token" } }),
  }));
  await page.route("**/api/v1/auth/mfa/setup", async (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ success: true, data: { secret: "JBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/PharmaSense%3Aqa%40pharmasense.local?secret=JBSWY3DPEHPK3PXP" } }),
  }));
  const recoveryCodes = Array.from({ length: 10 }, (_, index) => `RECOVERY${String(index).padStart(2, "0")}`);
  await page.route("**/api/v1/auth/mfa/confirm", async (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({
      success: true,
      data: { token: "mfa-session-token", user: { id: 1, name: "QA User", email: "qa@pharmasense.local", role: "Admin" }, recoveryCodes },
    }),
  }));

  await signIn(page);
  await expect(page.getByRole("heading", { name: "Set up an authenticator" })).toBeVisible();
  await expect(page.getByLabel("Authenticator setup key")).toHaveText("JBSWY3DPEHPK3PXP");
  await page.getByLabel("Authenticator code").fill("123456");
  await page.getByRole("button", { name: "Enable MFA" }).click();
  await expect(page.getByRole("heading", { name: "Save your recovery codes" })).toBeVisible();
  await expect(page.getByText("RECOVERY00")).toBeVisible();
  const continueButton = page.getByRole("button", { name: "Continue to PharmaSense" });
  await expect(continueButton).toBeDisabled();
  await page.getByLabel("I saved these recovery codes in a secure place.").check();
  await continueButton.click();
  await expect(page.getByRole("heading", { name: "Inventory command center" })).toBeVisible();
});

test("verifies an MFA challenge before opening the dashboard", async ({ page }) => {
  await mockDashboardApi(page, "Admin");
  await page.route("**/api/v1/auth/login", async (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ success: true, data: { mfaRequired: true, challengeToken: "verification-token" } }),
  }));
  await page.route("**/api/v1/auth/mfa/verify", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ challengeToken: "verification-token", code: "123456" });
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: { token: "mfa-session-token", user: { id: 1, name: "QA User", email: "qa@pharmasense.local", role: "Admin" } },
      }),
    });
  });

  await signIn(page);
  await expect(page.getByRole("heading", { name: "Two-step verification" })).toBeVisible();
  await page.getByLabel("Authenticator or recovery code").fill("123456");
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page.getByRole("heading", { name: "Inventory command center" })).toBeVisible();
});

test("loads replenishment review decisions from the shared API", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin", true);
  await signIn(page);

  await expect(page.getByText("QA medicine").first()).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/Reviewed by QA User/)).toBeVisible();

  await page.reload();
  await expect(page.getByText(/Reviewed by QA User/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve" }),
  ).toBeDisabled();
});

test("shows admin user creation without opening management history", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await signIn(page);

  const addUserButton = page.getByRole("button", { name: "Add a new user" });
  await expect(addUserButton).toBeVisible();
  await addUserButton.click();
  await expect(page.getByRole("heading", { name: "Add user" })).toBeVisible();
});

test("loads medicines beyond the first API page", async ({ page }) => {
  await mockDashboardApi(page, "Admin", false, true);
  await signIn(page);

  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /Formulary Catalog/ })
    .click();
  await expect(
    page.getByRole("cell", { name: "Second page medicine", exact: true }),
  ).toBeVisible();
});

test("saves a purchase draft, sends it to supplier, and receives batch details on delivery", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await signIn(page);

  await page.getByRole("button", { name: "New Purchase Order" }).click();
  await page.getByRole("combobox", { name: "Supplier" }).selectOption("1");
  await page.getByRole("combobox", { name: "Medicine" }).selectOption("1");
  await page.getByLabel("Quantity to order").fill("3");
  await page.getByRole("button", { name: "Add line item" }).click();
  await page.getByLabel("Quantity to order").nth(1).fill("2");
  await page.getByRole("button", { name: "Save as draft" }).click();

  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /Purchase Orders/ })
    .click();
  const purchaseHistory = page
    .getByRole("heading", { name: "Purchase Orders" })
    .locator("xpath=../..");
  const purchaseRow = purchaseHistory.getByRole("row").filter({
    hasText: "QA medicine (3), QA medicine (2)",
  });
  await expect(purchaseRow).toContainText("DRAFT");
  await purchaseRow.getByRole("button", { name: "Send to supplier" }).click();
  await expect(purchaseRow).toContainText("ORDERED");

  await purchaseRow.getByRole("button", { name: "Receive order" }).click();
  const receiveDialog = page.getByRole("dialog", { name: "Receive Order #1" });
  await expect(receiveDialog).toBeVisible();
  await receiveDialog.getByLabel("Batch number").nth(0).fill("QA-DRAFT-BATCH");
  await receiveDialog.getByLabel("Manufacturing date").nth(0).fill("2025-01-01");
  await receiveDialog.getByLabel("Expiry date").nth(0).fill("2035-01-01");
  await receiveDialog.getByLabel("Purchase price per unit").nth(0).fill("4.50");
  await receiveDialog.getByLabel("Selling price per unit").nth(0).fill("7.00");
  await receiveDialog.getByLabel("Batch number").nth(1).fill("QA-DRAFT-BATCH-2");
  await receiveDialog.getByLabel("Manufacturing date").nth(1).fill("2025-01-01");
  await receiveDialog.getByLabel("Expiry date").nth(1).fill("2035-01-01");
  await receiveDialog.getByLabel("Purchase price per unit").nth(1).fill("5.00");
  await receiveDialog.getByLabel("Selling price per unit").nth(1).fill("8.00");
  await receiveDialog.getByRole("button", { name: "Accept & Add Stock" }).click();
  await expect(purchaseRow).toContainText("RECEIVED");
});

test("sends an order to supplier and keeps it open if delivery acceptance fails", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin", false, false, true);
  await signIn(page);

  await page.getByRole("button", { name: "New Purchase Order" }).click();
  await page.getByRole("combobox", { name: "Supplier" }).selectOption("1");
  await page.getByLabel("Supplier email (optional)").fill("orders@qasupplier.example");
  await page.getByRole("combobox", { name: "Medicine" }).selectOption("1");
  await page.getByLabel("Quantity to order").fill("4");
  await page.getByRole("button", { name: "Send order to supplier" }).click();

  await expect(page.getByText(/Purchase Order #1 sent to orders@qasupplier\.example/)).toBeVisible();
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /Purchase Orders/ })
    .click();
  const purchaseHistory = page
    .getByRole("heading", { name: "Purchase Orders" })
    .locator("xpath=../..");
  const purchaseRow = purchaseHistory.getByRole("row").filter({
    hasText: "QA medicine (4)",
  });
  await expect(purchaseRow).toContainText("ORDERED");
  await purchaseRow.getByRole("button", { name: "Receive order" }).click();

  const receiveDialog = page.getByRole("dialog", { name: "Receive Order #1" });
  await receiveDialog.getByLabel("Batch number").fill("QA-FAILED-RECEIPT");
  await receiveDialog.getByLabel("Manufacturing date").fill("2025-01-01");
  await receiveDialog.getByLabel("Expiry date").fill("2035-01-01");
  await receiveDialog.getByLabel("Purchase price per unit").fill("1.00");
  await receiveDialog.getByLabel("Selling price per unit").fill("2.00");
  await receiveDialog.getByRole("button", { name: "Accept & Add Stock" }).click();

  await expect(receiveDialog.getByText(/batch with this medicine and batch number already exists/i)).toBeVisible();
  await receiveDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(purchaseRow).toContainText("ORDERED");
  await expect(purchaseRow.getByRole("button", { name: "Receive order" })).toBeVisible();
});

test("keeps the sign-in form keyboard usable without mobile overflow", async ({
  page,
}) => {
  for (const viewport of [
    { width: 320, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.getByLabel("Email address")).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Email address")).toBeFocused();
  }
});

test("shows management and receiving actions to Admin", async ({ page }) => {
  await mockDashboardApi(page, "Admin");
  await signIn(page);

  await expect(
    page.getByRole("heading", { name: "Inventory command center" }),
  ).toBeVisible();
  await expect(
    page.getByRole("banner").getByText("Admin", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Supplier" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Category" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "+ Add Medicine" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New Purchase Order" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add Stock Batch" }),
  ).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /Batches & Expiry/ })
    .click();
  await expect(
    page.locator("#section-batches").getByRole("button", { name: "Add Stock Batch" }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /Audit Trail/ })
    .click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /^Overview$/ })
    .click();
  await page.getByRole("button", { name: "Account settings" }).click();
  const settingsRegion = page.getByRole("region", { name: "Account settings" });
  await expect(settingsRegion).toBeVisible();
  await settingsRegion.getByLabel("Full name").fill("Updated QA User");
  await settingsRegion
    .getByLabel("Email address")
    .fill("updated.qa@pharmasense.local");
  await settingsRegion.getByRole("button", { name: "Save profile" }).click();
  await expect(settingsRegion).toContainText("Updated QA User");
  await expect(settingsRegion).toContainText("Admin");
  await settingsRegion.getByRole("tab", { name: "Security & 2FA" }).click();
  await settingsRegion.getByLabel("Current password").fill("old-password");
  await settingsRegion
    .getByLabel("New password", { exact: true })
    .fill("new-password-123");
  await settingsRegion
    .getByLabel("Confirm new password")
    .fill("new-password-123");
  await settingsRegion.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
});

test("lets Admin open the user form with available roles", async ({ page }) => {
  await mockDashboardApi(page, "Admin");
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /User Management/ })
    .click();

  await expect(page.getByRole("heading", { name: "User access" })).toBeVisible();
  await expect(page.getByText("admin@pharmasense.local")).toBeVisible();
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("dialog", { name: "Add user" })).toBeVisible();
  await expect(page.getByLabel("Temporary password")).toHaveAttribute(
    "minlength",
    "12",
  );
  await expect(page.getByRole("option", { name: "Staff" })).toBeAttached();
});

test("shows medicine and receiving actions to Pharmacist", async ({ page }) => {
  await mockDashboardApi(page, "Pharmacist");
  await signIn(page);

  await expect(page.getByText("Clinical & Dispensing Read/Write")).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Category" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "+ Add Medicine" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New Purchase Order" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add Stock Batch" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Supplier" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ User" })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  await nav.getByRole("button", { name: /Batches & Expiry/ }).click();
  await expect(
    page.locator("#section-batches").getByRole("button", { name: "Add Stock Batch" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: /Formulary Catalog/ }).click();
  await expect(
    page.locator("#section-medicines").getByRole("columnheader", { name: "Actions" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: /Suppliers/ }).click();
  await expect(
    page.locator("#section-suppliers").getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  await expect(nav.getByRole("button", { name: /Audit Trail/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Audit log" })).toHaveCount(0);
});

test("shows supplier and audit tools to Inventory Manager", async ({ page }) => {
  await mockDashboardApi(page, "Inventory Manager");
  await signIn(page);

  await expect(page.getByText("Supply Chain & Audit Read/Write")).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Supplier" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ User" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "New Purchase Order" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add Stock Batch" }),
  ).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  await nav.getByRole("button", { name: /Batches & Expiry/ }).click();
  await expect(
    page.locator("#section-batches").getByRole("button", { name: "Add Stock Batch" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: /Suppliers/ }).click();
  await expect(
    page.locator("#section-suppliers").getByRole("columnheader", { name: "Actions" }),
  ).toBeVisible();
  await nav.getByRole("button", { name: /Audit Trail/ }).click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
});

test("hides management and receiving actions from Staff", async ({ page }) => {
  await mockDashboardApi(page, "Staff", true, false, false, true);
  await signIn(page);

  await expect(
    page.getByRole("heading", { name: "Inventory command center" }),
  ).toBeVisible();
  await expect(page.getByRole("banner").getByText("Staff", { exact: true })).toBeVisible();
  await expect(page.getByText("Stock Issue & Alerts Only")).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Supplier" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ User" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Category" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "+ Add Medicine" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "New Purchase Order" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add Stock Batch" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Acknowledge" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  await nav.getByRole("button", { name: /Formulary Catalog/ }).click();
  await expect(
    page.locator("#section-medicines").getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  await nav.getByRole("button", { name: /Batches & Expiry/ }).click();
  await expect(
    page.locator("#section-batches").getByRole("button", { name: "Add Stock Batch" }),
  ).toHaveCount(0);
  const batchRow = page.getByRole("row").filter({ hasText: "QA-BATCH-1" });
  await expect(batchRow.getByRole("button", { name: "Issue" })).toBeVisible();
  await expect(batchRow.getByRole("button", { name: "Adjust" })).toBeVisible();
  await expect(nav.getByRole("button", { name: /Audit Trail/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Audit log" })).toHaveCount(0);
});

test("provides read-only reporting access to Management", async ({ page }) => {
  await mockDashboardApi(page, "Management", true, false, false, true);
  await signIn(page);

  await expect(page.getByRole("banner").getByText("Management", { exact: true })).toBeVisible();
  await expect(page.getByText("Read-Only Reporting")).toBeVisible();
  await expect(page.getByText("01 · Operations & Triage")).toBeVisible();
  await expect(page.getByText("02 · Demand Intelligence & ML")).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Supplier" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ User" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Category" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Add Medicine" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New Purchase Order" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add Stock Batch" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  await nav.getByRole("button", { name: /Formulary Catalog/ }).click();
  await expect(page.getByText("03 · Formulary Catalog")).toBeVisible();
  await expect(
    page.locator("#section-medicines").getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  await nav.getByRole("button", { name: /Categories/ }).click();
  await expect(page.getByText("04 · Ledger & Administration")).toBeVisible();
  await expect(
    page.locator("#section-categories").getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  await nav.getByRole("button", { name: /Suppliers/ }).click();
  await expect(
    page.locator("#section-suppliers").getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  await nav.getByRole("button", { name: /Batches & Expiry/ }).click();
  await expect(
    page.locator("#section-batches").getByRole("button", { name: "Add Stock Batch" }),
  ).toHaveCount(0);
  await expect(
    page.locator("#section-batches").getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  const batchRow = page.getByRole("row").filter({ hasText: "QA-BATCH-1" });
  await expect(batchRow.getByRole("button", { name: "Issue" })).toHaveCount(0);
  await expect(batchRow.getByRole("button", { name: "Adjust" })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: /Audit Trail/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Audit log" })).toHaveCount(0);
});

test("keeps dashboard and audit controls usable on narrow screens", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await page.setViewportSize({ width: 320, height: 900 });
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /Audit Trail/ })
    .click();

  const auditControls = [
    page.getByRole("searchbox", { name: "Search audit log" }),
    page.getByRole("button", { name: "Search", exact: true }),
    page.getByRole("button", { name: "Export CSV" }),
  ];

  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const control of auditControls) {
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    }

    if (width === 320) {
      await auditControls[0].focus();
      await page.keyboard.press("Tab");
      await expect(auditControls[1]).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(auditControls[2]).toBeFocused();
    }

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);
  }
});

test("opens the medicine form as a named, keyboard-ready dialog", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await signIn(page);
  await page.getByRole("button", { name: "+ Add Medicine" }).click();

  const dialog = page.getByRole("dialog", { name: "Add medicine" });
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel("Generic name")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Brand name")).toBeFocused();

  const closeButton = dialog.getByRole("button", { name: "Close" });
  const saveButton = dialog.getByRole("button", { name: "Save medicine" });
  await saveButton.focus();
  await page.keyboard.press("Tab");
  await expect(closeButton).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(saveButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "+ Add Medicine" }),
  ).toBeFocused();
});

test("renders LightGBM next-day and 7-day horizon forecasts with evaluation metrics", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin", true);
  await signIn(page);

  await expect(page.getByText(/LightGBM 7d: 4\.50\/day/)).toBeVisible();
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /ML & Analytics/ })
    .click();
  await expect(page.getByText("Operational Model Evaluation")).toBeVisible();
  await expect(page.getByText(/lightgbm_l1_tuned/).first()).toBeVisible();
  await expect(page.getByText("(lightgbm_l1_tuned)")).toBeVisible();
  await expect(page.getByText("Top signal drivers")).toBeVisible();
  await expect(page.getByText("same_weekday_mean_4w")).toBeVisible();
  await expect(page.getByText("Rolling CV model benchmark")).toBeVisible();
  await expect(page.getByText("extra_trees")).toBeVisible();
  await expect(page.getByText(/4\.75 units/).first()).toBeVisible();
  await expect(page.getByText(/7-day LightGBM average outlook:/)).toBeVisible();
  await expect(page.getByText("ML: 4.75 units")).toBeVisible();

  await page.getByRole("button", { name: "Retrain Python ML model" }).click();
  await expect(page.getByText(/Retrained lightgbm_l1_tuned \(operational\)/)).toBeVisible();
});

test("navigates across all dashboard sections, shortcuts, and scanner dialog with role-scoped controls", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin", true, false, false, true);
  await signIn(page);

  await page.keyboard.press("Control+k");
  await expect(
    page.getByPlaceholder("Search catalog (Cmd+K)..."),
  ).toBeFocused();

  await page.getByRole("button", { name: /Scan Barcode/ }).click();
  const scannerDialog = page.getByRole("dialog", {
    name: "Scan barcode or QR code",
  });
  await expect(scannerDialog).toBeVisible();
  await scannerDialog.getByRole("button", { name: "Close" }).click();
  await expect(scannerDialog).toHaveCount(0);

  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  await nav.getByRole("button", { name: /ML & Analytics/ }).click();
  await expect(
    page.getByRole("heading", { name: "Forecast baseline" }),
  ).toBeVisible();

  await nav.getByRole("button", { name: /Batches & Expiry/ }).click();
  await expect(
    page.getByRole("heading", { name: "Received batches" }),
  ).toBeVisible();

  await nav.getByRole("button", { name: /Audit Trail/ }).click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();

  await nav.getByRole("button", { name: /User Management/ }).click();
  await expect(page.getByRole("heading", { name: "User access" })).toBeVisible();
  await nav.getByRole("button", { name: /ML & Analytics/ }).click();
  await expect(page.getByRole("button", { name: "Retrain Python ML model" })).toBeVisible();

  for (const [roleName, expectAuditNav] of [
    ["Pharmacist", false],
    ["Inventory Manager", true],
    ["Staff", false],
    ["Management", false],
  ] as const) {
    await page.getByRole("button", { name: "Sign out" }).click();
    await mockDashboardApi(page, roleName, true, false, false, true);
    await signIn(page);
    const roleNav = page.getByRole("navigation", { name: "Workspace navigation" });
    await expect(roleNav.getByRole("button", { name: /Audit Trail/ })).toHaveCount(
      expectAuditNav ? 1 : 0,
    );
    await expect(roleNav.getByRole("button", { name: /User Management/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retrain Python ML model" })).toHaveCount(0);
    await roleNav.getByRole("button", { name: /Stock Movements/ }).click();
    await expect(
      page.getByRole("heading", { name: "Stock transaction history" }),
    ).toBeVisible();
  }
});

test("supports resetting a temporary password via resetToken link and forgot-password flow", async ({
  page,
}) => {
  let resetSubmittedBody: { token?: string; newPassword?: string } | null = null;
  let forgotSubmittedEmail = "";

  await page.route("**/api/v1/auth/reset-password", async (route) => {
    resetSubmittedBody = route.request().postDataJSON() as {
      token?: string;
      newPassword?: string;
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: { passwordReset: true, email: "new.staff@pharmasense.tech" },
      }),
    });
  });

  await page.route("**/api/v1/auth/forgot-password", async (route) => {
    const payload = route.request().postDataJSON() as { email?: string };
    forgotSubmittedEmail = payload.email ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          message:
            "If an active account exists for that email address, a password reset link has been sent.",
        },
      }),
    });
  });

  await page.goto("/?resetToken=sample-reset-token");
  await expect(
    page.getByRole("heading", { name: "Set a new password" }),
  ).toBeVisible();

  await page.getByLabel("New password", { exact: true }).fill("NewSecurePass123!");
  await page.getByLabel("Confirm new password").fill("NewSecurePass123!");
  await page.getByRole("button", { name: "Update password" }).click();

  expect(resetSubmittedBody).toEqual({
    token: "sample-reset-token",
    newPassword: "NewSecurePass123!",
  });
  await expect(
    page.getByText("Password updated. Sign in with your email and new password."),
  ).toBeVisible();
  expect(page.url()).not.toContain("resetToken=");

  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  await page.getByLabel("Email address").fill("forgot.user@pharmasense.tech");
  await page.getByRole("button", { name: "Send password reset link" }).click();

  expect(forgotSubmittedEmail).toBe("forgot.user@pharmasense.tech");
  await expect(
    page.getByText(/If an active account exists for that email address/),
  ).toBeVisible();
});

test("clears stale sessions on 401 responses and expired JWTs", async ({
  page,
}) => {
  await page.route("**/api/v1/**", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        error: "Invalid or expired authentication token",
      }),
    });
  });

  await page.addInitScript(() => {
    localStorage.setItem(
      "pharmasense-session",
      JSON.stringify({
        token: "revoked-or-stale-token",
        user: { id: 1, name: "QA Admin", email: "qa@pharmasense.local", role: "Admin" },
      }),
    );
  });

  await page.goto("/");
  await expect(
    page.getByText("Your session has expired or is no longer valid. Please sign in again."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in to dashboard" })).toBeVisible();
});

test("provides mobile bottom app bar and slide-over menu with zero horizontal overflow", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const mobileBar = page.getByRole("navigation", {
    name: "Mobile quick navigation",
  });
  await expect(mobileBar).toBeVisible();

  await mobileBar.getByRole("button", { name: /Alerts/ }).click();
  await expect(
    page.getByRole("heading", { name: "Inventory alerts" }),
  ).toBeVisible();

  await mobileBar.getByRole("button", { name: "Menu" }).click();
  const drawer = page.getByRole("dialog", { name: "Mobile workspace menu" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /User Management/ }).click();
  await expect(drawer).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "User access" }),
  ).toBeVisible();

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);
  }
});

test("hides Load demo data action from Staff", async ({ page }) => {
  await mockDashboardApi(page, "Staff");
  await signIn(page);
  await expect(page.getByRole("button", { name: "Load demo data" })).toHaveCount(0);
});

test("allows Admin to load demo workspace and shows one-time RBAC credentials", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await page.route("**/api/v1/admin/seed-demo", async (route) => {
    const requestBody = route.request().postDataJSON() as {
      confirm: boolean;
      includeRoleAccounts: boolean;
    };
    expect(requestBody.confirm).toBe(true);
    expect(requestBody.includeRoleAccounts).toBe(true);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          categoriesSeeded: 7,
          suppliersSeeded: 5,
          medicinesSeeded: 26,
          batchesSeeded: 50,
          transactionsCreated: 630,
          alertsActive: 9,
          demoAccounts: [
            {
              name: "Demo Pharmacist",
              email: "pharmacist.demo@pharmasense.local",
              role: "Pharmacist",
              temporaryPassword: "DemoPass!1234567",
              status: "created",
            },
            {
              name: "Demo Inventory Manager",
              email: "manager.demo@pharmasense.local",
              role: "Inventory Manager",
              temporaryPassword: "DemoPass!2345678",
              status: "created",
            },
            {
              name: "Demo Staff",
              email: "staff.demo@pharmasense.local",
              role: "Staff",
              temporaryPassword: "DemoPass!3456789",
              status: "created",
            },
            {
              name: "Demo Management",
              email: "management.demo@pharmasense.local",
              role: "Management",
              temporaryPassword: "DemoPass!4567890",
              status: "created",
            },
          ],
        },
      }),
    });
  });

  await signIn(page);
  await page.getByRole("button", { name: "Load demo data" }).first().click();

  const dialog = page.getByRole("dialog", { name: "Load demo workspace" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Seed demo data" }).click();

  await expect(
    dialog.getByText(
      "Demo workspace loaded: 26 medicines, 50 batches, 630 new movements, 9 alerts.",
    ),
  ).toBeVisible();
  await expect(dialog.getByText("pharmacist.demo@pharmasense.local")).toBeVisible();
  await expect(dialog.getByText("DemoPass!1234567")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Copy credentials" })).toBeVisible();
});

test("identifies scanned barcode or QR code medicine details via scan-lookup and pre-fills Add medicine", async ({
  page,
}) => {
  await mockDashboardApi(page, "Admin");
  await page.route("**/api/v1/medicines/scan-lookup", async (route) => {
    const body = route.request().postDataJSON() as { code: string; hint?: string };
    expect(body.code).toContain("08901234567892");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          scannedCode: body.code,
          parsed: {
            rawCode: body.code,
            format: "gs1_digital_link",
            normalizedBarcode: "08901234567892",
            batchNumber: "LOT88",
            expiryDate: "2027-06-30",
            serialNumber: null,
            structuredFields: {},
          },
          inventoryMatch: null,
          openFdaMatch: null,
          aiLookup: {
            configured: true,
            model: "gpt-4o-mini",
            status: "ok",
            details: {
              identified: true,
              confidence: "high",
              genericName: "Amoxicillin",
              brandName: "Amoxil",
              manufacturer: "GSK",
              dosageForm: "500 mg capsule",
              unit: "capsule",
              suggestedCategory: "QA category",
              therapeuticClass: "Penicillin antibiotic",
              activeIngredients: ["Amoxicillin 500 mg"],
              indications: ["Bacterial respiratory tract infections"],
              usageNotes: "Take at evenly spaced intervals.",
              warnings: ["Check for penicillin hypersensitivity."],
              storageConditions: "Store below 25°C in a dry place.",
              identificationBasis: "Identified from GS1 QR payload and reference database.",
              disclaimer: "Reference information for inventory support only; verify physical packaging label before dispensing.",
            },
          },
        },
      }),
    });
  });

  await signIn(page);
  await page.getByRole("button", { name: /Scan Barcode/ }).click();

  const scannerDialog = page.getByRole("dialog", { name: "Scan barcode or QR code" });
  await expect(scannerDialog).toBeVisible();

  await scannerDialog
    .getByLabel("Barcode or QR code value")
    .fill("https://id.gs1.org/01/08901234567892/10/LOT88/17/270630");
  await scannerDialog.getByRole("button", { name: "Identify medicine" }).click();

  await expect(scannerDialog.getByText("LOT88", { exact: true })).toBeVisible();
  await expect(scannerDialog.getByText("2027-06-30")).toBeVisible();
  await expect(scannerDialog.getByText("Amoxil · Amoxicillin")).toBeVisible();
  await expect(scannerDialog.getByText("Penicillin antibiotic")).toBeVisible();
  await expect(scannerDialog.getByText("Check for penicillin hypersensitivity.")).toBeVisible();

  await scannerDialog.getByRole("button", { name: "Pre-fill Add Medicine" }).click();
  const medicineDialog = page.getByRole("dialog", { name: "Add medicine" });
  await expect(medicineDialog).toBeVisible();
  await expect(medicineDialog.getByLabel("Generic name")).toHaveValue("Amoxicillin");
  await expect(medicineDialog.getByLabel("Brand name")).toHaveValue("Amoxil");
  await expect(medicineDialog.getByPlaceholder("Scan or enter a barcode")).toHaveValue("08901234567892");
});

test("supports domain QR link and free openFDA fallback hint when OpenAI quota is exceeded", async ({
  page,
}) => {
  await mockDashboardApi(page, "Staff");
  await page.route("**/api/v1/medicines/scan-lookup", async (route) => {
    const body = route.request().postDataJSON() as { code: string; hint?: string };
    if (!body.hint) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            scannedCode: "QR.1MG.COM/5LEN2HCFS7EKCW2N",
            parsed: {
              rawCode: "QR.1MG.COM/5LEN2HCFS7EKCW2N",
              format: "url_qr",
              resolvedUrl: "https://qr.1mg.com/5LEN2HCFS7EKCW2N",
              normalizedBarcode: null,
              batchNumber: null,
              expiryDate: null,
              serialNumber: null,
              structuredFields: {},
            },
            inventoryMatch: null,
            openFdaMatch: null,
            aiLookup: {
              configured: true,
              model: "gpt-4o-mini",
              status: "error",
              error: "OpenAI quota exceeded for OpenAPI_KEY (429 insufficient_quota)",
              details: null,
            },
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          scannedCode: "QR.1MG.COM/5LEN2HCFS7EKCW2N",
          parsed: {
            rawCode: "QR.1MG.COM/5LEN2HCFS7EKCW2N",
            format: "url_qr",
            resolvedUrl: "https://qr.1mg.com/5LEN2HCFS7EKCW2N",
            normalizedBarcode: null,
            batchNumber: null,
            expiryDate: null,
            serialNumber: null,
            structuredFields: {},
          },
          inventoryMatch: null,
          openFdaMatch: {
            brandName: "TYLENOL",
            genericName: "ACETAMINOPHEN",
            labelerName: "McNeil Consumer Healthcare",
            dosageForm: "TABLET",
            productNdc: "50580-449",
            activeIngredients: ["ACETAMINOPHEN"],
            pharmClass: ["Analgesic"],
          },
          aiLookup: {
            configured: true,
            model: "gpt-4o-mini",
            status: "error",
            error: "OpenAI quota exceeded for OpenAPI_KEY (429 insufficient_quota)",
            details: {
              identified: true,
              confidence: "medium",
              genericName: "ACETAMINOPHEN",
              brandName: "TYLENOL",
              manufacturer: "McNeil Consumer Healthcare",
              dosageForm: "TABLET",
              unit: "Tablet",
              suggestedCategory: "Analgesics",
              therapeuticClass: "Analgesic",
              activeIngredients: ["ACETAMINOPHEN"],
              indications: ["Temporarily reduces fever and relieves minor aches and pains."],
              usageNotes: null,
              warnings: ["Do not exceed recommended dose."],
              storageConditions: null,
              identificationBasis: "Matched public openFDA drug reference.",
              disclaimer: "Reference information for inventory support only; verify physical packaging label before dispensing.",
            },
          },
        },
      }),
    });
  });

  await signIn(page);
  await page.getByRole("button", { name: /Scan Barcode/ }).click();

  const scannerDialog = page.getByRole("dialog", { name: "Scan barcode or QR code" });
  await scannerDialog.getByLabel("Barcode or QR code value").fill("QR.1MG.COM/5LEN2HCFS7EKCW2N");
  await scannerDialog.getByRole("button", { name: "Identify medicine" }).click();

  await expect(scannerDialog.getByRole("link", { name: /Open QR verification link/ })).toHaveAttribute(
    "href",
    "https://qr.1mg.com/5LEN2HCFS7EKCW2N",
  );
  await expect(scannerDialog.getByText(/429 insufficient_quota/)).toBeVisible();

  await scannerDialog.getByLabel("Packaging hint for medicine lookup").fill("Paracetamol");
  await scannerDialog.getByRole("button", { name: "Identify with hint" }).click();

  await expect(scannerDialog.getByText("Reference Monograph (openFDA / Catalog fallback)")).toBeVisible();
  await expect(scannerDialog.getByText("TYLENOL · ACETAMINOPHEN")).toBeVisible();
  await expect(scannerDialog.getByText("Do not exceed recommended dose.")).toBeVisible();
});

test("supports dedicated Settings screen with 2FA setup, session revocation, preferences, and Admin workspace settings", async ({
  page,
}) => {
  let mfaEnabled = false;
  let recoveryCodesRemaining = 0;
  let savedPrefs = {
    defaultSection: "all",
    tableDensity: "comfortable",
    defaultMedicineUnit: "Tablet",
    defaultReorderLevel: 10,
    autoLookupOnScan: true,
  };
  let workspaceSettings = {
    pharmacyName: "PharmaSense",
    expiryWarningDays: 30,
    forecastWindowDays: 7,
    forecastHorizonDays: 7,
    replenishmentWindowDays: 30,
    replenishmentTargetDays: 14,
    updatedAt: null as string | null,
  };

  await mockDashboardApi(page, "Admin");
  await page.route("**/api/v1/auth/me", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as {
        name?: string;
        email?: string;
        preferences?: typeof savedPrefs;
      };
      if (body.preferences) {
        savedPrefs = { ...savedPrefs, ...body.preferences };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            id: 1,
            name: body.name ?? "QA User",
            email: body.email ?? "qa@pharmasense.local",
            role: "Admin",
            mfaEnabled,
            recoveryCodesRemaining,
            mfaRequiredByPolicy: false,
            preferences: savedPrefs,
          },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          id: 1,
          name: "QA User",
          email: "qa@pharmasense.local",
          role: "Admin",
          mfaEnabled,
          recoveryCodesRemaining,
          mfaRequiredByPolicy: false,
          preferences: savedPrefs,
        },
      }),
    });
  });

  await page.route("**/api/v1/settings**", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Partial<typeof workspaceSettings>;
      workspaceSettings = {
        ...workspaceSettings,
        ...body,
        updatedAt: "2026-12-09T12:00:00.000Z",
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: { workspace: workspaceSettings },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          workspace: workspaceSettings,
          capabilities: {
            requirePrivilegedMfa: false,
            mfaEncryptionConfigured: true,
            emailConfigured: true,
            aiLookupConfigured: false,
            demoSeedEnabled: true,
          },
        },
      }),
    });
  });

  await page.route("**/api/v1/auth/mfa/enroll/start", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          secret: "JBSWY3DPEHPK3PXP",
          otpauthUrl: "otpauth://totp/PharmaSense:qa@pharmasense.local?secret=JBSWY3DPEHPK3PXP&issuer=PharmaSense",
        },
      }),
    });
  });

  await page.route("**/api/v1/auth/mfa/enroll/confirm", async (route) => {
    mfaEnabled = true;
    recoveryCodesRemaining = 10;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          mfaEnabled: true,
          recoveryCodesRemaining: 10,
          recoveryCodes: [
            "CODE-1111", "CODE-2222", "CODE-3333", "CODE-4444", "CODE-5555",
            "CODE-6666", "CODE-7777", "CODE-8888", "CODE-9999", "CODE-0000",
          ],
        },
      }),
    });
  });

  await page.route("**/api/v1/auth/sessions/revoke-all", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        data: {
          token: "refreshed-session-token",
          revokedOtherSessions: true,
          user: { id: 1, name: "QA User", email: "qa@pharmasense.local", role: "Admin" },
        },
      }),
    });
  });

  await signIn(page);

  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /^Settings$/ })
    .click();

  const settings = page.getByRole("region", { name: "Account settings" });
  await expect(settings).toBeVisible();
  await expect(settings.getByText("Role & permissions")).toBeVisible();

  // Security & 2FA tab
  await settings.getByRole("tab", { name: "Security & 2FA" }).click();
  await settings.getByRole("button", { name: "Set up authenticator" }).click();
  await expect(settings.getByLabel("Authenticator manual setup key")).toHaveText("JBSWY3DPEHPK3PXP");
  await settings.getByPlaceholder("123456").fill("123456");
  await settings.getByRole("button", { name: "Verify & enable 2FA" }).click();
  await expect(settings.getByLabel("New two-factor recovery codes")).toContainText("CODE-1111");
  await expect(settings.getByText("10 / 10")).toBeVisible();

  await settings.getByRole("button", { name: "Sign out all other devices" }).click();
  await expect(settings.getByText(/All other active sessions and devices have been signed out/)).toBeVisible();

  // Preferences tab
  await settings.getByRole("tab", { name: "Preferences" }).click();
  await settings.getByLabel("Table density").selectOption("compact");
  await settings.getByLabel("Default unit for new medicines").selectOption("Capsule");
  await settings.getByLabel("Default reorder level for new medicines").fill("25");
  await settings.getByRole("button", { name: "Save preferences" }).click();
  await expect(settings.getByText("Personal preferences saved and applied.")).toBeVisible();
  await expect(page.locator(".dashboard-shell.density-compact")).toBeVisible();

  // Workspace & System tab
  await settings.getByRole("tab", { name: "Workspace & System" }).click();
  await settings.getByLabel("Workspace display name").fill("Metro Dispensary");
  await settings.getByLabel("Expiry warning window (days)").fill("45");
  await settings.getByRole("button", { name: "Save workspace settings" }).click();
  await expect(settings.getByText(/Workspace thresholds saved/)).toBeVisible();
  await expect(page.locator("aside")).toContainText("Metro Dispensary");
  await expect(settings.getByText("openFDA fallback")).toBeVisible();

  // Verify saved medicine defaults apply in Add Medicine modal
  await page.getByRole("button", { name: "← Overview" }).click();
  await page.getByRole("button", { name: "+ Add Medicine" }).click();
  await expect(page.getByLabel("Unit")).toHaveValue("Capsule");
  await expect(page.getByLabel("Reorder level")).toHaveValue("25");
  await page.getByRole("button", { name: "Cancel" }).click();

  // Signing out clears compact density & preferences before another role signs in
  await page.getByRole("button", { name: "Sign out" }).click();
  await mockDashboardApi(page, "Management");
  await signIn(page);
  await expect(page.locator(".dashboard-shell.density-compact")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /^Settings$/ })
    .click();
  const mgmtSettings = page.getByRole("region", { name: "Account settings" });
  await mgmtSettings.getByRole("tab", { name: "Workspace & System" }).click();
  await expect(mgmtSettings.getByText("Read-only (Admin only)")).toBeVisible();
  await expect(mgmtSettings.getByLabel("Workspace display name")).toBeDisabled();
  await expect(mgmtSettings.getByRole("button", { name: "Save workspace settings" })).toHaveCount(0);
  await expect(mgmtSettings.getByRole("button", { name: "Open User Management" })).toHaveCount(0);
});

test("enforces role-scoped Settings permissions and shortcuts across Pharmacist, Inventory Manager, Staff, and Management", async ({
  page,
}) => {
  const roleCases = [
    {
      role: "Pharmacist",
      expectCatalogWrite: true,
      expectSuppliers: false,
      expectAuditShortcut: false,
      expectUserMgmt: false,
    },
    {
      role: "Inventory Manager",
      expectCatalogWrite: true,
      expectSuppliers: true,
      expectAuditShortcut: true,
      expectUserMgmt: false,
    },
    {
      role: "Staff",
      expectCatalogWrite: false,
      expectSuppliers: false,
      expectAuditShortcut: false,
      expectUserMgmt: false,
    },
    {
      role: "Management",
      expectCatalogWrite: false,
      expectSuppliers: false,
      expectAuditShortcut: false,
      expectUserMgmt: false,
    },
  ] as const;

  for (const rc of roleCases) {
    await mockDashboardApi(page, rc.role);
    await signIn(page);
    await page
      .getByRole("navigation", { name: "Workspace navigation" })
      .getByRole("button", { name: /^Settings$/ })
      .click();

    const settings = page.getByRole("region", { name: "Account settings" });
    await expect(settings).toBeVisible();
    await expect(settings.getByText("Role & permissions")).toBeVisible();
    await expect(settings).toContainText(rc.expectCatalogWrite ? "Read & Write" : "Read-only");
    await expect(
      settings.locator("div").filter({ hasText: /^Manage suppliers/ }).first(),
    ).toContainText(rc.expectSuppliers ? "Allowed" : "Read-only");

    await settings.getByRole("tab", { name: "Preferences" }).click();
    const landingSelect = settings.getByLabel("Default landing screen");
    await expect(landingSelect.locator('option[value="section-audit"]')).toHaveCount(
      rc.expectAuditShortcut ? 1 : 0,
    );
    await expect(landingSelect.locator('option[value="section-users"]')).toHaveCount(
      rc.expectUserMgmt ? 1 : 0,
    );

    await settings.getByRole("tab", { name: "Workspace & System" }).click();
    await expect(settings.getByText("Read-only (Admin only)")).toBeVisible();
    await expect(settings.getByRole("button", { name: "Open Audit Trail" })).toHaveCount(
      rc.expectAuditShortcut ? 1 : 0,
    );
    await expect(settings.getByRole("button", { name: "Open User Management" })).toHaveCount(0);

    await page.getByRole("button", { name: "Sign out" }).click();
  }
});

test("displays user lifecycle notification status on role change and handles safe user deletion", async ({
  page,
}) => {
  const mockUsers = [
    {
      id: 1,
      name: "Admin User",
      email: "admin@pharmasense.local",
      active: true,
      mfaEnabled: true,
      createdAt: "2026-04-01T00:00:00.000Z",
      role: { id: 1, name: "Admin" },
    },
    {
      id: 2,
      name: "Maya Patel",
      email: "maya@pharmasense.local",
      active: true,
      mfaEnabled: false,
      createdAt: "2026-04-02T00:00:00.000Z",
      role: { id: 4, name: "Staff" },
    },
    {
      id: 3,
      name: "Jordan Lee",
      email: "jordan@pharmasense.local",
      active: true,
      mfaEnabled: false,
      createdAt: "2026-04-03T00:00:00.000Z",
      role: { id: 4, name: "Staff" },
    },
  ];
  const mockRoles = [
    { id: 1, name: "Admin" },
    { id: 2, name: "Pharmacist" },
    { id: 3, name: "Inventory Manager" },
    { id: 4, name: "Staff" },
    { id: 5, name: "Management" },
  ];

  await mockDashboardApi(page, "Admin");
  await page.route("**/api/v1/users/roles", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data: mockRoles }),
    });
  });
  await page.route("**/api/v1/users", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: mockUsers }),
      });
      return;
    }
    await route.fallback();
  });
  await page.route("**/api/v1/users/2", async (route) => {
    if (route.request().method() === "PATCH") {
      const payload = route.request().postDataJSON() as { roleId?: number };
      const nextRole = mockRoles.find((r) => r.id === payload.roleId) ?? mockUsers[1].role;
      mockUsers[1] = { ...mockUsers[1], role: nextRole };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: mockUsers[1],
          meta: {
            emailDelivery: { sent: true, skipped: false, messageId: "msg-role" },
            notifications: [
              { event: "role_changed", delivery: { sent: true, skipped: false, messageId: "msg-role" } },
            ],
          },
        }),
      });
      return;
    }
    if (route.request().method() === "DELETE") {
      const idx = mockUsers.findIndex((u) => u.id === 2);
      if (idx >= 0) mockUsers.splice(idx, 1);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: { deleted: true, id: 2 },
          meta: { emailDelivery: { sent: true, skipped: false, messageId: "msg-del" } },
        }),
      });
      return;
    }
    await route.fallback();
  });
  await page.route("**/api/v1/users/3", async (route) => {
    if (route.request().method() === "DELETE") {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
          error: {
            code: "USER_HAS_HISTORY",
            message: "This user has inventory or audit history. Deactivate the account instead to preserve the audit trail.",
          },
        }),
      });
      return;
    }
    await route.fallback();
  });

  await signIn(page);
  await page
    .getByRole("navigation", { name: "Workspace navigation" })
    .getByRole("button", { name: /User Management/ })
    .click();

  const usersSection = page.locator("#section-users");
  await expect(usersSection.getByRole("heading", { name: "User access" })).toBeVisible();

  const mayaRow = usersSection.locator("tr", { hasText: "Maya Patel" });
  await mayaRow.getByRole("button", { name: "Edit" }).click();

  const editDialog = page.getByRole("dialog", { name: "Edit user" });
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel("Role").selectOption("2");
  await editDialog.getByRole("button", { name: "Save changes" }).click();

  await expect(usersSection.getByText(/Notification email sent for role change\./)).toBeVisible();
  await expect(mayaRow).toContainText("Pharmacist");

  page.on("dialog", (dialog) => dialog.accept());

  const jordanRow = usersSection.locator("tr", { hasText: "Jordan Lee" });
  await jordanRow.getByRole("button", { name: "Delete" }).click();
  await expect(usersSection.getByText(/Deactivate the account instead to preserve the audit trail\./)).toBeVisible();

  await mayaRow.getByRole("button", { name: "Delete" }).click();
  await expect(usersSection.getByText(/User Maya Patel deleted and notification email sent to maya@pharmasense\.local\./)).toBeVisible();
  await expect(usersSection.locator("tr", { hasText: "Maya Patel" })).toHaveCount(0);
});
