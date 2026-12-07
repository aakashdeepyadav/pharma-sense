# Production Sign-off and Release Governance

## Verified status

The replenishment review workflow, SendCorex onboarding/password-reset email
delivery (`noreply@pharmasense.tech`), aligned 23-feature LightGBM inference
(`lightgbm_l1_tuned`), and Clinical Ledger UI are implemented. Verification
recorded on 2026-12-07 passed against the configured local PostgreSQL database:

- Backend TypeScript build: passed
- Backend test suite: 53 passed, including SendCorex email unit/integration tests, single-use reset-link coverage, and MFA unit, enrollment, recovery, and admin reset coverage
- Frontend production build: passed
- Frontend lint: passed (`0` warnings, `0` errors)
- Mocked Playwright browser suite: 20 passed, including `/?resetToken=...` temporary password reset, Forgot password?, MFA enrollment/verification, and full sidebar navigation
- Python readiness check & unit tests: 6 passed (`baseline_ready: true`, `production_ready: false`)
- Database quality: passed with `0` errors (`9` expected `EXPIRED_BATCH_HAS_STOCK` warnings on aged local demo batches)
- Stock reconciliation: `0` discrepancies and `0` unsupported movements
- Both database checks reported `modifiedData: false`
- Earlier 2026-10-21 checks also verified MFA migration/API flow on a disposable schema, a live Playwright workflow against an isolated disposable PostgreSQL database (`2.4 minutes`), 0 production dependency audit vulnerabilities, and read-only local browser smoke (`290` unique stock transaction rows)
- Paginated API collections use stable secondary ID ordering to prevent records
  from repeating or disappearing when primary sort values tie

## Conclusion

The system is **not signed off for production deployment**. Local database,
automated checks, and the disposable-database live workflow pass. A Render
Blueprint requires MFA for all operational roles, with encrypted authenticator
secrets and one-time recovery codes implemented in the application. No hosted
deployment, deployed MFA recovery rehearsal, backup/restore rehearsal, or
rollback evidence exists yet. Forecast and replenishment outputs remain
advisory and must not trigger autonomous inventory action. The current
forecasting artifact is trained and evaluated on the expanded operational
dataset, but it is not production-approved: the dataset has no
stockout-censored rows, and governance, privacy, business, and deployment
sign-off are still required.

## Release rules

1. Preserve the current operational dataset and model as review candidates for
   future comparisons; do not call them approved production baselines until
   governance sign-off is recorded.
2. Treat forecasting as advisory and human-reviewed.
3. Require a reviewer decision before any operational action is taken from forecast output.
4. Record every recommendation, review action, and override in the audit trail.
5. Continue monitoring data drift and model quality before broader rollout.

## Required next actions

- Freeze the operational dataset and model baseline only after data-governance
  approval.
- Complete a deployment rehearsal against the selected target environment.
- Verify MFA enrollment, recovery codes, and administrator recovery for operational accounts before use.
- Review the forecast risk and replenishment recommendation workflow.
- Verify audit logging for every recommendation decision.
- Confirm that no stock movement is triggered automatically from a review decision.
- Assign production hosting, backup, secret, and rollback owners.
- Use the project checklists in this repository for deployment and release sign-off.

## Commands for final verification

```bash
cd "c:\Users\aakas\Documents\PlayGround 2.0\PharmaSense"
python research/check_data_readiness.py
cd backend
npm test
```

## Related project documents

- [README.md](../README.md)
- [RELEASE_CHECKLIST.md](./RELEASE_CHECKLIST.md)
- [DEPLOYMENT_RUNBOOK.md](./DEPLOYMENT_RUNBOOK.md)
- [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)
- [DATABASE_QUALITY.md](./DATABASE_QUALITY.md)

## Sign-off statement

This project is now in the controlled pilot-release phase and should proceed with governance, auditability, and human review as the release gate.
