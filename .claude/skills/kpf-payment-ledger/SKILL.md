---
name: kpf-payment-ledger
description: Use for KPF Razorpay integration, cash collection, payment reconciliation, refunds, invoice snapshots, financial ledger posting and money/stock idempotency.
---

# KPF Payment and Ledger Integrity

- Create Razorpay orders only from the server after order approval. Client sends only an intent; server calculates amount from stored order quote/snapshot and current rules.
- Verify Razorpay payment signatures on server. Verify webhook HMAC against exact raw request body and secret; do not parse/re-serialize before verification.
- Deduplicate provider events using unique provider event/payment/order identifiers. Handle retries, duplicate/out-of-order webhook events and reconciliation safely.
- A client redirect or SDK callback is not proof of paid status. Only verified server/provider evidence updates payment state.
- After confirmed full payment, execute order paid transition, inventory decrement, ledger posting and audit event using idempotent transactional workflow. If stock is insufficient due concurrency, create controlled stock/payment exception and refund/compensation workflow; never charge silently with no fulfilment path.
- Cash request is invoice-bound, amount immutable, customer in-app confirmed, collector identity recorded, reject reason mandatory. A Marketing-user request needs GM/Super Admin approval and nobody approves their own request. Counter cash entered by Super Admin needs no approval (owner 2026-12-08, PRD 13.3; the decision carries approvalWaived and the audit entry records it); the customer in-app confirmation still applies. Super Admin later types the bank transaction number against counter cash (POST /admin/cash-collections/{id}/bank-transaction-number): a manual record, not a bank check, so never describe it as verified. Hold order/ledger until valid confirmation.
- Refund action is Super Admin-authorized and recorded separately; retain original payment record and link reversal/refund. Reconcile gateway fees in separate ledger/report fields.
- Store invoice/order totals as immutable snapshots of product, variant, quantity, tax-inclusive price, discount/coupon, final total, currency, customer/GST details and invoice numbering. Corrections use credit/debit/reversal documents where legally appropriate.
- Use integer paise or Decimal128 for INR. No floating-point arithmetic. Never permit client-supplied amount/discount/tax/paymentStatus to be authoritative.
- Test amount tampering, signature failures, replay, delayed callback, timeout, duplicate request, concurrent last-stock purchase, partial provider outage and reconciliation mismatch.
