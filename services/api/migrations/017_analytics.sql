-- Usage analytics (PostHog, D-098): each member may opt out. Nothing about people is sent: named events only, under a
-- keyed hash of the account id.
alter table account add column analytics_opt_out boolean not null default false;
