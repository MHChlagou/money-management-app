# Reserve 3.0 implementation plan

## Deployment constraints
Reserve remains a static PWA hosted on GitHub Pages. The core product must not require a backend, hosted database, login, paid service, or network connection. GitHub Actions remains the build and deployment mechanism.

## Delivered in the foundation branch
- Currency-aware integer minor-unit arithmetic helpers (src/lib/money.js) with TypeScript declarations.
- Automated Node.js tests for monetary conversion, arithmetic, zero-decimal currencies, and invalid values.
- Versioned backup envelope for new exports.
- Backward-compatible import of existing raw v1-v3 JSON backups.
- Pure, independently tested v1-v3 state migrations, including free-text categories and the v1/v2 salary-zero distinction.
- Migration regression coverage verifies input immutability and idempotent re-migration of v4 state.
- Import size limit (10 MiB), structural validation, month-key validation, and unsafe-property rejection.
- CI workflow for pull requests and pushes to main: dependency audit (moderate+ threshold), lint, tests, production build, and native Chromium IndexedDB integration.
- Dependency security refresh removed all 11 npm audit findings without force-upgrading major versions; the current audit reports zero vulnerabilities.
- GitHub Pages deployment remains static; lint and tests now run before each release build.

## IndexedDB shadow-copy milestone (in progress)
- Added a versioned IndexedDB snapshot repository with schema creation, ordered writes, and read-after-write verification.
- Existing localStorage remains the sole source of truth; valid loaded state, successful localStorage saves, and cross-tab updates are mirrored asynchronously to IndexedDB.
- If localStorage is empty but the IndexedDB copy holds data, the app enters recovery mode instead of starting fresh and overwriting the copy.
- Startup never seeds IndexedDB from empty defaults or unreadable/corrupt localStorage, preserving any older recovery snapshot.
- Migrated localStorage state is domain-validated before it can seed the IndexedDB shadow copy; malformed persisted records enter recovery mode instead.
- If localStorage is unreadable, writes are held in memory until the user explicitly restores, imports, or resets data; a recovery banner links to Settings.
- IndexedDB failures never block a save, change the UI state, or disable offline use.
- No automatic IndexedDB-to-app restore or storage cutover is enabled yet. A later milestone must add full round-trip fixtures, recovery UX, and rollback tests before any adapter switch.

## Deliberately not migrated yet
The persisted AppState still stores major-unit decimal numbers in localStorage. The new money helpers establish a safe arithmetic boundary, but changing every stored amount to integer minor units requires a versioned data migration and careful treatment of currencies with zero or three fractional digits. That migration must not be enabled until representative v1-v3 backups have round-trip tests.

The current localStorage store also remains the active persistence layer. IndexedDB migration is a separate, asynchronous migration project and should use dual-read/verified-copy/rollback behavior before localStorage is retired.

## Next implementation milestones
### 3.0.1 — Financial correctness
- Adopt currency-aware minor units in domain calculations and input/output boundaries.
- Add migration fixtures and automated regression tests for existing state versions (completed).
- Ensure recurring-page monthly equivalents and credit balances use the configured currency precision, including zero- and three-decimal currencies.
- [x] Add deterministic regression tests for recurring schedules, month boundaries, upcoming payments, savings contributions, credit schedules, grouped financial totals, multi-currency rounding, forecast lumps, and spending pace.
- Upcoming-payment windows iterate across any number of months; category and daily savings aggregates use currency-aware arithmetic.
- Internal transfers are deferred to the ledger milestone because the current model has no account-to-account transfer records.
- Inject a clock into date-dependent calculation functions (completed).

### 3.1 — Ledger and accounts (foundation in progress)
- Added v4 account and signed ledger transaction types with a backward-compatible v3 migration.
- Added pure append-only transaction helpers, currency-aware account balances, and paired internal transfers.
- Added tests for account balances, transaction validation, transfer atomicity, and zero-net transfer behavior.
- Added a bilingual Accounts workspace: create/archive accounts, record income and expenses, post paired transfers, and inspect current balances and recent movements.
- CSV export now includes ledger entries and account names; archived accounts can be restored.
- Backup import validates account records, transaction references, dates, and balanced transfer pairs.
- Added explicit account reconciliation adjustments and deterministic duplicate fingerprints.
- Added offline CSV statement import with comma/semicolon parsing, localized decimal amounts, date normalization, row-level validation, duplicate preview, and selective import. Existing monthly recurring budgets remain a separate planning layer.
- Later: statement reconciliation and duplicate detection.

### 3.2 — IndexedDB
- [x] Add versioned IndexedDB snapshot repository.
- [x] Mirror canonical localStorage snapshots asynchronously and verify read-after-write.
- [x] Add deterministic round-trip tests for mirrored snapshots and transaction-completion ordering.
- [x] Add a validated IndexedDB snapshot read path and explicit, confirmation-gated recovery from Settings.
- [x] Add interrupted-write and blocked-upgrade regression tests; real-browser storage-eviction coverage remains pending.
- IndexedDB connections now close on version changes and late success after a blocked upgrade.
- Recovery snapshot envelopes now validate timestamps and core v4 collection shapes before being offered for restore; backup import performs the deeper record/reference validation.
- Recovery preparation is isolated from the active store; a validation-first restore helper invokes the active-store replacement callback only after the snapshot has passed parsing and migration. Regression tests prove invalid snapshots leave active state unchanged.
- [x] Prevent empty or invalid localStorage bootstrap from overwriting an existing IndexedDB recovery snapshot.
- [x] Hold writes while recovery is pending and expose a bilingual recovery banner with a direct Settings link.
- [x] Add migration purity and v4 idempotence regression tests.
- [x] Validate migrated localStorage data before mirroring so malformed records cannot replace a known-good recovery snapshot.
- [x] Add a native Chromium IndexedDB integration job covering schema upgrade, write/read verification, fresh-connection recovery reads, and deleted-database recovery behavior.
- [x] Add deterministic localStorage and IndexedDB quota/access/serialization failure tests, plus persistent-storage grant/denial coverage.
- [x] Verify the GitHub Pages production artifact: repository base paths, manifest scope/start URL, icon files, service-worker app shell, and precached JS/CSS bundles.
- [x] Add representative v1-v3 backup import/migration/export round trips and an end-to-end invalid-ledger recovery rollback test.
- [x] Verify a production-built GitHub Pages PWA can reload its app shell offline in native Chromium using a Pages-style static host and the real service worker.
- [x] Verify same-origin cross-tab localStorage events update the active application store in two real Chromium tabs.
- [ ] Validate browser-specific storage eviction/quota behavior across supported browsers.
- [x] Add real Chromium IndexedDB and localStorage quota-exhaustion tests using the browser's quota override/native storage limits; verify the app mirror fails gracefully and the previous localStorage snapshot remains intact.
- [ ] Switch the active adapter only after full migration and rollback tests pass.
- Keep export/import available as the recovery path; do not add a server dependency.

### 3.3 — Planning and analytics (foundation in progress)
- Added a live net-worth summary across account assets and liabilities.
- Added a historical month-end net-worth trend, accounting for account creation dates and signed ledger movements, with a bilingual chart and assets/debt breakdown.
- Manual ledger movements can be categorized for later spending analysis.
- Added optional monthly category-budget rollover, with deficit protection and a January reset.
- Added optional loan amortization inputs (principal, annual rate, extra installment payment, upfront fees) and a deterministic payoff schedule with interest, total borrowing cost, and payoff date.
- Added emergency-fund coverage estimates using user-marked essential categories, designated savings pots, and the previous three completed months.
- Added annual budget outlook with year-to-date actuals and full-year projection; rollover is not double-counted.
- Model loans with principal, interest rate, payment schedule, fees, and early repayment.
- Keep calculations deterministic and explainable.

### 3.4 — Optional integrations
- AI and bank connectivity must be opt-in and must never expose provider secrets in the static frontend.
- Core finance workflows remain usable offline without these integrations.
- Any synchronization service is optional and separately deployable.

## Validation
Every pull request must pass lint, Node tests, and the production TypeScript/Vite build. Browser E2E and accessibility checks should be added before broad user-facing releases.
