// Imports the location master (State, District, Taluka, Village/City, PIN code) from a CSV file. Run by an operator who already has
// access to the database. The field dictionary and an example are in docs/GEOGRAPHY_IMPORT.md.
//
//   MONGODB_URI=... node apps/api/scripts/import-geography.js --file <list.csv> --operator "<your name>"                       (dry run)
//   MONGODB_URI=... node apps/api/scripts/import-geography.js --file <list.csv> --operator "<your name>" --yes                 (writes)
//   ... --yes --allow-partial   writes the lines that are fine even though some other lines were refused
//   ... --report-dir <folder>   where the reject file and the run log go (default data/geography/reports, which Git ignores)
//
// WITHOUT --yes NOTHING IS WRITTEN: it only reports what it would do. The file shipped in the project, data/geography/geo-master.csv,
// holds the header and NO rows: the owner has not supplied the PIN codes the farm serves, so none is made up. Until a row is added
// and imported, registration answers 422 PIN_NOT_SERVICEABLE.
//
// The import creates places and corrects names and sort order of places that already exist. It never moves a place, never changes a
// code and never switches a place on or off (status in the file is used only for NEW places; for stored places a difference is
// reported). Running the same file again changes nothing. Every written batch is audited (module geography, action nodes.import).
//
// Exit codes: 0 done (or a clean dry run), 1 unexpected error, 2 usage error or the file cannot be used at all,
// 3 some lines were refused (a reject file is written; with --yes nothing was written unless --allow-partial),
// 4 done, but some changes were skipped because the place was edited by someone else during the run (run it again).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { geographyRules as rules } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { createGeographyService, NO_ORDERS_MODULE_YET_GUARD } from '../src/services/geography-service.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const flag = (name) => process.argv.includes(`--${name}`);
const usage = () => {
  console.error(
    'usage: import-geography.js [--file <list.csv>] --operator "<your name>" [--yes] [--allow-partial] [--report-dir <folder>]',
  );
  process.exit(2);
};

// A flag that is present but has no value (or whose value is the next flag) is a mistake, never a request for the default.
const given = (name) => {
  const value = arg(name);
  if (flag(name) && (value === undefined || value.startsWith('--'))) usage();
  return value;
};
const operator = given('operator')?.trim();
if (!operator) usage();
const file = path.resolve(given('file') ?? path.join(repoRoot, 'data/geography/geo-master.csv'));
const reportDir = path.resolve(given('report-dir') ?? path.join(repoRoot, 'data/geography/reports'));
const apply = flag('yes');
const allowPartial = flag('allow-partial');

// ---- read the file: size first, then strict UTF-8 (a spreadsheet saved in an old code page would turn Hindi into question marks)
let bytes;
try {
  const size = fs.statSync(file).size;
  if (size > rules.IMPORT_MAX_BYTES) {
    console.error(`The file is ${size} bytes; the limit is ${rules.IMPORT_MAX_BYTES}. Split it into smaller files.`);
    process.exit(2);
  }
  bytes = fs.readFileSync(file);
} catch {
  console.error(`Cannot read the file ${path.basename(file)}.`);
  process.exit(2);
}
let text;
try {
  text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
} catch {
  console.error('The file is not valid UTF-8. In the spreadsheet program choose "CSV UTF-8" when saving, so Hindi letters survive.');
  process.exit(2);
}
const fileSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const runId = crypto.randomUUID();

const config = loadEnv();
const { client, db, close } = await connect({ uri: config.mongodbUri, dbName: config.mongodbDb, appName: 'kpf-geography-import' });
try {
  const service = createGeographyService({ client, db, areaGuard: NO_ORDERS_MODULE_YET_GUARD });
  const preview = await service.previewImport(text);
  if (preview.fileError) {
    const where = preview.fileError.line === undefined ? '' : ` (line ${preview.fileError.line})`;
    console.error(`The file cannot be used: ${preview.fileError.code}${where}. See docs/GEOGRAPHY_IMPORT.md.`);
    process.exitCode = 2;
  } else {
    const { plan, rejected, counts, header } = preview;
    fs.mkdirSync(reportDir, { recursive: true });
    let rejectFile = null;
    if (rejected.length > 0) {
      rejectFile = path.join(reportDir, `geo-import-${runId}-rejected.csv`);
      fs.writeFileSync(rejectFile, rules.rejectsToCsv(header, rejected), { mode: 0o600 });
    }
    const tally = {};
    for (const r of rejected) tally[r.reason] = (tally[r.reason] ?? 0) + 1;
    const log = {
      runId,
      at: new Date().toISOString(),
      operator,
      mode: apply ? 'APPLY' : 'DRY_RUN',
      allowPartial,
      fileName: path.basename(file),
      fileSha256,
      counts,
      rejectedByReason: tally,
      warnings: plan.warnings,
      statusNotApplied: plan.statusNotApplied,
    };
    console.log(`File ${path.basename(file)} (sha256 ${fileSha256.slice(0, 16)}...): ${counts.rows} data lines.`);
    console.log(
      `Would create ${counts.creates}, update ${counts.updates}, leave ${counts.unchanged} as they are; ${counts.rejected} refused; ${counts.warnings} warnings.`,
    );
    if (counts.rows === 0) console.log('The list is empty: there is nothing to import.');
    for (const r of rejected.slice(0, 20)) console.log(`  line ${r.line}: ${r.reason}${r.code ? ` (${r.level} ${r.code})` : ''}`);
    if (rejected.length > 20) console.log(`  ... and ${rejected.length - 20} more: see the reject file.`);
    if (plan.statusNotApplied.length > 0)
      console.log(
        `${plan.statusNotApplied.length} stored places have a different status in the file. An import never changes status; use the admin screen.`,
      );
    if (rejectFile) console.log(`Reject file: ${rejectFile}`);

    if (!apply) {
      console.log('Dry run: nothing was written. Add --yes to apply.');
      if (rejected.length > 0) process.exitCode = 3;
    } else if (rejected.length > 0 && !allowPartial) {
      console.log('Nothing was written: fix the refused lines, or add --allow-partial to write the lines that are fine.');
      process.exitCode = 3;
    } else {
      const done = await service.applyImport({ plan, runId, fileSha256, operator });
      log.result = { created: done.created, updated: done.updated, batches: done.batches, skipped: done.skipped };
      console.log(`Done: created ${done.created}, updated ${done.updated}.`);
      if (done.skipped.length > 0) {
        console.log(`${done.skipped.length} changes were skipped because the place was edited meanwhile. Run the import again.`);
        process.exitCode = 4;
      } else if (rejected.length > 0) process.exitCode = 3;
    }
    fs.writeFileSync(path.join(reportDir, `geo-import-${runId}.json`), `${JSON.stringify(log, null, 2)}\n`, { mode: 0o600 });
    console.log(`Run log: ${path.join(reportDir, `geo-import-${runId}.json`)} (run id ${runId})`);
  }
} catch (err) {
  console.error(`Not done: ${err?.code ?? ''} ${err?.message ?? err}`.trim());
  process.exitCode = 1;
} finally {
  await close();
}
