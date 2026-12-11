-- U-4 MEDIUM-5 (D-274): enforce immutable subdomain_label once first_install_at or first_exposed_at is locked.
-- Also populate post.component_id from author_person_id when omitted so legacy merge bookkeeping in refreshComponents stays consistent.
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

create or replace function post_default_component_id() returns trigger as $$
begin
  if new.component_id is null and new.author_person_id is not null then
    select component_id into new.component_id from person where id = new.author_person_id;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists post_set_default_component on post;
create trigger post_set_default_component
  before insert on post
  for each row execute function post_default_component_id();
