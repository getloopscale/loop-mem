/**
 * Applies the pre-registered criteria of the world remark check experiment to the reports of one
 * run and writes the verdict.
 *
 * Usage: verdict-run.ts <case-set|extraction-recall> <base.json> <arm.json> <cost-ledger.json> <verdict.json>.
 * Prints the verdict and exits 0 only when it is `pass`.
 */
import { readFileSync, writeFileSync } from 'node:fs';

import { verdictOnCaseSet, verdictOnExtractionRecall, type CaseSetReport, type CostLedger, type ExtractionRecallReport } from './verdict.js';

const [part, basePath, armPath, ledgerPath, outputPath] = process.argv.slice(2);
if (part === undefined || basePath === undefined || armPath === undefined || ledgerPath === undefined || outputPath === undefined) {
  throw new Error('usage: verdict-run.ts <case-set|extraction-recall> <base.json> <arm.json> <cost-ledger.json> <verdict.json>');
}
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const ledger = read(ledgerPath) as CostLedger;
let verdict;
if (part === 'case-set') verdict = verdictOnCaseSet(read(basePath) as CaseSetReport, read(armPath) as CaseSetReport, ledger);
else if (part === 'extraction-recall') verdict = verdictOnExtractionRecall(read(basePath) as ExtractionRecallReport, read(armPath) as ExtractionRecallReport, ledger);
else throw new Error(`unknown part "${part}"; expected case-set or extraction-recall`);
writeFileSync(outputPath, `${JSON.stringify(verdict, null, 2)}\n`);
console.log(JSON.stringify(verdict, null, 2));
if (verdict.outcome !== 'pass') process.exitCode = 1;
