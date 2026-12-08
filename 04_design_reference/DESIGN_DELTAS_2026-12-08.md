# Design deltas after the owner rulings of 8 December 2026

The SVGs are visual references, not an approved design (CLAUDE.md). On 8 December 2026 the owner's rulings changed some rules the screens show. Text sentences that stated an old rule were edited in place (in the single screen files and in the admin overview sheet). Nothing was redrawn. Layout changes that the rulings call for are listed here for the design pass in Phase 2.

## Text edited in place
| Screen | Old sentence | Now |
|---|---|---|
| A06 geography master | "... Super Admin only." | Super Admin manages; General Manager and Assistant Manager read (parity ruling) |
| A10 price matrix editor | "Base price is managed only by Super Admin." | Created, edited and published by Super Admin and General Manager (Q-02) |
| A17 payments and cash approvals | "Approver cannot edit amount or approve own request." | Adds that counter cash entered by Super Admin has no approval |
| A23 audit viewer | "Super Admin can search and export." | Super Admin, General Manager and Assistant Manager can search; only Super Admin can export (Q-17, parity) |

## Not redrawn: the screens still need these changes
- A17: a column or field for the bank transaction number of counter cash, a status chip (awaiting number / number recorded), a filter for entries awaiting a number, and the entry form. The number is a manual record, not a bank check; the screen must not call it verified.
- A10: role chip and action buttons for General Manager (create, edit, publish); Assistant Manager sees read-only.
- A23: General Manager and Assistant Manager see the viewer without the export button.
- Role chips drawn as "Super Admin" in the screen headers are sample data and were left as drawn.
- A01 and the mobile registration screens: the public routes answer the same whether or not an account exists, so no screen may say "this email is already registered".
- M03 registration and every screen with a mobile field: the mock shows "+91 98XXX XXXXX" with spaces. Owner ruling 17:57 IST: Indian numbers only, 10 digits. Show "+91" as a fixed prefix beside a 10-digit field, group digits for display only, and send the 10 digits without spaces (the API refuses spaces). The alternate mobile field gets no duplicate-number message, because that number is not compared with other accounts.

## Not regenerated
- The PNG contact sheets in `overview/` were rendered before these edits and still show the old sentences. They need re-rendering from the SVGs.
- `KPF_Figma_Review_Kit_Source_v1.0.zip` is an archive of the original kit and was left untouched.
