# Location master and the import tool

Release 1, Slice B (D-0103). Read this before you prepare the list of places the farm serves.

## Where things stand

- **The master is empty.** The file shipped in the project, `data/geography/geo-master.csv`, holds the column header and no rows. The owner has supplied no PIN codes, and the PRD forbids placeholder PIN coverage (PRD 20.5), so none is made up.
- **Until at least one full chain of active places exists, nobody can register.** Registration answers `422 PIN_NOT_SERVICEABLE`. That is correct for an empty master, not a fault.
- Places are added in two ways: a Super Admin on the portal's Geography screen (one at a time), or this import tool.

## The five levels

State, District, Taluka, Village/City, PIN code. Each place has exactly one parent one level up (a State has none). Each place has its own Active/Inactive status (PRD 8.1).

A place counts as usable only while **it and every place above it are Active**. Switching a District off hides everything below it from the pickers and from registration, but the status stored on the places below is not touched, so switching the District on again brings them all back. Nothing is ever deleted.

A customer's address is accepted at registration only when its five places exist, form one chain (each is a child of the one before) and are all Active.

### One limit you need to know about

A PIN code is stored **once** in the whole master (level and code are unique). In real life one PIN code covers several villages. Here it must sit under **one** Village/City node. If you serve several villages under one PIN code, either put them under a single Village/City node that you name for the group (for example the main town), or decide with the owner how the customer picker should work. A customer picks State, District, Taluka, Village/City and then the PIN code, so a village that is not the one the PIN sits under cannot be used with that PIN. This is a design choice recorded in D-0103 and the owner should confirm it before the list is built.

## The file

A CSV file saved as **UTF-8** (in Excel: "CSV UTF-8 (Comma delimited)"). Saving in the old "CSV (Comma delimited)" turns Hindi letters into question marks, and the tool refuses a file that is not valid UTF-8. Up to 10 MiB and 50,000 lines. The first line is the header. Columns may be in any order and in any capital letters, but every column must be present exactly once and no other column is allowed. Empty lines are skipped.

| Column | Required | What goes in it |
|---|---|---|
| `level` | yes | `STATE`, `DISTRICT`, `TALUKA`, `VILLAGE_CITY` or `PIN_CODE` |
| `code` | yes | PIN code: six digits, not starting with 0. Other levels: 1 to 20 letters, digits, hyphens or underscores (stored in capitals). A code is unique within its level. |
| `parent_code` | yes, but empty for a State | The code of the place one level up |
| `name_en` | yes | English name, 1 to 150 characters |
| `name_hi` | yes | Hindi name in Devanagari, 1 to 150 characters. A Hindi name with no Devanagari letter is accepted with a warning. |
| `status` | yes | `ACTIVE` or `INACTIVE`. Used **only for new places**. |
| `sort_order` | no | Whole number 0 to 99999; lower comes first, then by code. Empty means 0. |

Names: spaces are tidied (runs of spaces, tabs and line breaks become one space, edges are trimmed), letters are stored in standard composed form, and names with hidden or direction-changing characters, control characters or private-use characters are refused. The joiners Hindi spelling needs are allowed.

Format the `code` column as **text** in the spreadsheet so a program does not turn a code such as `1E3` into a number.

### Example (every name and number here is made up)

```
level,code,parent_code,name_en,name_hi,status,sort_order
STATE,EX-ST,,Example State,उदाहरण राज्य,ACTIVE,
DISTRICT,EX-DI,EX-ST,Example District,उदाहरण जिला,ACTIVE,
TALUKA,EX-TA,EX-DI,Example Taluka,उदाहरण तहसील,ACTIVE,
VILLAGE_CITY,EX-VI,EX-TA,Example Town,उदाहरण नगर,ACTIVE,
PIN_CODE,999999,EX-VI,Example PIN,उदाहरण पिन,ACTIVE,
```

The order of the lines does not matter: parents are created before children. A parent may already be stored or may be in the same file.

## What an import does and does not do

- **Creates** places that are not stored yet, with the status from the file.
- **Corrects** the English name, the Hindi name and the sort order of places that are already stored.
- **Never moves** a place (a line that names a different parent for a stored place is refused, `MOVE_NOT_ALLOWED`), **never changes a code**, and **never switches a stored place on or off**. When the status in the file differs from the stored status it is only reported. Use the admin interface for that, because switching a place off has to check for pending orders (PRD 8.3). To correct a place loaded in the wrong position, switch it off in the admin interface and **Remove** it (possible only while nothing has used it), then import again.
- Running the same file again changes nothing.
- A line that repeats a level and code that appears elsewhere in the file refuses **every** copy (`DUPLICATE_IN_FILE`); the tool cannot know which one you meant.
- A line under a refused line is refused too (`PARENT_REJECTED`).

Reasons a line can be refused: `WRONG_COLUMN_COUNT`, `LEVEL_NOT_VALID`, `CODE_NOT_VALID`, `PIN_CODE_NOT_VALID`, `NAME_NOT_VALID`, `STATUS_NOT_VALID`, `SORT_ORDER_NOT_VALID`, `PARENT_NOT_ALLOWED`, `PARENT_REQUIRED`, `PARENT_CODE_NOT_VALID`, `DUPLICATE_IN_FILE`, `PARENT_REJECTED`, `PARENT_NOT_FOUND`, `MOVE_NOT_ALLOWED`. A file the tool cannot use at all is refused whole: `FILE_EMPTY`, `UNKNOWN_COLUMN`, `DUPLICATE_COLUMN`, `MISSING_COLUMN`, `TOO_MANY_ROWS`, `BAD_QUOTE`, `UNTERMINATED_QUOTE`.

## Running it

It is run by an operator who already has access to the database. It is not a web feature.

```
# 1. Dry run (writes nothing): see what would happen
MONGODB_URI=... npm run geo:import -w @kpf/api -- --file <list.csv> --operator "<your name>"

# 2. Apply
MONGODB_URI=... npm run geo:import -w @kpf/api -- --file <list.csv> --operator "<your name>" --yes
```

(or `node apps/api/scripts/import-geography.js ...` with the same arguments).

- A relative `--file` or `--report-dir` is read from the folder npm runs in (`apps/api`), so give a full path.
- `--operator "<name>"` is required. It is written into the audit record. The tool cannot check that the name is true: it trusts whoever can reach the database.
- `--yes` applies. Without it nothing is written.
- If any line is refused, `--yes` writes **nothing** unless you also give `--allow-partial` (then the lines that are fine are written).
- `--report-dir <folder>` is where the reports go (default `data/geography/reports`, which Git ignores).
- Run `npm run db:ensure -w @kpf/api` once first so the collection and its indexes exist.

### What it leaves behind

- `geo-import-<run id>.json`: the run log (operator, mode, file name and SHA-256, counts, refusals by reason, warnings, differences in status, result). It holds place codes, never a password or the connection string.
- `geo-import-<run id>-rejected.csv`: only when lines were refused. It has your original columns plus `reject_reason` and `source_line`, ready to fix and run again. A cell that starts with `=`, `+`, `-` or `@` is written with an apostrophe in front so a spreadsheet cannot run it as a formula.
- Both files are readable only by the user who ran the tool.
- In the database, every batch of up to 500 new places is **one transaction with one audit event** (`nodes.import`, module `geography`) that lists the level and code of every place in it. Every correction of a stored place is its own transaction and audit event. A run that stopped half way is safe to run again: the next dry run sees what is already stored.
- If someone edits a place after the dry run, that correction is skipped and reported, never overwritten (exit 4: run it again).

### Exit codes

`0` done, or a clean dry run. `1` unexpected error. `2` wrong usage or a file that cannot be used at all. `3` some lines were refused. `4` done, but some corrections were skipped because the place was edited meanwhile.

## What has changed since this tool was written

- Marketing Team PIN assignments are built (portal, PRD 8.2).
- Deactivating a Taluka or PIN code is built in the portal, with a preview: it is refused while orders there are pending, and it switches off the customers who live only there (PRD 8.3).
- Which products and customer types a PIN code can buy is decided by the published prices: a price rule names the PIN code.

Still not built: web import screens for the place list (PRD 19.1). No real place name or PIN code is shipped.

## Size test (2026-12-23)

A made-up list of 50,000 lines (the limit) was imported into an empty database on the development machine (2 CPU cores, local MongoDB): dry run 1 second, apply 3 seconds, a second dry run 1 second and nothing to change. The village picker under one Taluka and the first page of the portal list each read only the records they returned. This says nothing about the speed of your server.

## Known limitation: a place under the wrong parent cannot be corrected

A place's level, code and parent are fixed once it is created, and a code can exist only once per level. So if a place is created under the wrong parent (for example a PIN code under the wrong Village/City), it cannot be moved and the same code cannot be created again under the right parent. Switching it off hides it, but the code stays taken. This is the conservative choice (moving a place would change the area of customers and orders that already use it), not something the PRD asks for. Check the dry-run report carefully before `--yes`. If a move is ever needed, it needs an explicit owner decision and a reviewed operator procedure.
