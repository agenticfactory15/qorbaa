import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';

// The in-app inbox, the primary notification channel (D-055, FR-035). Items carry only a reference; the text is written
// here when the member opens the inbox, and the screen behind each link re-checks permission.

const GAME_NAMES: Record<string, string> = { matrix: 'ذاكرة المواقع', seq: 'تسلسل الأشكال', eagle: 'عين الصقر', color: 'تحدي الألوان', pattern: 'اكتشف النمط', rotate: 'تدوير الأشكال' };

export interface InboxEntry { id: string; kind: string; text: string; href: string; createdAt: string; read: boolean }

@Injectable()
export class InboxService {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  private async name(personId: string | null): Promise<string> {
    if (!personId) return '';
    return (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [personId])).rows[0]?.given ?? '';
  }

  private async render(kind: string, ref: string | null): Promise<{ text: string; href: string } | null> {
    const [type, id] = (ref ?? ':').split(':');
    switch (kind) {
      case 'invitee_joined': return { text: `انضم ${await this.name(id!)} بدعوتك. شكرًا لك على الصلة.`, href: `/tree` };
      case 'invite_not_him': return { text: `وصل رابط دعوة ${await this.name(id!)} إلى غير صاحبه، فأُغلق. تأكد من الرقم وأرسل رابطًا جديدًا.`, href: '/invite' };
      case 'recovered_by_relative': return { text: `استعاد ${await this.name(id!)} دخوله إلى قُربى برابطك.`, href: '/tree' };
      case 'account_reopened': {
        const who = (await this.pool.query<{ given: string }>('select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = $1', [id])).rows[0]?.given ?? 'إدارة قُربى';
        return { text: `دخلت إلى حسابك على هذا الجهاز بدعوة أرسلها ${who}. احفظ دخولك بالبريد أو Google ليبقى حسابك لك وحدك، وتدخل من أي جهاز دون دعوة.`, href: '/account' };
      }
      case 'account_recovered': {
        const who = (await this.pool.query<{ given: string }>('select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = $1', [id])).rows[0]?.given ?? 'أحد أقاربك';
        return { text: `فُتح حسابك برابط استعادة أرسله ${who}. إن لم تكن أنت فأنهِ الأجهزة الغريبة من حسابك وأبلغنا.`, href: '/account' };
      }
      case 'confirm_change': return { text: 'طلب ربط في الشجرة ينتظر تأكيدك.', href: '/confirmations' };
      case 'verify_claim': return { text: 'أحد أقاربك ينتظر أن تؤكد أنك تعرفه.', href: '/confirmations' };
      case 'claim_verified': return { text: 'أكّد أقاربك مكانك في الشجرة. مرحبًا بك.', href: '/tree' };
      case 'post_consent': {
        const p = (await this.pool.query<{ author_person_id: string; state: string }>('select author_person_id, state from post where id = $1', [id])).rows[0];
        if (!p || p.state !== 'pending_subject_consent') return null;
        return { text: `يريد ${await this.name(p.author_person_id)} نشر خبر، وينتظر موافقتك.`, href: '/consents' };
      }
      case 'post_declined': return { text: 'لم يُوافَق على نشر خبرك، فلم يُنشر.', href: '/feed' };
      case 'comment': return type === 'post' ? { text: 'علّق أحد أقاربك على خبرك.', href: `/post/${id}` } : null;
      case 'help_request': return { text: 'طلب مساعدة جديد في الصندوق ينتظر مراجعتك.', href: '/fund' };
      case 'contribution_declared': return { text: 'أُعلن عن تحويل جديد للصندوق ينتظر المطابقة.', href: '/fund' };
      case 'referral_consent': return { text: 'أحالك أحد أقاربك إلى صندوق العائلة، وينتظر الطلب موافقتك.', href: '/ihsan/referrals' };
      case 'help_request_state': return { text: 'تغيّرت حالة طلبك في صندوق العائلة.', href: '/ihsan/request' };
      case 'report': return { text: 'بلاغ جديد عن محتوى في عائلتك ينتظر نظرك.', href: '/moderation' };
      case 'game_challenge': case 'game_challenge_done': {
        const c = (await this.pool.query<{ from_person_id: string; to_person_id: string; game: string }>('select from_person_id, to_person_id, game from game_challenge where id = $1', [id])).rows[0];
        if (!c) return null;
        const g = GAME_NAMES[c.game] ?? 'لعبة';
        return kind === 'game_challenge'
          ? { text: `تحدّاك ${await this.name(c.from_person_id)} في «${g}». العب الجولة نفسها متى شئت.`, href: `/games/challenge/${id}` }
          : { text: `لعب ${await this.name(c.to_person_id)} تحدّيك في «${g}». شاهد النتيجة.`, href: `/games/challenge/${id}` };
      }
      case 'game_congrats': return { text: `هنّأك ${await this.name(id!)} على نتيجتك في ألعاب قُربى.`, href: '/games' };
      // #31 direct help (owner's note 25): a pledge, a payment to answer, or the requester's answer.
      case 'direct_help': return { text: 'تحديث على فاتورة في «مساعدة مباشرة»: افتحها لترى ما يلزم.', href: '/ihsan#direct-h' };
      // #30: an idea to answer, a date and place set or changed, or a cancellation; the organiser is never named here.
      case 'gathering': return { text: 'لقاء عائلي يخصك: فكرة تنتظر رأيك، أو موعد حُدد أو تغيّر.', href: `/gatherings/${id}` };
      case 'feedback_answered': return { text: 'وصل رد على ملاحظتك أو طلبك.', href: '/feedback' };
      default: return null;
    }
  }

  async list(accountId: string): Promise<{ items: InboxEntry[]; unread: number }> {
    const r = await this.pool.query<{ id: string; kind: string; object_ref: string | null; created_at: Date; read_at: Date | null }>(
      'select id, kind, object_ref, created_at, read_at from inbox_item where account_id = $1 order by created_at desc limit 100', [accountId]);
    const items: InboxEntry[] = [];
    for (const x of r.rows) {
      const t = await this.render(x.kind, x.object_ref);
      if (t) items.push({ id: x.id, kind: x.kind, ...t, createdAt: x.created_at.toISOString(), read: !!x.read_at });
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
