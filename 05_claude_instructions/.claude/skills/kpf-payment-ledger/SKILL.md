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
- Cash request is Marketing-user initiated, invoice-bound, amount immutable, customer in-app confirmed, collector identity recorded, assigned GM/Super Admin approval, no self-approval, reject reason mandatory. Hold order/ledger until valid confirmation.
- Refund action is Super Admin-authorized and recorded separately; retain original payment record and link reversal/refund. Reconcile gateway fees in separate ledger/report fields.
- Store invoice/order totals as immutable snapshots of product, variant, quantity, tax-inclusive price, discount/coupon, final total, currency, customer/GST details and invoice numbering. Corrections use credit/debit/reversal documents where legally appropriate.
- Use integer paise or Decimal128 for INR. No floating-point arithmetic. Never permit client-supplied amount/discount/tax/paymentStatus to be authoritative.
- Test amount tampering, signature failures, replay, delayed callback, timeout, duplicate request, concurrent last-stock purchase, partial provider outage and reconciliation mismatch.
