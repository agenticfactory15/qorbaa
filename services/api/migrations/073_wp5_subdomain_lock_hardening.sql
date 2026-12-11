-- U-4 MEDIUM-5 (D-274): enforce immutable subdomain_label once first_install_at or first_exposed_at is locked.
create or replace function family_app_lock_timestamps_immutable() returns trigger as $$
begin
  if old.first_install_at is not null and new.first_install_at is distinct from old.first_install_at then
    raise exception 'family_app.first_install_at is immutable once set';
  end if;
  if old.first_exposed_at is not null and new.first_exposed_at is distinct from old.first_exposed_at then
    raise exception 'family_app.first_exposed_at is immutable once set';
  end if;
  if (old.first_install_at is not null or old.first_exposed_at is not null)
     and new.subdomain_label is distinct from old.subdomain_label then
    raise exception 'family_app.subdomain_label is immutable after address lock';
  end if;
  return new;
end;
$$ language plpgsql;
