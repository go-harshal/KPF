# Manual for Super Admin, General Manager and Assistant Manager

Words in **bold** are the names on the screen. The web app has an English and a Hindi view.

## Roles in short

| Work | Super Admin | General Manager | Assistant Manager |
|---|---|---|---|
| Approve customers | yes, and override a rejection | yes | view |
| Orders | approve, reject, move along | approve, reject, move along | view |
| Products and categories | all | create and change | view |
| Prices | all | all | view |
| Offers, advertisements | all | create and change | view |
| Stock | all | all, but never approve their own request | view |
| Staff users | all | users below General Manager | view |
| Areas and PIN codes | change | view | view |
| Website and app content | change | change | view |
| Settings, exports, audit log, data-rights requests | yes | no | no |

The exact rules are in `docs/AUTHZ_POLICY_REVIEW.md`. The Super Admin can take single actions away from one person.

## Signing in

- Passwords for staff have at least 14 characters.
- Super Admin and General Manager also type a code from an authenticator app. Keep the recovery codes somewhere safe. The Super Admin
  can switch the code on for other staff, and resets it when a phone is lost (**Reset two-step verification**).
- Sensitive actions ask for the code again (**Confirm it is you**) if the last one was more than 15 minutes ago.
- **Signed-in devices** lists where your account is open; sign out any you do not know.
- Forgot the password: use the link on the sign-in page.

## First set-up (Super Admin, once)

Follow `deploy/RUNBOOK.md`: create the Super Admin, load the served places, publish the terms and privacy notice, then enter the
business data in the order given there (settings, farm location, units, categories, products, prices, opening stock, staff).

**Switch the notices on.** No in-app notice is sent until its wording is published. Under **Notifications**, press **Publish the
suggested wording and switch notices on**, then read the wording and change what you like. Read the Hindi before relying on it. The
button is there only while something is still unset, and never changes text you saved or a channel you chose.

## Every day

1. Open **Dashboard**. The waiting work is listed first. Tick **Compare with the period before** to see each figure of the
   period beside its earlier value; a period still running is compared only as far as it has got.
2. **Customer approvals**: open a registration, check the details, **Approve customer** and tick the customer types allowed, or
   **Reject customer** with a reason.
3. **Orders**: open a new order, check it, **Approve order** or **Reject order**. If prices changed since it was placed, the customer is
   asked to accept the new price.
4. **Support tickets**: answer, **Resolve ticket**, pass up a level or assign.
5. **Grievances**: acknowledge and resolve before the dates shown.
6. **Notifications** and the bell at the top show what happened.

**Payments:** there is no online payment yet. An approved order waits at "Payment pending" until counter cash is recorded and
confirmed (below). Do not hand over goods against an order that is not "Processing" or later.

## Business statements (Super Admin only)

**Business statements** holds the cash, bank, expense and supplier statements. **Add a statement** for each bank account, each kind
of expense and each supplier; the cash statement is already there. Open one, **Add an entry** (the first can be the opening
balance), or **Download as Excel**. Counter cash appears on the cash statement by itself. When you take cash to the bank, add a
"Money out" entry on Cash and a "Money in" entry on the bank statement. Entries cannot be changed; put a mistake right with
another entry. This is not your accountant's books.

## Cash at the counter (Super Admin only)

Switch it on once: **Settings → Cash at the counter → Allow counter cash → Save** (asks for your authenticator code).

1. Take the money. The amount is always the whole order total; part payment and advance payment are not possible.
2. Open the order, type your receipt or cash book number, **Record cash received**.
3. Ask the customer to open the order in the app and answer **Yes, I paid this**. Only then is the stock taken and the order moves on.
4. After you bank the money, open **Cash**, **Enter bank number** against the entry.

- Typed on the wrong order? **Withdraw entry** (with a reason) while the customer has not answered.
- If the customer answers "No", the entry shows **Disputed** and the order waits for payment again. Settle it with the customer.
- A confirmed entry cannot be undone in the application.
- While an entry waits, the order cannot be cancelled or changed.
- A customer who cannot use the app cannot confirm, so their cash cannot be recorded this way.
- The GST invoice is issued when the order is paid, if the company details are filled in and invoices are switched on (**Settings**).
  Until then, issue it outside the application. Have your accountant check the first one.
- The customer gets an in-app notice only if you switched on and published the wording for "Cash request" and "Payment confirmed"
  under **Notifications**.

## Refunds and credit notes (Super Admin only)

Online payments are under **Payments**. To send money back, choose the payment, type the amount and the reason, and confirm with
your authenticator code. **Refunds** lists what was sent back.

For a completed refund of an order that has an invoice, **Refunds** offers **Issue credit note**. Ask your accountant which refunds
need one: an issued credit note cannot be removed. The amount is spread over the lines of the invoice in proportion. You and the
customer can download it in English or Hindi. Cash taken at the counter is not refunded by the application.

## Customer statements

**Ledgers** shows one statement for each customer delivery address: what is due, or held in advance.

- Money received is entered when it is confirmed; the sale is entered when the stock leaves. Both are automatic.
- Super Admin only: enter the **opening balance** once per statement, and make a **correction** (with a reason) when something is wrong.
  Both ask for your authenticator code. Nothing can be edited or removed.
- Old supplier balances can also be brought in from a file: **Imports and exports → Supplier opening balances**.
- Super Admin only: **Download Excel** gives one statement with a running balance.
- **All addresses of this customer** shows one customer's addresses in a single list with one balance. The Super Admin first
  switches it on under **Settings → Statements together**; customers then get the same view in the app. It changes no entries.
- Have your accountant check the statements before you rely on them. They are not tax invoices or statutory books.

## Customers

- A list of existing customers can be brought in from a file: **Imports and exports → Customers (as drafts)**. Nobody gets an
  account from the file: send each draft's link from **Assisted sign-up**, within 30 days (columns in `docs/IMPORT_TEMPLATES.md`).

- **Customers** lists them. Open one to change details, allowed types or pricing class (Super Admin), or to **Suspend account**,
  **Deactivate account** or **Reactivate account**. A reason is asked for and recorded.
- A Super Admin can fill in a registration for a customer; another person (General Manager) must approve it.
- Deleting is for an account with no orders, tickets, complaints or payments. An account that has them can be closed instead, with
  the records kept, once nothing is open. See "When someone asks to delete their account" in the runbook.

## Areas and PIN codes

A place never moves and its code never changes. If you entered one in the wrong position (a village under the wrong taluka, say),
open it for **Edit**, set it to Inactive, then use **Remove** and give a reason. Remove the lowest level first (PIN code before
village). This works only while nothing has used the place: no customer, order, price or product. Check an imported list before
you start taking sign-ups.

## Catalogue

- **Products**: create with SKU, category, unit, names, GST rate, tax code (HSN), PIN codes and customer types, then add pictures and
  variants and **Publish product**. Many products can be loaded from a file (**Imports and exports**); they arrive as drafts.
- To keep showing a product while taking no new orders for it, untick **Customers can order it** on the product (then
  **Publish**). Orders already placed are not affected.
- **A change to a published product or category is saved as waiting. Customers see it only after Publish.** It can also be set to
  publish at a date and time, or be discarded. The Super Admin can restore an earlier version.
- **Prices**: a rule is for one product, customer type and PIN code, optionally a pricing class and quantity bands. Prices include
  GST. Set the start time, save, then **Publish**. A published price cannot be edited; end it and make a new one.
- **Offers and coupons**: create a draft, choose who gets it and, if you like, which product categories or products it covers, **Publish**. Assign to named customers under **Customers**.
  A **bundle** takes a percentage off two or more products bought together. A **free item** gives up to the stated number of
  units of one product free when the other chosen products are in the cart; the customer adds the free product to the cart.
- **Advertisements**: add picture, audience, dates and publish; pause or archive when done.

## Stock

- **Opening stock**: first enter and confirm the farm location, then post the quantity per product (or load it from a file).
- **Record a stock receipt** when goods come in.
- **Stock adjustments**: ask with a reason, and up to 5 photographs; another person approves. The Super Admin can make a photograph compulsory in Settings (Photographs for stock adjustments). **Stock counts**: record what you find, submit, reconcile.
- The low-stock number is in **Settings**.

**Wastage and stock issue:** on **Stock → Adjustments**, choose the kind, write the amount with a minus sign and the reason. A second
person approves it.

## Staff

**Staff users** → **Invite a staff member**: name, e-mail, mobile, role. The person gets a link to set the password. Until e-mail is
working, no invitation can arrive. **Deactivate** a person who leaves; their history stays.

## Settings (Super Admin unless stated)

| Panel | What it changes |
|---|---|
| Low-stock alert | the number at which a product counts as low |
| WhatsApp button | the number customers can message |
| Collection hours, Closed days | shown to customers. An optional same-day cut-off time tells them that later orders are not ready the same day; orders are still accepted |
| Support request stages | your own labels for open requests, such as "In progress". Each is shown to the customer or to staff only; it does not change time limits |
| Advance orders | off until you switch it on. Customers may then ask for a collection date up to the number of days you enter (not a closed day, nor today after the cut-off). It is a request: you still set the collection date on the order |
| Support request categories | the choices customers see |
| Support response and resolution targets | when a ticket counts as late |
| Support policy | automatic escalation, reopening time limits, working hours. Nothing happens until saved |
| What Assistant Managers cannot see | hides chosen details from that role |
| Dashboard figures by role | which figures each role may see |
| Logo | the picture beside the business name on the website and in the app (PNG, JPEG or WebP, up to 1 MB). The app icon on the phone is separate and needs a new app build |
| Brand colours | the main and second colour of the website and the app. A colour that would make text hard to read is refused. The app icon and opening screen need a new app build |

## Reports, records, files

- **Reports**: sales and support reports.
- **Imports and exports** (Super Admin): Excel downloads and file imports. Columns are in `docs/IMPORT_TEMPLATES.md`. An import is
  checked first; nothing is stored until you post it. A product, price or customer import can be undone from the list of recent
  imports, for whatever nobody has used since; stock and balances are corrected with new entries instead.
- **Audit log** (Super Admin): who did what and when. It cannot be changed.
- **Data-rights requests** (Super Admin): personal-data requests; record what was done.
