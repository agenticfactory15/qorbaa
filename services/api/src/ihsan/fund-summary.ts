import type { Pool } from 'pg';

/** #31: the summary every verified member sees: figures as a treasurer entered them (marked as entered by hand, with their
 *  date and source) and what is recorded in Qurba. Never accounts, requests or beneficiaries. */
export async function fundSummary(pool: Pool, fundId: string) {
  const f = (await pool.query<{ balance_sar: string | null; contributions_sar: string | null; disbursements_sar: string | null; figures_as_of: Date | null; figures_source: string | null; figures_updated_at: Date | null }>(
    'select balance_sar, contributions_sar, disbursements_sar, figures_as_of, figures_source, figures_updated_at from fund where id = $1', [fundId])).rows[0]!;
  const rec = (await pool.query<{ contributions: string; disbursements: string }>(
    `select coalesce((select sum(k.amount_sar) from contribution k join fund_case c on c.id = k.case_id where c.fund_id = $1 and k.state = 'matched'), 0) as contributions,
            coalesce((select sum(d.amount_sar) from disbursement d join fund_case c on c.id = d.case_id where c.fund_id = $1), 0) as disbursements`, [fundId])).rows[0]!;
  const n = (x: string | null) => (x === null ? null : Number(x));
  const asOf = f.figures_as_of ? new Date(f.figures_as_of.getTime() - f.figures_as_of.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : null;
  return {
    entered: f.figures_updated_at ? {
      balance: n(f.balance_sar), contributions: n(f.contributions_sar), disbursements: n(f.disbursements_sar),
      asOf, source: f.figures_source, updatedAt: f.figures_updated_at.toISOString(), manual: true,
    } : null,
    recorded: { contributions: Number(rec.contributions), disbursements: Number(rec.disbursements) },
  };
}
