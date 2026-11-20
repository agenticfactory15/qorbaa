-- D-158: a newly entered nursing relationship is active. Preserve the
-- distinction between a member's entry and an earlier attestation.
alter table nursing drop constraint nursing_conditions_state_check;
alter table nursing add constraint nursing_conditions_state_check
  check (conditions_state in ('unknown', 'confirmed_by_her', 'confirmed_by_mother', 'recorded'));

-- Reset the old pending links. Snapshot the rows before deleting anything;
-- confirmed and disputed links are deliberately outside this reset.
create temporary table pending_nursing_reset on commit drop as
select r.id, r.from_record, r.to_record, r.change_set_id,
       a.person_id as child_id, b.person_id as mother_id
  from relation r
  join person_record a on a.id = r.from_record
  join person_record b on b.id = r.to_record
  left join nursing n on n.relation_id = r.id
 where r.type = 'NURSED_BY' and r.status = 'unconfirmed'
   and (n.conditions_state is null or n.conditions_state = 'unknown');

-- Mark only people originally created by an old add-milk-mother action,
-- with no other record or relationship. Keep the normal removal history.
update person p
   set removed_at = now()
 where p.account_id is null and p.removed_at is null and p.gender = 'f'
   and exists (
     select 1 from pending_nursing_reset x
       join change_set cs on cs.id = x.change_set_id
       join person_record pr on pr.id = x.to_record
      where x.mother_id = p.id
        and cs.kind in ('profile.add_milk_mother', 'relative.add_milk_mother')
        and pr.source = 'user' and pr.import_batch_id is null
        and pr.created_by = cs.author_account_id and pr.created_at = cs.created_at
        and p.created_at = pr.created_at
        and not exists (select 1 from person_record other where other.person_id = p.id and other.id <> pr.id)
        and not exists (select 1 from invite i where i.person_record_id = pr.id)
        and not exists (
          select 1 from relation other
           where (other.from_record = pr.id or other.to_record = pr.id)
             and not exists (select 1 from pending_nursing_reset old where old.id = other.id and old.mother_id = p.id)
        )
   )
   and not exists (select 1 from membership m where m.person_id = p.id)
   and not exists (select 1 from identity_link i where i.from_person_id = p.id or i.to_person_id = p.id)
   and not exists (select 1 from change_set c where c.target_person_id = p.id)
   and not exists (select 1 from verification_case v where v.target_person_id = p.id)
   and not exists (select 1 from join_challenge j where j.target_person_id = p.id)
   and not exists (select 1 from person_photo ph where ph.person_id = p.id)
   and not exists (select 1 from private_note pn where pn.person_id = p.id)
   and not exists (select 1 from memory_entry me where me.person_id = p.id)
   and not exists (select 1 from family_event fe where fe.person_id = p.id)
   and not exists (select 1 from knowledge_page kp where kp.person_id = p.id)
   and not exists (select 1 from post po where po.about_person_id = p.id or po.author_person_id = p.id);

update change_set cs
   set state = 'reverted'
 where cs.kind in ('profile.add_milk_mother', 'relative.add_milk_mother', 'relative.link_milk_mother')
   and exists (select 1 from pending_nursing_reset x where x.change_set_id = cs.id)
   and not exists (
     select 1 from relation r where r.change_set_id = cs.id
       and not exists (select 1 from pending_nursing_reset x where x.id = r.id)
   );

-- The nursing row is removed by its existing ON DELETE CASCADE.
delete from relation r using pending_nursing_reset x where r.id = x.id;

-- The old links never joined components, but caches include pending links.
update kin_graph g set version = g.version + 1, updated_at = now()
 where g.component_id in (
   select p.component_id from person p
   join pending_nursing_reset x on p.id in (x.child_id, x.mother_id)
 );
