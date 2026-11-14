-- 021: joining as the son or daughter of a person already in the tree (owner's report: a daughter, whom the family file
-- did not list, registered with her full name and family and was left in a tree of her own). The case targets the father;
-- on verification she is added under him (or her own small tree is attached to him).
alter table verification_case drop constraint verification_case_method_check;
alter table verification_case add constraint verification_case_method_check check (method in ('personal_invite', 'public_match', 'record_claim', 'child_of'));
