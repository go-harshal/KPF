# API Coverage Delta — Release 1 Contract v1.0 to v1.1

This is a semantic coverage checklist, not a declaration that routes have been created. The current contract still has 187 operations.

| Area | Missing/incorrect capability | Must be covered in v1.1 |
|---|---|---|
| Handoff | Customer redeem/review/verify/submit flow is absent or incorrectly modelled in admin namespace | Customer-side endpoints with token-bound access and explicit transitions |
| Favourites | No customer favourites operations | List/add/remove; customer-owned scope |
| Offers | No customer-eligible/assigned offers list | Return eligibility reasons and safe display; quote remains authority |
| Push | No device-token API | Register, rotate, revoke; multiple-device support and logout revocation |
| Notification config | Generic setting `value: {}` | Typed template/provider/channel/language/event routing endpoints |
| Privacy | No consent withdrawal / privacy request lifecycle | Customer submit/query; admin triage/fulfil; retention/legal hold |
| Inventory | Missing list/resolution for stock exception queue | Search, detail, resolve, partial/backorder decision, audit |
| Orders | Management edit/cancel and customer collected action incomplete | Authorised order changes, customer/staff collection state transition |
| Cash | Missing dispute/reversal and SA correction/resubmit | Explicit state transitions and immutable ledger treatment |
| Coupons | Assignment listing and revoke/unassign incomplete | Assignment history, scope, idempotent revoke |
| Tickets | Customer detail/escalation coverage incomplete | Customer details/thread, escalation, assignment and reopen |
| Legal grievance | Generic ticket insufficient for statutory grievance workflow | Separate grievance records, complaint copy, deadlines and escalation |

**Do not implement duplicate endpoints.** Compare all 158 paths and full Blueprint §5.3 inventory before adding the routes. Use a route name only after the operation semantics and auth model are reviewed.
