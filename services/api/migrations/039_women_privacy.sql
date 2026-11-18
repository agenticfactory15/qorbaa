-- D-147 (owner, 2026-11-18): every personal field of a woman is seen by her mahrams and the women of the family unless
-- she chooses otherwise; she may show her kunya in the tree to everyone.
-- A null audience now means «the default»: verified relatives for a man, mahrams and women for a woman.
alter table privacy_setting
  alter column profile_audience drop not null, alter column profile_audience drop default,
  alter column media_audience drop not null, alter column media_audience drop default,
  alter column messaging_audience drop not null, alter column messaging_audience drop default,
  alter column phone_audience drop not null, alter column phone_audience drop default,
  alter column city_audience drop not null, alter column city_audience drop default,
  add column kunya_public boolean not null default false;

-- Women's rows that only hold the old default (never chosen by her) go back to the default.
do $$
declare f text;
begin
  foreach f in array array['profile', 'media', 'messaging', 'phone', 'city'] loop
    execute format($q$
      update privacy_setting s set %1$I = null
        from person p
       where p.id = s.person_id and p.gender = 'f' and s.%1$I = 'verified'
         and not exists (select 1 from change_set c where c.kind = 'privacy.' || %2$L and c.payload_json->>'person' = s.person_id::text)
         and not exists (select 1 from change_set c where c.kind = 'profile.' || %2$L and c.payload_json->>'person' = s.person_id::text and c.payload_json->>'audience' is not null)
    $q$, f || '_audience', f);
  end loop;
end $$;
