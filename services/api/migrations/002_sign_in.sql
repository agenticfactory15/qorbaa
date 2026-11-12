-- 002: sign-in after family verification (D-080, D-084, D-088, ADR-0021, DATA-MODEL §2.1).
-- Signing in never verifies lineage (D-051): these tables only say how an already verified account opens a session.

-- One row per way of signing in. MVP v3 enables 'google' and 'password'; the other kinds are designed in, not enabled.
-- Google: only the subject id (sub) is stored. Password: the email address and an Argon2id hash.
create table credential (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  kind text not null check (kind in ('google', 'apple', 'password', 'passkey', 'phone', 'whatsapp_phone')),
  provider_subject text,
  email text,
  email_verified_at timestamptz,
  password_hash text,
  verified_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind <> 'password' or (email is not null and password_hash is not null)),
  check (kind not in ('google', 'apple') or provider_subject is not null)
);
-- One active credential of each kind per account; a provider subject or an email belongs to one account only.
create unique index credential_one_per_kind on credential (account_id, kind) where revoked_at is null;
create unique index credential_subject on credential (kind, provider_subject) where provider_subject is not null and revoked_at is null;
create unique index credential_email on credential (lower(email)) where kind = 'password' and revoked_at is null;

-- Email links: verify the address (3 days) or reset the password (1 hour). Single use; only the hash is stored.
create table email_token (
  id uuid primary key default gen_random_uuid(),
  credential_id uuid not null references credential (id),
  purpose text not null check (purpose in ('verify', 'reset')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Google sign-in in progress (OpenID Connect, authorization code with PKCE). Lives ten minutes, deleted on use.
create table oauth_flow (
  state_hash text primary key,
  provider text not null check (provider in ('google')),
  mode text not null check (mode in ('link', 'signin')),
  account_id uuid references account (id),
  nonce text not null,
  code_verifier text not null,
  expires_at timestamptz not null
);

-- Rate limits for sign-in, reset and verification mails. Keys are hashed (no email address or IP stored in clear).
create table rate_event (
  bucket text not null,
  key_hash text not null,
  at timestamptz not null default now()
);
create index rate_event_lookup on rate_event (bucket, key_hash, at);
