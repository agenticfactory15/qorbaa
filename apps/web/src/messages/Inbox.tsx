import { useEffect, useState } from 'react';
import { getInbox } from '../feed/api';
import { Notices } from '../feed/Feed';
import { TopTabs, useHashTab } from '../frame/TopTabs';
import { MessagesList } from './Messages';
import { unreadThreads } from './api';

// Owner, 2026-11-24: notifications and messages share one icon in the top bar and one page with two tabs,
// «التنبيهات» and «الرسائل», each with its own count (D-125 tabs). The tab is kept in the address (#messages).

export function InboxPage({ initial = 'notifications' }: { initial?: 'notifications' | 'messages' }) {
  const [tab, setTab] = useHashTab(['notifications', 'messages'], initial);
  const [notes, setNotes] = useState(0);
  const [msgs, setMsgs] = useState(0);
  useEffect(() => {
    getInbox().then(b => setNotes(b?.unread ?? 0), () => undefined);
    unreadThreads().then(r => setMsgs(r?.unread ?? 0), () => undefined);
  }, []);
  return (
    <div className="inbox-page">
      <h1 className="sr">التنبيهات والرسائل</h1>
      <TopTabs label="التنبيهات والرسائل" current={tab} onChange={setTab} items={[
        { key: 'notifications', label: 'التنبيهات', count: notes },
        { key: 'messages', label: 'الرسائل', count: msgs },
      ]} />
      <main className="screen flow" id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'notifications' ? <Notices onRead={() => setNotes(0)} /> : <MessagesList />}
      </main>
    </div>
  );
}
