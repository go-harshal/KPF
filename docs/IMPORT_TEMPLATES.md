# Import files: what each column means (PRD 19.1)

In the web app: Imports and exports > Import from a file. Super Admin only. Download the empty template there.

All files: CSV saved as UTF-8, or an Excel workbook (.xlsx, at most 5 MB; only the first sheet is read), headings on the first
line, at most 500 data rows, at most 10 MB. You say which column is which, then
"Upload and check the file" writes nothing and lists every row that would be refused. Only the rows that passed are posted, after you
tick the box and enter your authenticator code. There is no batch undo.
**Download the refused rows** gives a file of just those rows, with the line number and the reason added at the end. Correct
it and import it again; leave the two added columns unchosen.

## Products (creates drafts; publish each one from the Products page)

| Column | Needed | What to write |
|---|---|---|
| sku | yes | Product code: 2 to 64 of A-Z, 0-9, hyphen, underscore. Must not exist yet |
| name_en, name_hi | yes | Name in English and in Hindi |
| category_code | yes | Code of a category that exists (Categories page) |
| unit_code | yes | Code of an active unit (Units page) |
| visibility | no | VISIBLE (used when empty) or HIDDEN |
| customer_types | no | TRADER, RESTAURANT, SHOP_OWNER, CUSTOMER, separated by `;` |
| pin_codes | no | 6-digit PIN codes already in the area list, separated by `;` |
| tax_code | no | HSN code from your accountant |
| gst_percent | no | 0 to 100, from your accountant |
| description_en, description_hi | no | Both or neither; at most 1,000 characters each |

A product cannot be published until it has a tax code, a GST rate, at least one customer type and at least one PIN code, and its
category is published. Variants and pictures are added on the product page.

## Prices (published as soon as they are posted; customers are charged them)

| Column | Needed | What to write |
|---|---|---|
| sku | yes | An existing product |
| variant_code | no | Needed when the price is for one variant |
| customer_type | yes | TRADER, RESTAURANT, SHOP_OWNER or CUSTOMER |
| pin_code | yes | A PIN code the product serves |
| pricing_class | no | Code of an active pricing class |
| price | yes | Rupees including GST, such as 182 or 182.50; no commas |
| min_quantity, max_quantity | no | For quantity slabs: one row per slab; only the last may have no maximum |
| effective_from | no | YYYY-MM-DD; empty means now |

The product must already have a GST rate. An existing published price for the same time must be ended first.

## Opening stock (once per product or variant)

| Column | Needed | What to write |
|---|---|---|
| sku | yes | An existing product |
| variant_code | if the product has variants | The variant code |
| quantity | yes | Above zero, with no more decimals than the unit allows |

The farm location must be marked validated first (Inventory page).

## Customer opening balances (once per delivery address)

| Column | Needed | What to write |
|---|---|---|
| email | yes | E-mail of a registered customer |
| pin_code | yes | PIN code of one of their delivery addresses |
| address_label | when two share a PIN code | The address name the customer gave |
| amount | yes | Rupees, such as 1500 or 1500.50; no commas or minus sign |
| balance_type | yes | DUE (the customer owes) or ADVANCE (you hold their money) |
| as_of_date | yes | YYYY-MM-DD, not in the future |
| note | no | 5 to 500 characters |

An entered balance cannot be edited or removed; put a mistake right with a correction on the Ledgers page.

## Supplier opening balances (once per supplier)

| Column | Needed | What to write |
|---|---|---|
| supplier | yes | Supplier name, 2 to 80 characters. A new name adds a supplier statement; a name already on the Ledgers page is reused |
| amount | yes | Rupees, such as 1500 or 1500.50; no commas or minus sign |
| balance_type | yes | OWED (you owe the supplier) or ADVANCE (the supplier holds your money) |
| as_of_date | yes | YYYY-MM-DD, not in the future |
| note | no | 3 to 500 characters |

An entered balance cannot be edited or removed; put a mistake right with a correction on the Ledgers page. A name is matched
without regard to capital letters, so check spellings: "Feed Mill" and "Feed Mills" become two suppliers.

## Customers (creates drafts, not accounts)

Each row becomes a draft on **Assisted sign-up**. Make the link for each draft and send it to the customer; they check the
details, confirm their e-mail, set a password and accept the terms themselves. Then you approve them as usual.

A draft nobody finishes is removed after the draft period (`DRAFT_PURGE_DAYS`, 30), counted from the day it was made, so import
only as many as you can follow up. The file and the rows read from it are deleted once posted, or after the same period.

| Column | Needed | What to write |
|---|---|---|
| full_name | yes | The person's name, 2 to 120 characters |
| mobile | yes | 10-digit Indian mobile number; must not be in use |
| email | yes | Their own e-mail address; must not be in use. The sign-up link check is sent there |
| business_name | yes | 2 to 150 characters |
| customer_types | yes | TRADER, RESTAURANT, SHOP_OWNER, CUSTOMER, separated by `;` |
| address_line1 | yes | 3 to 200 characters. Write the customer's own village here |
| address_line2, landmark | no | |
| pin_code | yes | A PIN code in your area list. It decides the village or city, taluka, district and state |
| alternate_mobile | no | 10-digit mobile number |
| gstin | no | |

Only add people who have agreed that you may hold their details; ask your lawyer if unsure.

## Undoing an import

Products, prices and customer imports can be undone from the list of recent imports on the Data centre page. You give a reason and
confirm with your authenticator code.

- **Products:** draft products are removed only while unchanged and unused. A changed, published, priced, stocked or couponed product is kept.
- **Prices:** a price already in force ends now; one not yet started is cancelled. Orders already placed keep their price.
- **Customers:** drafts are removed and their links stop working. A customer who has finished, is finishing right now, or whose draft was
  changed is kept.

Rows that are kept are listed with the reason. You can run the undo again later. Stock and opening balances are never removed: correct a
quantity with a stock adjustment, and a balance with a correction on the Ledgers or Books page.

## Not built

Import of staff users (add them on the Staff page; each gets their own activation link).
