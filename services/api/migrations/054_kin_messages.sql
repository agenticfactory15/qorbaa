-- 059: private messages between relatives come back (owner, 2026-11-24), next to the subject conversations of D-124.
-- A sender may hide his name. A conversation without his name and one with his name are separate rows that share
-- nothing the recipient can see: each has its own random id, and context_id is a random value never sent to clients.
-- Additive only.

alter table message_thread drop constraint if exists message_thread_context_check;
alter table message_thread add constraint message_thread_context_check check (context in ('direct', 'need', 'gathering', 'kin'));

-- kin threads: owner = the relative written to (always named), other = the one who wrote first.
-- sender_anonymous is fixed when the thread is made; a hidden sender is never revealed in that thread.
alter table message_thread add column sender_anonymous boolean;
alter table message_thread add constraint message_thread_kin_anon check ((context = 'kin') = (sender_anonymous is not null));
-- Silent, per-conversation block (the only block possible on a conversation without a name).
alter table message_thread add column owner_blocked boolean not null default false;
alter table message_thread add column other_blocked boolean not null default false;

-- One named conversation per pair of relatives, whoever wrote first; one conversation without a name per sender → recipient.
create unique index message_thread_kin_named on message_thread (least(owner_account_id, other_account_id), greatest(owner_account_id, other_account_id))
  where context = 'kin' and sender_anonymous = false;
create unique index message_thread_kin_anon on message_thread (other_account_id, owner_account_id)
  where context = 'kin' and sender_anonymous = true;

-- withheld: sent while the recipient blocks the sender (silent block: the sender is not told, the recipient never sees it).
-- hidden: hidden by a moderator after a report (reversible, never deleted).
alter table thread_message add column withheld boolean not null default false;
alter table thread_message add column hidden boolean not null default false;

-- A message can be reported to the family moderator (the sender's identity is shown to the moderator only, audited).
alter table content_report drop constraint if exists content_report_object_type_check;
alter table content_report add constraint content_report_object_type_check check (object_type in ('post', 'comment', 'memory', 'about', 'account', 'message'));

-- Messages get their own push category.
alter table notification_pref drop constraint if exists notification_pref_category_check;
alter table notification_pref add constraint notification_pref_category_check
  check (category in ('joins', 'news', 'comments', 'corrections', 'aid', 'games', 'messages'));
