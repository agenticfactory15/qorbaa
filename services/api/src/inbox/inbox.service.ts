import { Inject, Injectable } from '@nestjs/common';
import { linkInboxText } from '../persons/family-link-requests';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import type { Kinship } from '@qurba/kinship';
import { AccessService } from '../access/access.service';
import { PolicyService } from '../policy/policy.service';
import { KinshipService } from '../kinship/kinship.service';
import { titled } from '../kinship/address';
import { limitedRelatives } from '../persons/limited-relatives';
import { hiddenFrom } from '../policy/presence';

// The in-app inbox, the primary notification channel (D-055, FR-035). Items carry only a reference; the text is written
// here when the member opens the inbox, and the screen behind each link re-checks permission.

const GAME_NAMES: Record<string, string> = { matrix: 'ذاكرة المواقع', seq: 'تسلسل الأشكال', eagle: 'عين الصقر', color: 'تحدي الألوان', pattern: 'اكتشف النمط', rotate: 'تدوير الأشكال' };

interface Viewer { accountId: string; personId: string | null; kin: Kinship | null }
/** welcome: a relative who just joined and whom this reader may write to (the server's answer, never guessed): «رحّب به». */
export interface InboxEntry { id: string; kind: string; text: string; href: string; createdAt: string; read: boolean; welcome?: { personId: string; name: string; gender: 'm' | 'f' } }
/** The notices that say a relative joined. */
const JOINED = new Set(['invitee_joined', 'linked_relative_joined']);

@Injectable()
export class InboxService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  /** D-121: a relative is named by his kinship to the reader, «والدك سعد», «ابن عمك فهد». */
  private async name(v: Viewer, personId: string | null): Promise<string> {
    if (!personId) return '';
    const given = (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [personId])).rows[0]?.given ?? '';
    return titled(v.kin, v.personId, personId, given);
  }
  private async nameOfAccount(v: Viewer, accountId: string | undefined, fallback: string): Promise<string> {
    const p = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [accountId])).rows[0];
    return p ? this.name(v, p.id) : fallback;
  }

  private async render(v: Viewer, kind: string, ref: string | null): Promise<{ text: string; href: string } | null> {
    const [type, id] = (ref ?? ':').split(':');
    switch (kind) {
      case 'invitee_joined': return { text: `انضم ${await this.name(v, id!)} بدعوتك. شكرًا لك على الصلة.`, href: `/tree` };
      // Owner's report (2026-11-24): a relative recorded in this tree joined through another family.
      case 'linked_relative_joined': {
        if (!v.personId || !v.kin || !id) return null;
        const local = v.kin.connected(v.personId, id);
        const visible = local
          ? (await this.access.seePerson(v.personId, id, ['lineage'])).has('lineage') && !(await hiddenFrom(this.pool, v.kin, v.personId, [id])).has(id)
          : (await limitedRelatives(this.pool, v.personId, v.accountId, { id, local: false })).visibleNames.has(id);
        if (!visible) return null;
        const p = (await this.pool.query<{ gender: 'm' | 'f'; given: string }>(
          'select p.gender, n.given from person p join person_name n on n.person_id = p.id where p.id = $1 and p.removed_at is null', [id])).rows[0];
        if (!p) return null;
        return { text: `${p.gender === 'f' ? 'انضمّت' : 'انضمّ'} ${local ? await this.name(v, id!) : p.given} إلى قُربى.`, href: local ? `/tree/${id}` : '/tree/family-connections' };
      }
      case 'family_link_suggestion': {
        if (!v.personId || !v.kin || !id) return null;
        const s = (await this.pool.query<{ person_id: string; candidate_id: string; candidate_account: string; family: string; gender: 'm' | 'f'; given: string }>(
          `select s.person_id, s.candidate_id, candidate.account_id as candidate_account, g.name as family, candidate.gender, n.given
             from family_link_suggestion s join kin_group g on g.id = s.family_id and g.archived_at is null and g.merged_into is null
             join person candidate on candidate.id = s.candidate_id and candidate.removed_at is null and candidate.account_id is not null
             join person_name n on n.person_id = candidate.id
             join membership m on m.person_id = candidate.id and m.group_id = g.id and m.basis = 'lineage' and m.status = 'active'
            where s.id = $1 and s.account_id = $2 and s.answer is null
              and not exists (select from person_family_link l where l.person_id = s.person_id)`, [id, v.accountId])).rows[0];
        if (!s || !(await this.access.seePerson(v.personId, s.person_id, ['lineage'])).has('lineage')
          || (await hiddenFrom(this.pool, v.kin, v.personId, [s.person_id])).has(s.person_id)
          || await this.policy.blockedEither(v.accountId, s.candidate_account)) return null;
        const f = s.gender === 'f';
        if (f && !(await limitedRelatives(this.pool, v.personId, v.accountId, { id: s.candidate_id, local: false })).visibleNames.has(s.candidate_id)) return null;
        return { text: `${f ? 'انضمّت' : 'انضمّ'} ${s.given} من عائلة ${s.family} إلى قُربى. هل ${f ? 'هي' : 'هو'} ${await this.name(v, s.person_id)} في شجرتك؟`, href: '/tree/family-connections' };
      }
      case 'invite_not_him': return { text: `وصل رابط دعوة ${await this.name(v, id!)} إلى غير صاحبه، فأُغلق. تأكد من الرقم وأرسل رابطًا جديدًا.`, href: '/invite' };
      case 'recovered_by_relative': return { text: `استعاد ${await this.name(v, id!)} دخوله إلى قُربى برابطك.`, href: '/tree' };
      case 'account_reopened': {
        const who = await this.nameOfAccount(v, id, 'إدارة قُربى');
        return { text: `دخلت إلى حسابك على هذا الجهاز بدعوة أرسلها ${who}. احفظ دخولك بالبريد أو Google ليبقى حسابك لك وحدك، وتدخل من أي جهاز دون دعوة.`, href: '/account' };
      }
      case 'account_recovered': {
        const who = await this.nameOfAccount(v, id, 'أحد أقاربك');
        return { text: `فُتح حسابك برابط استعادة أرسله ${who}. إن لم تكن أنت فأنهِ الأجهزة الغريبة من حسابك وأبلغنا.`, href: '/account' };
      }
      // D-293: a link request from another family, and its outcome for the one who asked.
      case 'family_link_request': case 'family_link_result': return id ? linkInboxText(this.pool, this.kinship, v.accountId, kind, id) : null;
      case 'confirm_change': return { text: 'طلب ربط في الشجرة ينتظر تأكيدك.', href: '/confirmations' };
      // #152: a tree change waiting for approval, and its outcome for the one who asked.
      case 'gov_request': {
        const q = (await this.pool.query<{ state: string }>('select state from gov_request where id = $1', [id])).rows[0];
        return q?.state === 'pending' ? { text: 'تعديل في شجرة العائلة ينتظر موافقتك.', href: '/approvals' } : null;
      }
      // #152 phase 3: what waits for a fund's second approval, and notices without any bank detail (D-223).
      case 'fund_approval': return { text: 'طلب في صندوق العائلة ينتظر اعتمادك.', href: '/fund/approvals' };
      case 'fund_account_changed': return { text: 'تغيّر أحد حسابات صندوق العائلة بعد اعتماده. راجع الحساب المعتمد في صفحة الصندوق.', href: '/ihsan#fund' };
      case 'fund_succession': return { text: 'انتهت مهمة أحد أمناء الصندوق. راجع الطلبات المعلقة.', href: '/fund/approvals' };
      case 'tree_photo': {
        const q = (await this.pool.query<{ state: string }>('select state from tree_photo_help where id = $1', [id])).rows[0];
        const text = q?.state === 'in_progress' ? 'بدأ فريق قُربى العمل على صورة شجرتك.' : q?.state === 'done' ? 'أدخل فريق قُربى شجرتك من الصورة. راجعها.' : q?.state === 'declined' ? 'تعذّر إدخال شجرتك من الصورة. اقرأ الرد.' : null;
        return text ? { text, href: '/help/tree-photo' } : null;
      }
      case 'gov_result': {
        const q = (await this.pool.query<{ state: string }>('select state from gov_request where id = $1', [id])).rows[0];
        if (!q) return null;
        const text = q.state === 'applied' ? 'اعتُمد طلبك ونُفّذ التعديل في الشجرة.' : q.state === 'rejected' ? 'لم يُعتمد طلبك في الشجرة.'
          : q.state === 'failed' ? 'اعتُمد طلبك لكن تعذّر تنفيذه لتغيّر البيانات. راجعه في طلباتي.' : null;
        return text ? { text, href: '/requests' } : null;
      }
      case 'verify_claim': return { text: 'أحد أقاربك ينتظر أن تؤكد أنك تعرفه.', href: '/confirmations' };
      // D-296: a public join, told to the family's moderators (no name here: the list applies D-101).
      case 'public_join': return { text: 'انضم أحد أفراد عائلتك عبر رابطها. راجعه، وإن لم يكن صاحب المكان فاختر «ليس هو».', href: '/approvals#joins' };
      // D-313: a link that concerned him was corrected (undone, or a marriage ended); the tree shows the result.
      case 'relation_fixed': return { text: 'صُحِّحت علاقة تخصّك في الشجرة. راجع شجرتك.', href: '/tree' };
      case 'claim_verified': return { text: 'أكّد أقاربك مكانك في الشجرة. مرحبًا بك.', href: '/tree' };
      case 'post_consent': {
        const p = (await this.pool.query<{ author_person_id: string; state: string }>('select author_person_id, state from post where id = $1', [id])).rows[0];
        if (!p || p.state !== 'pending_subject_consent') return null;
        return { text: `يريد ${await this.name(v, p.author_person_id)} نشر خبر، وينتظر موافقتك.`, href: '/consents' };
      }
      case 'post_declined': return { text: 'لم يُوافَق على نشر خبرك، فلم يُنشر.', href: '/feed' };
      case 'comment': return type === 'post' ? { text: 'علّق أحد أقاربك على خبرك.', href: `/post/${id}` } : null;
      // #31: an invitation to be the fund's treasurer (named by the family, or added by a treasurer), and the grant.
      // Shown while it waits for his answer; the link opens Ihsan, where he accepts or declines.
      case 'fund_nomination': {
        const n = (await this.pool.query<{ via: string; nominated_by: string; state: string; nominee_answer: string }>('select via, nominated_by, state, nominee_answer from fund_nomination where id = $1', [id])).rows[0];
        if (!n || n.state !== 'open' || n.nominee_answer !== 'pending') return null;
        return n.via === 'treasurer'
          ? { text: `دعاك ${await this.nameOfAccount(v, n.nominated_by, 'أمين الصندوق')} لتكون أمينًا لصندوق العائلة معه. افتحها لتقبل أو تعتذر.`, href: '/ihsan#treasurer-invite' }
          : { text: 'رشّحك أفراد عائلتك أمينًا لصندوق العائلة. افتحها لتقبل أو تعتذر.', href: '/ihsan#treasurer-invite' };
      }
      case 'fund_granted': return { text: 'أصبحت أمينًا لصندوق العائلة في قُربى.', href: '/ihsan' };
      case 'help_request': return { text: 'طلب مساعدة جديد في الصندوق ينتظر مراجعتك.', href: '/fund' };
      case 'contribution_declared': return { text: 'أُعلن عن تحويل جديد للصندوق ينتظر المطابقة.', href: '/fund' };
      case 'referral_consent': return { text: 'أحالك أحد أقاربك إلى صندوق العائلة، وينتظر الطلب موافقتك.', href: '/ihsan/referrals' };
      case 'help_request_state': return { text: 'تغيّرت حالة طلبك في صندوق العائلة.', href: '/ihsan/request' };
      // D-124: a new message, never with a name (the sender may not have chosen to show his).
      case 'message': {
        const t = (await this.pool.query<{ context: string }>('select context from message_thread where id = $1', [id])).rows[0];
        if (!t) return null;
        return { text: t.context === 'gathering' ? 'رسالة جديدة عن لقاء عائلي.' : 'رسالة جديدة عن طلب مساعدة.', href: `/messages/${id}` };
      }
      case 'report': return { text: 'بلاغ جديد عن محتوى في عائلتك ينتظر نظرك.', href: '/moderation' };
      // D-299: several moderators per family; the object is the family (`group:<id>`).
      case 'moderator_granted': return type === 'group' ? { text: 'أصبحت أحد مشرفي عائلتك في قُربى. ترى زملاءك في «مشرفو العائلة».', href: `/family-settings?family=${id}#moderators` } : null;
      case 'moderator_removed': return type === 'group' ? { text: 'انتهى إشرافك على عائلتك في قُربى. يبقى حسابك وكل ما أضفته كما هو.', href: `/family-settings?family=${id}#moderators` } : null;
      case 'moderators_changed': return type === 'group' ? { text: 'تغيّر مشرفو عائلتك. راجع القائمة في «مشرفو العائلة».', href: `/family-settings?family=${id}#moderators` } : null;
      case 'game_challenge': case 'game_challenge_done': {
        const c = (await this.pool.query<{ from_person_id: string; to_person_id: string; game: string }>('select from_person_id, to_person_id, game from game_challenge where id = $1', [id])).rows[0];
        if (!c) return null;
        const g = GAME_NAMES[c.game] ?? 'لعبة';
        return kind === 'game_challenge'
          ? { text: `تحدّاك ${await this.name(v, c.from_person_id)} في «${g}». العب الجولة نفسها متى شئت.`, href: `/games/challenge/${id}` }
          : { text: `لعب ${await this.name(v, c.to_person_id)} تحدّيك في «${g}». شاهد النتيجة.`, href: `/games/challenge/${id}` };
      }
      case 'game_congrats': return { text: `هنّأك ${await this.name(v, id!)} على نتيجتك في ألعاب قُربى.`, href: '/games' };
      // #31 direct help (owner's note 25): a pledge, a payment to answer, or the requester's answer.
      case 'direct_help': return { text: 'تحديث على فاتورة في «مساعدة مباشرة»: افتحها لترى ما يلزم.', href: '/ihsan#direct-h' };
      // #30: an idea to answer, a date and place set or changed, or a cancellation; the organiser is never named here.
      case 'gathering': return { text: 'لقاء عائلي يخصك: فكرة تنتظر رأيك، أو موعد حُدد أو تغيّر.', href: `/gatherings/${id}` };
      case 'family_announcement': {
        if (!v.personId || !id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
        const a = (await this.pool.query<{ body: string; app_name: string; kin_group_id: string }>(
          `select fa_ann.body, coalesce(app.branding->>'name', g.name) as app_name, fa_ann.kin_group_id
             from family_announcement fa_ann
             join family_app app on app.id = fa_ann.app_id
             join kin_group g on g.id = fa_ann.kin_group_id
            where fa_ann.id = $1::uuid
              and app.status = 'published'
              and app.entitlement_state in ('trial', 'active', 'grace')
              and g.archived_at is null
              and g.merged_into is null`,
          [id],
        )).rows[0];
        if (!a) return null;
        const { groups } = await this.access.appEligible(v.personId);
        if (!groups.some(gr => gr.id === a.kin_group_id)) return null;
        return { text: `إعلان من ${a.app_name}: ${a.body}`, href: '/inbox' };
      }
      case 'feedback_answered': return { text: 'وصل رد على ملاحظتك أو طلبك.', href: '/feedback' };
      default: return null;
    }
  }

  async list(accountId: string): Promise<{ items: InboxEntry[]; unread: number }> {
    const r = await this.pool.query<{ id: string; kind: string; object_ref: string | null; created_at: Date; read_at: Date | null }>(
      // Messages have their own tab (owner, 2026-11-24): earlier «رسالة جديدة» items are not repeated here.
      `select id, kind, object_ref, created_at, read_at from inbox_item where account_id = $1 and kind <> 'message' order by created_at desc limit 100`, [accountId]);
    const items: InboxEntry[] = [];
    const me = (await this.pool.query<{ id: string }>('select id from person where account_id = $1 and removed_at is null', [accountId])).rows[0]?.id ?? null;
    const v: Viewer = { accountId, personId: me, kin: me ? await this.kinship.engineFor(me) : null };
    for (const x of r.rows) {
      const t = await this.render(v, x.kind, x.object_ref);
      if (!t) continue;
      const entry: InboxEntry = { id: x.id, kind: x.kind, ...t, createdAt: x.created_at.toISOString(), read: !!x.read_at };
      const who = JOINED.has(x.kind) ? (x.object_ref ?? ':').split(':')[1] : null;
      if (who && me && (await this.policy.messageable(me, [who])).has(who)) {
        const p = (await this.pool.query<{ gender: 'm' | 'f'; given: string }>('select p.gender, n.given from person p join person_name n on n.person_id = p.id where p.id = $1', [who])).rows[0];
        if (p) entry.welcome = { personId: who, name: p.given, gender: p.gender };
      }
      items.push(entry);
    }
    return { items, unread: items.filter(i => !i.read).length };
  }

  async unread(accountId: string): Promise<number> {
    return (await this.list(accountId)).unread;
  }

  async markAllRead(accountId: string): Promise<void> {
    await this.pool.query('update inbox_item set read_at = now() where account_id = $1 and read_at is null', [accountId]);
  }
}
