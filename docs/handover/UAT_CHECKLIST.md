# User acceptance test checklist

Run on the server that will go live, before real customers, with made-up data that you delete or keep clearly marked. Write the
result, the date and your initials. A line that fails is a defect: note what you did, what you saw and the request id if shown.

| No. | Check | Expected | Result |
|---|---|---|---|
| 1 | Open the web address | secure connection, sign-in page | |
| 2 | Create the Super Admin with the one-time token; try the token again | account works; second use refused | |
| 3 | Sign in with a wrong password several times | refused, then slowed or locked | |
| 4 | Publish terms and privacy notice | the public pages show them | |
| 5 | Load the served places; register with a PIN outside the list | registration refused | |
| 6 | Register in the app; open the e-mail link | address confirmed; ordering still locked | |
| 7 | Approve the customer | the app unlocks the catalogue | |
| 8 | Add a product, publish; change it without publishing | app shows the old text until published | |
| 9 | Publish a price for one customer type | only that type sees it | |
| 10 | Post opening stock; set a low-stock number | stock shows; low items listed | |
| 11 | Create a coupon, use it in the cart | discount and total are right, GST shown as included | |
| 12 | Place an order | it appears in the portal as waiting | |
| 13 | Change the price, then approve the order | customer is asked to accept the new price | |
| 14 | Cancel an unpaid order in the app | cancelled; stock unchanged | |
| 15 | Switch on counter cash; record it on an approved order; confirm in the app; mark ready; collect | stock drops once, at the confirmation; order ends collected | |
| 15a | Record cash, then answer "No" in the app | entry shows Disputed; order waits for payment; stock unchanged | |
| 15b | With Razorpay test keys: pay an approved order online, then refund part of it and issue the credit note | stock drops once; invoice and credit note download | |
| 16 | Raise a ticket with a photo; answer; resolve; reopen if the policy allows | both sides see the conversation | |
| 17 | File a formal complaint | reference number and dates shown | |
| 18 | Sign in as General Manager, Assistant Manager and Marketing | each sees only their pages; Marketing only own customers | |
| 19 | Export to Excel; open the audit log | file opens; actions are listed | |
| 20 | Switch the app and web to Hindi and dark mode | readable; nothing cut off | |
| 21 | Turn off the phone's network and try to order | clear message, no order created | |
| 22 | Use the app with TalkBack and larger text | every control is announced and reachable | |
| 23 | Take a backup and restore it into a new database | data and pictures are back | |
| 24 | Run the load test (`docs/PERFORMANCE_TEST.md`) | within its stated limits | |
| 25 | Record and confirm counter cash, then open the statement in the app, the portal and the Excel file | the money and the sale show once, on that address only; all three agree | |
| 26 | Under Settings, choose a logo and the two brand colours; then "Use the built-in colours" | website and app show them; a colour too light to read is refused; built-in colours return | |
| 27 | Give collection hours and a same-day cut-off time; add a closed day | the app shows all three at checkout and on the order | |
| 28 | On a draft product, "Preview as a customer"; do the same for an advertisement | shows what a customer would see; nothing is published | |
| 29 | Import a small customer file; finish one of the drafts through its link | drafts appear under Assisted sign-up; no account works until the customer finishes and is approved | |
| 30 | Ask for a stock adjustment with a photograph; switch "require a photograph" on and try without one | the approver sees the photograph; without one it is refused | |
| 31 | Open the Grievances and Privacy requests pages after a customer raises each | both appear with their dates | |
| 32 | Make the offer from a customer's page and check it in that customer's cart | the discount applies for that customer only | |
| 33 | Approve an order, set its collection date in the portal, then open the order in the app | the app shows the date and a notice arrives | |
| 34 | Import two products, change one, then undo the import from the Imports page | the untouched one is removed; the changed one is kept, with the reason | |
| 35 | Switch on advance orders in Settings, place an app order for a later day, then open it in the portal | the app offers only open days within the window; the portal shows the day asked for | |
| 36 | Save a support stage the customer sees, set it on a request, then open the request in the app | the app shows the stage; resolving removes it | |

Sign-off: name, role, date. Outstanding failures and who accepted them:
