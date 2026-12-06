-- Only new decisions made by an execution-aware process are safe to resume.
-- Legacy executing rows may have applied effects and must never be replayed automatically.
alter table gov_request add column execution_queued boolean not null default false;
create index gov_request_queued_execution on gov_request (created_at, id)
  where state = 'executing' and execution_queued;
