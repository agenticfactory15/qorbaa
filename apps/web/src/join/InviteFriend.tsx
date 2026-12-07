import { publicOrigin } from '../platform/buildTarget';
import { waLink } from '../tree/api';

// #34: «ادعُ صديقًا من هذه العائلة», inside each family box of a tribe. The member picks the friend himself in WhatsApp
// or the phone's share sheet; nothing is sent from the server, no contact is asked for or stored, no reminders.

/** The family name without «آل», as the welcome page asks for it. */
const bare = (family: string) => family.replace(/^\s*آل\s+/, '').trim();

export function friendInvite(family: string, tribe: string | null, origin = publicOrigin()) {
  const link = `${origin}/join?family=${encodeURIComponent(bare(family))}${tribe ? `&tribe=${encodeURIComponent(tribe)}` : ''}`;
  const name = family.trim().startsWith('آل') ? family.trim() : `آل ${bare(family)}`;
  // The owner's wording: no claim that the friend's lineage is confirmed or that relatives are already in Qurba.
  const text = `السلام عليكم، لأنك من ${name}، أحببت أن أدعوك إلى قُربى للتعرف على أقاربك وصلة رحمك. لعل الله يكتب لنا أجر الدلالة على الخير.\n${link}`;
  return { link, text };
}

export function InviteFriendButton({ family, tribe }: { family: string; tribe: string | null }) {
  const go = async () => {
    const { text } = friendInvite(family, tribe);
    const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
    if (nav.share) { try { await nav.share({ text }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; } }
    window.open(waLink(text), '_blank', 'noopener');
  };
  return (
    <button type="button" className="invite-friend" onClick={e => { e.preventDefault(); e.stopPropagation(); void go(); }}>
      ادعُ صديقًا من هذه العائلة
    </button>
  );
}
