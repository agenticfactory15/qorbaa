import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { GedcomRefused } from '@qurba/gedcom';
import { createPool } from '../db/db';
import { importBatches, pruneBatch, type KeepReason } from './prune';
import { mergeDuplicates } from './duplicates';
import { foundingCheck, foundingImport, foundingInvite, foundingList, foundingRollback, type FoundingReport } from './founding';

// Operator only, on the server, with the owner's approval (D-090, docs/operations/FOUNDING-IMPORT.md). Never from the app.
//   node dist/imports/founding-cli.js check  <file.ged>                      analyse only, no database
//   node dist/imports/founding-cli.js trial  <file.ged> [--encoding-ok]      write, reconcile, roll back
//   node dist/imports/founding-cli.js commit <file.ged> [--encoding-ok] [--tribe=<name>]   write, reconcile, commit only if 100 % match
//   node dist/imports/founding-cli.js list
//   node dist/imports/founding-cli.js invite   <batch-id> <xref>             first personal invitation (prints the link)
//   node dist/imports/founding-cli.js rollback <batch-id> [--confirm]        undo the batch while nobody has joined it
//   node dist/imports/founding-cli.js duplicates [--apply=<N>]                D-133: merge copies of one person (plan, then N)
//   node dist/imports/founding-cli.js batches                                every committed import (founding and from the app)
//   node dist/imports/founding-cli.js prune <batch-id> [--keep-invited] [--out=kept.csv]          plan: what stays, nothing kept
//   node dist/imports/founding-cli.js prune <batch-id> --apply=<N> [--keep-invited] [--out=kept.csv]  D-132: remove the N the plan named
// Add --json for machine-readable output. Exit codes: 0 done, 1 refused or failed, 2 usage.

const WHY: Record<string, string> = {
  blocking_issues: 'the file has blocking problems (see issues); fix it and check again',
  encoding_unconfirmed: 'ANSI file: read the Arabic sample; if it reads correctly, run again with --encoding-ok',
  already_imported: 'this exact file is already imported (see the batch); roll that batch back first to import it again',
  reconciliation_failed: 'the database does not match the file (see MISMATCH lines); nothing was kept',
  not_found: 'no batch with this id (see list, or batches for prune)',
  not_committed: 'the batch is not committed (already rolled back?)',
  person_not_found: 'no person with this xref in the batch (use the xref from the file, e.g. @I12@)',
  already_member: 'this person has already joined',
  deceased: 'this person is recorded as deceased',
  no_father: 'the file has no father for this person, and the invitation is opened with the father\'s name; invite someone whose father is in the file',
  claimed_by_member: 'someone has joined this tree; it can no longer be rolled back as a whole (fix it inside the app)',
  dependent_edits: 'members have edited this tree since the import',
  count_changed: 'the tree changed since the plan (the number to remove is different); nothing was removed: run the plan again and read it',
};
const REASON: Record<KeepReason, string> = {
  registered: 'مسجّل', edited: 'عُدّل في التطبيق', proposal: 'عليه اقتراح أو تصحيح', merged: 'رُبط بشخص آخر',
  referenced: 'له بيانات في التطبيق', invited: 'دعوة مفتوحة', ancestor: 'جدّ لمن بقي', added_in_app: 'أُضيف في التطبيق',
};
const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const pos = args.filter(a => !a.startsWith('--'));
const json = flag('--json');

function print(r: FoundingReport) {
  if (json) { console.log(JSON.stringify(r, null, 2)); return; }
  const L = (s = '') => console.log(s);
  L(`file:      ${r.file.name}  sha256 ${r.file.sha256}`);
  L(`format:    GEDCOM ${r.file.version ?? '?'}  ${r.file.encoding}${r.file.needsConfirmation ? '  (ANSI: check the Arabic sample below, then pass --encoding-ok)' : ''}`);
  if (r.file.needsConfirmation) for (const s of r.file.sample) L(`  sample:  ${s}`);
  L(`counts:    ${JSON.stringify(r.counts)}`);
  L(`not read:  ${JSON.stringify(r.notImported)}`);
  L(`possible duplicates in the file: ${r.inFileDuplicates} (each is imported as its own person; nothing is merged)`);
  for (const i of r.issues) L(`issue:     ${i.code} ×${i.count}  ${i.text}  e.g. ${i.examples.join(', ')}`);
  if (r.blocking) L('BLOCKING:  fix the file (see issues) and check again.');
  const c = r.reconciliation;
  if (c) {
    L('reconciliation (file → database):');
    for (const k of Object.keys(c.written) as (keyof typeof c.written)[]) L(`  ${k.padEnd(12)} expected ${c.expected[k]}  written ${c.written[k]}`);
    L(`  skipped people (no name or sex): ${c.expected.skipped}; their links not written: ${c.expected.linksToSkipped}`);
    L(`  separate trees in the file: ${c.trees}`);
    for (const m of c.mismatches) L(`  MISMATCH ${m}`);
    L(`  result: ${c.ok ? 'MATCH 100 %' : 'MISMATCH'}`);
  }
  L(`state:     ${r.state}${r.refused ? ` (${r.refused}: ${WHY[r.refused] ?? ''})` : ''}${r.batchId ? `  batch ${r.batchId}` : ''}  in ${r.ms} ms ${JSON.stringify(r.phases)}`);
}

void (async () => {
  const [cmd, a1, a2] = pos;
  const usage = () => { console.error('usage: founding-cli.js check|trial|commit <file.ged> [--encoding-ok] | list | invite <batch> <xref> | rollback <batch> [--confirm] | duplicates [--apply=<N>] | batches | prune <batch> [--apply=<N>] [--keep-invited] [--out=file.csv]  [--json]'); process.exit(2); };
  if (!cmd) usage();
  try {
    if (cmd === 'check' || cmd === 'trial' || cmd === 'commit') {
      if (!a1) usage();
      const bytes = new Uint8Array(readFileSync(a1!));
      if (cmd === 'check') { const r = foundingCheck(bytes, basename(a1!)); print(r); process.exit(r.blocking ? 1 : 0); }
      const pool = createPool();
      try {
        const tribe = args.find(a => a.startsWith('--tribe='))?.slice('--tribe='.length) ?? null;
        const r = await foundingImport(pool, bytes, { fileName: basename(a1!), mode: cmd, encodingConfirmed: flag('--encoding-ok'), tribe });
        print(r);
        process.exitCode = r.state === 'refused' ? 1 : 0;
      } finally { await pool.end(); }
      return;
    }
    const pool = createPool();
    try {
      if (cmd === 'list') { const l = await foundingList(pool); console.log(json ? JSON.stringify(l, null, 2) : l.map(b => `${b.id}  ${b.state}  ${b.file}  ${b.persons} people  ${b.relations} links  ${b.trees} trees  ${b.members} joined  ${b.at}`).join('\n') || '(none)'); return; }
      if (cmd === 'invite') {
        if (!a1 || !a2) usage();
        const r = await foundingInvite(pool, a1!, a2!);
        console.log(json ? JSON.stringify(r, null, 2) : `invitation for ${r.name} (person ${r.personId}). Send it only to this person; it opens once, with the father's name.\n${r.link}\n\n${r.text}`);
        return;
      }
      if (cmd === 'duplicates') {
        const exp = args.find(a => a.startsWith('--apply='))?.slice('--apply='.length);
        const r = await mergeDuplicates(pool, { apply: exp !== undefined, expectMerged: exp === undefined ? undefined : Number(exp) });
        if (json) { console.log(JSON.stringify(r, null, 2)); return; }
        console.log(`${r.mode === 'apply' ? 'APPLIED' : 'PLAN ONLY (nothing changed)'}  copies merged: ${r.merged} in ${r.groups.length} groups  (${r.ms} ms)`);
        for (const g of r.groups) console.log(`  ${g.keep.name}${g.keep.registered ? ' (مسجّل)' : ''}  ← ${g.copies.length} ${g.copies.length === 1 ? 'نسخة' : 'نسخ'}  (${g.why})`);
        if (r.possible.length) { console.log('same name in the same family, not merged (check in the app, «هو نفسه»):'); for (const p of r.possible) console.log(`  ${p.name} ×${p.count}`); }
        if (r.mode === 'plan') console.log(`to do it:  node dist/imports/founding-cli.js duplicates --apply=${r.merged}`);
        return;
      }
      if (cmd === 'batches') { const l = await importBatches(pool); console.log(json ? JSON.stringify(l, null, 2) : l.map(b => `${b.id}  ${b.kind}  ${b.file ?? ''}  ${b.persons} people  ${b.members} joined  ${b.at}`).join('\n') || '(none)'); return; }
      if (cmd === 'prune') {
        if (!a1) usage();
        const exp = args.find(a => a.startsWith('--apply='))?.slice('--apply='.length);
        const r = await pruneBatch(pool, a1!, { apply: exp !== undefined, keepInvited: flag('--keep-invited'), expectRemoved: exp === undefined ? undefined : Number(exp) });
        const out = args.find(a => a.startsWith('--out='))?.slice('--out='.length);
        if (out) writeFileSync(out, '\ufeff' + ['الاسم,المعرّف في الملف,سبب البقاء,تفاصيل', ...r.keptPeople.map(k => [k.name, k.xref ?? '', k.reasons.map(x => REASON[x]).join(' + '), k.detail.join(' ')].map(v => `"${v.replace(/"/g, '""')}"`).join(','))].join('\n'), { mode: 0o600 });
        if (json) { console.log(JSON.stringify(r, null, 2)); return; }
        const L = (x = '') => console.log(x);
        L(`${r.mode === 'apply' ? 'APPLIED' : 'PLAN ONLY (nothing changed)'}  batch ${r.batchId}  in ${r.ms} ms`);
        L(`people of the batch: ${r.inBatch}   kept: ${r.kept}   removed: ${r.removed}`);
        L(`links removed: ${r.relationsRemoved}   marriages removed: ${r.marriagesRemoved}   open invitations voided: ${r.invitesVoided}`);
        L(`kept because: ${(Object.entries(r.byReason) as [KeepReason, number][]).map(([k, n]) => `${REASON[k]} ${n}`).join('، ')}`);
        L(`top of the kept lines (normally one: the root):`);
        for (const t of r.roots) L(`  ${t.name}  (${t.descendantsKept} kept below)`);
        L('people kept:');
        for (const k of r.keptPeople) L(`  ${k.name}  ${k.xref ?? ''}  — ${k.reasons.map(x => REASON[x]).join(' + ')}${k.detail.length ? ` (${k.detail.join(', ')})` : ''}`);
        if (out) L(`written to ${out} (open with Excel; delete it after reading)`);
        if (r.mode === 'plan') L(`to do it, after a verified backup:  node dist/imports/founding-cli.js prune ${r.batchId} --apply=${r.removed}${flag('--keep-invited') ? ' --keep-invited' : ''}`);
        return;
      }
      if (cmd === 'rollback') { if (!a1) usage(); console.log(JSON.stringify(await foundingRollback(pool, a1!, flag('--confirm')))); return; }
      usage();
    } finally { await pool.end(); }
  } catch (e) {
    const x = e as Error & { code409?: string; count?: number };
    if (e instanceof GedcomRefused) console.error(`refused: gedcom_${e.code}: ${e.message}`);
    else if (x.code409) console.error(`refused: ${x.code409} — ${WHY[x.code409]}${x.count !== undefined ? ` (${x.count} later edits; add --confirm to remove them too)` : ''}`);
    else console.error(`failed: ${x.message}${WHY[x.message] ? ` — ${WHY[x.message]}` : ''}`);
    process.exit(1);
  }
})();
