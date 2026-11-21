-- D-160: family defaults are inherited unless the member has a choice for that field.
create table family_privacy_default (
  group_id uuid not null references kin_group(id) on delete cascade,
  gender text not null check (gender in ('m', 'f')),
  profile text not null,
  media text not null,
  messaging text not null,
  phone text not null,
  city text not null,
  presence text,
  primary key (group_id, gender),
  check (array[profile, media, messaging, phone, city] <@
    case when gender = 'f' then array['verified','close','mahrams_women','self'] else array['verified','close','self'] end),
  check ((gender = 'm' and presence is null) or
         (gender = 'f' and presence is not null and presence in ('verified', 'close', 'mahrams_women')))
);

create view effective_person_privacy as
select p.id as person_id,
       coalesce(s.profile_audience, f.profile, base.audience) as profile_audience,
       coalesce(s.media_audience, f.media, base.audience) as media_audience,
       coalesce(s.messaging_audience, f.messaging, base.audience) as messaging_audience,
       coalesce(s.phone_audience, f.phone, base.audience) as phone_audience,
       coalesce(s.city_audience, f.city, base.audience) as city_audience,
       case when p.gender = 'f' then coalesce(s.presence_audience, f.presence, base.audience) end as presence_audience
  from person p
  left join privacy_setting s on s.person_id = p.id
  cross join lateral (select case when p.gender = 'f' then 'mahrams_women' else 'verified' end as audience) base
  left join lateral (
    select case when count(distinct coalesce(g.merged_into, g.id)) = 1
           then (array_agg(distinct coalesce(g.merged_into, g.id)))[1] end as group_id
      from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
     where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active'
  ) family on true
  left join family_privacy_default f on f.group_id = family.group_id and f.gender = p.gender;
