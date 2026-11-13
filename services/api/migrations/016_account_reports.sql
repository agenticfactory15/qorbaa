-- D-092: a relative reports «هذا الحساب ليس له» about a person whose account was opened by someone else (for example
-- the inviter opened the invitation himself). It goes straight to the super admin, who can detach the account from the
-- person so the real person can be invited.
alter table content_report drop constraint content_report_object_type_check;
alter table content_report add constraint content_report_object_type_check check (object_type in ('post', 'comment', 'memory', 'about', 'account'));
