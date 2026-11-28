-- Public lineage card link (owner's note 2026-11-24): the card's QR code opens without sign-in.
-- A verified relative who shares a card gets one random token per person; the public view recomputes the card
-- every time, so an unconfirmed or disputed link, a block or a lost relation closes it again. Additive only.
create table lineage_card_link (
  token text primary key check (token ~ '^[A-Za-z0-9_-]{22}$'),
  person_id uuid not null references person (id),
  created_by uuid not null references account (id),
  created_at timestamptz not null default now(),
  unique (person_id, created_by)
);
