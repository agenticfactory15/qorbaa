-- Receipts prove an executor returned or was rejected before writing. Existing claims have no such proof.
alter table gov_request add column execution_receipt boolean not null default false;
create index gov_request_unsettled_receipt on gov_request (created_at, id)
  where state = 'executing' and execution_receipt;
