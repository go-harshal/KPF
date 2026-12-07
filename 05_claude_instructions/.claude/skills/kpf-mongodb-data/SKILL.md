---
name: kpf-mongodb-data
description: Use for KPF MongoDB collection modelling, schema validation, indexes, unique constraints, aggregation, transactions, stock and ledger consistency or migrations.
---

# KPF MongoDB Data Integrity

1. Follow the collection model and field conventions in the approved blueprint. Use MongoDB ObjectId or documented stable IDs consistently; keep timestamps and actor metadata consistent.
2. Add MongoDB schema validation and unique/compound indexes for business invariants (email/mobile uniqueness, user role/account constraints, product/price key uniqueness, invoice/order identifiers, webhook event IDs, idempotency keys).
3. Use Decimal128 or integer minor currency units for money; never JavaScript binary floating point for financial arithmetic. Use documented unit conversions and decimal precision for weight/count.
4. Use replica set transaction support for multi-document financial/order/inventory writes where required. Keep transactions short; implement retryable transaction handling and idempotent service operations.
5. Inventory decrement must be conditional and atomic (`available >= requested`) and linked to one unique stock movement/order item. No reservations in Release 1. Never allow negative stock or duplicate deduction.
6. Ledger and audit history are append-only. Corrections are reversal/adjustment entries, not mutation/deletion of posted events. No audit update/delete path exists, even for Super Admin.
7. Never persist card/UPI credentials or secrets. Payment provider IDs, verified status and reconciliation evidence only.
8. Use projections to prevent sensitive fields leaking. Do not expose Mongo documents directly; map to response DTOs.
9. Avoid unbounded arrays, unbounded scans and unindexed filters. Review explain plans for frequent queries and test large pagination.
10. Migrations must be versioned, repeatable, backwards-compatible and have explicit rollback/compensation. Never run destructive production migrations without approval and backup verification.
