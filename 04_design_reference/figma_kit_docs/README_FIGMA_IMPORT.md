# Kunal Poultry Farms – Figma Review Assets v1.0

## Deliverable format

This is a Figma-importable design asset pack, not a native `.fig` file. It contains 50 individual screen artboards exported as SVG vectors (25 customer mobile and 25 management web), two overview boards, PNG previews, design tokens, and a screen manifest. Figma converts imported SVGs into editable vector layers. Official Figma import instructions: https://help.figma.com/hc/en-us/articles/360040027794-Guide-to-imports-in-Figma-Design and https://help.figma.com/hc/en-us/articles/360040028034-Add-images-and-videos-to-designs.

The connected Figma integration's create/upload actions were not exposed to this execution, so I have not claimed that a live Figma cloud file or native `.fig` project was created. Import these SVG assets into a Figma Design file to create the native review file in the connected workspace.

## Recommended Figma file structure

Create a Figma Design file named `Kunal Poultry Farms – Product UI Review v1.0` with pages:

1. `00 – Cover & Design System`
2. `01 – Customer Mobile`
3. `02 – Management Web`
4. `03 – Components & States`

Import each screen SVG separately (one SVG per frame). Name the frames using the IDs `M01`–`M25` and `A01`–`A25`. Place the overview SVG/PNG on the relevant page as an index; do not use an overview board instead of the individual artboards.

## Frame sizes

- Customer mobile: 390 × 844 px baseline. Review narrow 360 px and large 430 px widths before sign-off.
- Management web: 1440 × 1000 px baseline. Review 1366 × 768 and 1920 × 1080 desktop widths before sign-off.

## Design direction

- Practical poultry-commerce and operations UI; restrained, clean, legible and businesslike.
- Forest-green and warm-neutral palette is provisional, not an approved corporate identity.
- Noto Sans / Noto Sans Devanagari are proposed open-font families; verify font package and current OFL terms before bundling.
- No gradient-heavy, glassmorphism, neon, pseudo-3D, inflated rounded cards, or decorative AI-style motifs.
- UI uses `Available / Unavailable`, never exposes exact stock quantity to customers.
- Sample records and KPIs are placeholder review data, not live company information.
- No real customer data, passwords, keys, credentials, payment IDs, or real price values are included.
- Visual visibility is not authorisation. API RBAC, row/field scoping and masking are mandatory server-side.

## Final PRD business decisions represented

- Four fixed customer types; one account may hold multiple approved types and selects one per order.
- Email verification and GM approval are required; mobile OTP and OTP login are not used in Release 1.
- Management order approval precedes payment.
- Customer pickup only.
- One central operational stock location / one operating farm for Release 1.
- No stock reservation, no customer-return workflow, no inventory return postings, no batch/lot/expiry tracking.
- Product + customer type + PIN + pricing class + quantity slab controls the price.
- All customer prices include GST; no delivery/packing fees; no credit terms.
- Customer sees availability label, not numeric stock quantity.

## Review before development

Business/Product Owner should review: wording, bilingual text, field visibility, role-based controls, customer pickup states, price-change acceptance, stock availability, cash confirmation, grievance experience, invoices, and dashboard KPI selection. A human Hindi-language reviewer must validate Hindi strings before production. Add missing loading/empty/error/offline/permission-denied/expired states during design sign-off.

## Contents

- `mobile_screens/` – 25 individual SVG screens.
- `admin_web_screens/` – 25 individual SVG screens.
- `KPF_Mobile_All_Screens_Overview.svg` and `.png` – overview/index.
- `KPF_Admin_All_Screens_Overview.svg` and `.png` – overview/index.
- `design-tokens.json` – provisional design tokens.
- `screen-manifest.csv` – screen names and frame dimensions.
