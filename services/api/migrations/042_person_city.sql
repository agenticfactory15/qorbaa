-- D-155: record the GeoNames identity alongside the display text. Existing text is preserved.
alter table person add column city_id integer constraint person_city_id_check check (city_id > 0);
