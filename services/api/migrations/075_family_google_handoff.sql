-- FR-121/FR-122: preserve the verified source origin, browser proof and return route through central OAuth.
alter table oauth_flow add column family_origin text;
alter table oauth_flow add column family_return_path text;
alter table oauth_flow add column family_source_session uuid;
alter table oauth_flow add column family_opened_at timestamptz;

alter table oauth_android_result add column family_origin text;
alter table oauth_android_result add column family_return_path text;
alter table oauth_android_result add column family_source_session uuid;
