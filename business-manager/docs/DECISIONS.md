# Hardening decisions

## POS

- A negative available quantity flags the variant in Inventory. Dashboard counts distinct affected products. Exact zero does not need review until a sale makes it negative.
- Undo is limited to the most recent direct POS sale and to the operator who recorded it. The server enforces the ten-minute window. Undo preserves the original sale, tenders, and costing snapshots, records an inverse stock movement, and excludes the voided sale from active financial totals. It reverses internal records. Staff handle any external payment reversal separately.
- Pre-order reservations and fulfilment keep their existing stock checks. Positive movements can reduce an existing deficit without clearing it in one entry.
- The application began untracked in the parent repository. Its source and lockfile are included in the first task commit. The archive route's existing malformed SQL string was corrected to unblock typechecking.

## Pre-orders

- Uncosted active variants stay visible so staff can find them and open the corresponding costing form. Costed variants still need a sale-ready lifecycle. The API rejects stale or forged selections.
- The latest costing join uses the product ID and version together. Version numbers repeat across products.

## Profit

- Dashboard and the monthly report use the same inclusive accounting range. Cash flow stays separate from profit. Stall detail retains its event-only measure under “Event contribution” because standalone filament losses have no event associated with them.

## Recovery

- Restore stages authenticated chunks separately from business records and applies validated rows in one final database transaction. The operator pauses other writes during recovery. Platform memory, database size, and query limits still apply, so use provider recovery tools for backups that exceed the Worker runtime.
- Version 4 backs up receipt metadata and storage keys. Existing receipt files are copied to the private bucket before their inline copies are removed. A restore with missing receipt objects fails before modifying records. Retention prunes only dated JSON objects.
- The app uses the existing programmatic Cloudflare CLI configuration instead of introducing a second competing Worker configuration. Daily backups use a separate UTC cron and retain 30 dated copies.

## Health and connectivity

- The latest successful scheduled backup timestamp survives restores. Error details are administrator-only, and signed-in staff receive only the health summary. Routine unauthenticated traffic is excluded from the error log.
- Read retries are explicit. Save requests do not retry automatically. An interrupted connection can leave a sale's outcome uncertain, so operators check or replay the same immutable transaction instead of opening a duplicate.

## Audit

- Price, inventory, payment, costing, and settings snapshots are captured by SQLite triggers in the mutation transaction. Backup restore preserves recorded snapshots and suppresses manufacturing new changes while replaying rows.
- Audit dates use the workspace's Asia/Kolkata calendar. The administrator view returns the latest 100 matching records. D1 retains the full history.

## Bulk entry

- Catalogue CSV IDs identify products and variants. A batch accepts up to 100 rows and rejects the whole import if any row fails. The normalized content is fingerprinted independent of row order and stored transactionally with the changes.
- Blank price cells clear prices. Opening balances only accept positive quantities with the exact reason “Opening stock.” Basic costing preserves existing optional costs and uses the active machine settings. Spool-based costs stay in the existing costing form.

## Lists

- Sales, movements, pre-orders, and expenses display 50 rows at a time with an exact total and a stable identifier as the sort tie-breaker. Order and expense filters run on the server. Expense rollups include every matching row across pages.

## Problem notes

- Signed-in staff can record a problem on any workspace screen. Only administrators can read or export the notes, which may contain internal details. Retries with the same note ID preserve a single record.

## PWA versioning

- The app shell is network-only. Service worker updates wait for explicit reload, and each distinct client build changes the service worker bytes. Native authenticated CSV, backup, and receipt downloads remain accessible without a custom header because browser navigation cannot attach it.
- Other API calls require a matching contract header. A stale client receives a reload message before execution, including before sale writes.

## Dependency and migration checks

- Direct dependencies are pinned to versions already resolved in the lockfile. The migration test applies each migration to a separate copy of the seeded predecessor and verifies foreign keys and ledger values. The first migration uses a sentinel fixture because the application tables do not exist yet.

## End-to-end checks

- The sale-to-report test uses authenticated Worker requests and a real migrated SQLite database. It calculates the expected money and quantities independently of the app. Browser, Cloudflare Access, and live D1/R2 checks remain part of the operator's staging rehearsal.
