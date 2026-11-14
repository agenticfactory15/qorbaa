import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { tx } from '../db/db';

/**
 * A small invented tribe catalog (D-057: synthetic only) for tests and local runs of the tribe pages (D-107):
 * قبيلة المثال → بطن الأول → فخذ الثاني → آل الاصطناعي (approved) and آل النموذجي (waiting for review);
 * آل البعيد is placed under two different groups by two references (differing narrations).
 */
export async function seedCatalog(pool: Pool) {
  return tx(pool, async c => {
    await c.query(`insert into reference_source (source_id, title_ar, author_ar, edition, url, priority, processing_basis, status)
                   values ('SYN1', 'مرجع اصطناعي للاختبار', 'مؤلف اصطناعي', 'الأولى', 'https://example.invalid/syn1', 'test', 'factual_research', 'partial'),
                          ('SYN2', 'مرجع اصطناعي ثانٍ', 'مؤلف آخر', 'الثانية', 'https://example.invalid/syn2', 'test', 'factual_research', 'partial')`);
    const run = randomUUID(), run2 = randomUUID();
    await c.query(`insert into lineage_ingest_run (id, input_hash, engine_version, source_id, scope, state, finished_at) values ($1, 'syn', 'test', 'SYN1', 'all', 'completed', now()), ($2, 'syn2', 'test', 'SYN2', 'all', 'completed', now())`, [run, run2]);
    const ent = async (name: string, kind: string) => {
      const id = randomUUID();
      await c.query(`insert into lineage_entity (id, stable_key, name_ar, normalized_search_name, kind, scope_country, qualifier) values ($1, $2, $3, $4, $5, 'SA', 'synthetic')`,
        [id, `syn:${name}`, name, normalizeName(name), kind]);
      return id;
    };
    const tribe = await ent('قبيلة المثال', 'tribe'), batn = await ent('بطن الأول', 'branch'), fakhdh = await ent('فخذ الثاني', 'fakhdh');
    const synth = await ent('آل الاصطناعي', 'family'), model = await ent('آل النموذجي', 'family'), far = await ent('آل البعيد', 'family');
    let page = 0;
    const claim = async (subject: string, predicate: string, object: string | null, text: string | null, summary: string, approved: boolean, source = 'SYN1') => {
      const unit = randomUUID(), id = randomUUID(); page++;
      await c.query(`insert into reference_source_unit (id, source_id, edition, volume, printed_page, digital_page, entry_heading, locator, content_hash, state, processed_at)
                     values ($1, $2, 'الأولى', '1', $3, $3, $4, $5, $6, 'processed', now())`, [unit, source, String(page), summary, `p${page}`, `h${page}`]);
      await c.query(`insert into lineage_assertion (id, run_id, subject_entity_id, predicate, object_entity_id, object_text, summary_ar, status, reviewer, decision_reason, reviewed_at)
                     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, source === 'SYN1' ? run : run2, subject, predicate, object, text, summary, approved ? 'approved' : 'extracted', approved ? 'seed' : null, approved ? 'بيانات اختبار' : null, approved ? new Date() : null]);
      await c.query(`insert into lineage_evidence (id, assertion_id, source_unit_id, stance, locator, short_excerpt, extraction_method, extraction_version) values ($1, $2, $3, 'supports', $4, $5, 'synthetic', '1')`,
        [randomUUID(), id, unit, `p${page}`, `نص اصطناعي: ${summary}`]);
      return id;
    };
    await claim(batn, 'subgroup_of', tribe, null, 'بطن الأول من قبيلة المثال', true);
    await claim(fakhdh, 'subgroup_of', batn, null, 'فخذ الثاني من بطن الأول', true);
    await claim(synth, 'family_branch_of', fakhdh, null, 'آل الاصطناعي من فخذ الثاني', true);
    await claim(synth, 'located_in', null, 'الرياض', 'موطن آل الاصطناعي الرياض', true);
    const pending = await claim(model, 'family_branch_of', fakhdh, null, 'آل النموذجي من فخذ الثاني', false);
    await claim(far, 'family_branch_of', fakhdh, null, 'آل البعيد من فخذ الثاني', true);
    await claim(far, 'family_branch_of', batn, null, 'آل البعيد من بطن الأول مباشرة', true, 'SYN2');
    return { tribe, batn, fakhdh, synth, model, far, pending };
  });
}
