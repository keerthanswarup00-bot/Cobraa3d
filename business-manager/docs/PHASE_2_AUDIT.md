# Phase 2 operational readiness audit

The updated application preserves the 62-product local catalogue and the original finance dashboard snapshot. All 280 workbook source rows are staged locally. The review workspace contains 42 sales, 11 expense entries and 10 investment entries. The remaining rows preserve source context. No staged row has been approved.

## Implemented

| Area | Changes |
| --- | --- |
| Reconciliation | Source row preservation, stable import keys, product matching, duplicate candidates, expense classification, review notes, approval and exclusion. The ₹3,747 potential filament overlap and three blank expenses remain flagged. The 27 month-only sales keep an unknown transaction date. |
| Accounting | Dashboard and monthly reports share revenue, COGS, operating expenses, refunds, and filament loss logic. Only approved historical records enter these totals. Unknown sale costs suppress gross and net profit for the period. Cash events, capital, purchases, recoverable investment, and recorded depreciation are exposed separately. |
| Setup and catalogue | Resumable workflow checklist, opening spool stock and receivables, existing bulk opening stock, lifecycle and fulfilment controls, quick costing, presets, and multi-plate estimates. |
| Operations | Customers can be linked to POS and pre-orders. Accepted quotations can prepare one linked pre-order once verified costing and delivery details are available. Production jobs can link to a pre-order or replenishment and record a successful or failed batch. Multiple printer records are supported. |
| Sales and recovery | Searchable paginated sales, PDF receipts and confirmations, refund/return/exchange links, full advance refunds on cancelled pre-orders, offline pending sales, and private backup/restore including historical review and opening records. |
| Google Sheets | The historical workbook is blocked as a live-sync destination. The live integration retains managed tabs, versioned submissions, status, and retry handling. |
| Deployment | The staging build mode uses its own hostname, D1 binding, Access audience, and backup bucket configuration. |

## Verification

- TypeScript and the frontend production bundle passed.
- All 29 automated tests passed. Added coverage includes historical accounting, offline stock conflict and retry, refunds, cancellation and recovery, opening balances, quotations, and multi-plate costing.
- All 19 migrations applied to disposable local D1. The staging Worker build passed signed administrator and editor checks in the local Worker runtime.
- A desktop browser run verified setup progress, historical approval, disconnect/reconnect sale replay, and PDF download. Six mobile routes fit a 360-pixel viewport. The generated receipt was rendered and reviewed with synthetic data.
- Sheets integration tests used mocked Google endpoints, including retry after a simulated outage and version conflicts.

## Before production

- Provision and authorize the isolated Cloudflare staging resources and a separate live Google workbook. Verify real Access, D1, Sheets, and private receipt storage against staging. Rehearse restore with the matching private receipt objects.
- Verify PWA installation on the devices staff will use. The offline sale queue requires a previously loaded POS session to enter new offline sales. Synchronization is user-triggered and pending entries can be recovered after reopening online.
- Review historical items and enter verified opening figures. The backup retains source rows and also references private receipt objects that must be kept with a recovery set.
- PDF receipts use standard Latin fonts. Confirm names that need other scripts before handing the PDF to customers.
- Refunds in the app are bookkeeping for money returned separately. Replacement sales are linked as exchanges after being recorded. No payment provider is configured.

See the [app README](../README.md) for staging variables, restore procedure, and operational steps.
