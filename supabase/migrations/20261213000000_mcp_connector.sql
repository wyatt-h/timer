begin;

-- ---------------------------------------------------------------------------
-- MCP connector
-- ---------------------------------------------------------------------------
--
-- A connector (Claude, or any MCP client) is an OAuth client of this site. When
-- someone adds it, the Connect page creates a *connection*: a lasting identity
-- that holds access to zero or more events. Access to an event is still proved
-- the only way this site knows how, with its login name and password, either on
-- the Connect page or through the connector's sign_in / create_event tools.
--
-- Each event a connection holds is backed by an ordinary `event_sessions` row,
-- so every rule a browser session follows applies unchanged: it slides forward
-- on use, lapses after 30 idle days, and is retired by a password change. The
-- grant row references the session with `on delete cascade`, so when a password
-- change deletes every session the connector loses the event too.
--
-- Only digests are stored, never a raw access token, refresh token, OAuth code
-- or session token. None of these tables is reachable by `anon` or
-- `authenticated`; the route handlers reach them through the functions below.

-- Dynamic client registration (RFC 7591). Public clients only: PKCE is required
-- and no client secret is ever issued.
create table public.mcp_oauth_clients (
  id uuid primary key default gen_random_uuid(),
  client_name text not null default 'MCP client' check (char_length(client_name) between 1 and 200),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now()
);

create table public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.mcp_oauth_clients(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create index mcp_connections_client_id_idx on public.mcp_connections(client_id);

-- Single-use authorization codes, ten minutes at most.
create table public.mcp_auth_codes (
  code_hash text primary key check (char_length(code_hash) = 64),
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  client_id uuid not null references public.mcp_oauth_clients(id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null check (char_length(code_challenge) between 43 and 128),
  expires_at timestamptz not null
);

create table public.mcp_tokens (
  token_hash text primary key check (char_length(token_hash) = 64),
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  expires_at timestamptz not null
);

create index mcp_tokens_connection_id_idx on public.mcp_tokens(connection_id);
create index mcp_tokens_expires_at_idx on public.mcp_tokens(expires_at);

create table public.mcp_event_grants (
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  session_token_hash text not null unique
    references public.event_sessions(token_hash) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (connection_id, event_id)
);

create index mcp_event_grants_event_id_idx on public.mcp_event_grants(event_id);

alter table public.mcp_oauth_clients enable row level security;
alter table public.mcp_connections enable row level security;
alter table public.mcp_auth_codes enable row level security;
alter table public.mcp_tokens enable row level security;
alter table public.mcp_event_grants enable row level security;

revoke all on table public.mcp_oauth_clients from anon, authenticated;
revoke all on table public.mcp_connections from anon, authenticated;
revoke all on table public.mcp_auth_codes from anon, authenticated;
revoke all on table public.mcp_tokens from anon, authenticated;
revoke all on table public.mcp_event_grants from anon, authenticated;

grant select, insert, update, delete on table public.mcp_oauth_clients to service_role;
grant select, insert, update, delete on table public.mcp_connections to service_role;
grant select, insert, update, delete on table public.mcp_auth_codes to service_role;
grant select, insert, update, delete on table public.mcp_tokens to service_role;
grant select, insert, update, delete on table public.mcp_event_grants to service_role;

-- Public client registration is rate limited like event creation, and the
-- login-name check gets a budget of its own.
alter table public.event_auth_attempts
  drop constraint event_auth_attempts_scope_check;
alter table public.event_auth_attempts
  add constraint event_auth_attempts_scope_check
  check (scope in ('login', 'create', 'invite', 'register', 'name_check'));

-- ---------------------------------------------------------------------------
-- OAuth
-- ---------------------------------------------------------------------------

create or replace function public.mcp_register_client(
  p_client_name text,
  p_redirect_uris text[]
)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.mcp_oauth_clients (client_name, redirect_uris)
  values (coalesce(nullif(left(p_client_name, 200), ''), 'MCP client'), p_redirect_uris)
  returning id;
$$;

create or replace function public.mcp_get_client(p_client_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'clientId', id,
    'clientName', client_name,
    'redirectUris', to_jsonb(redirect_uris)
  )
  from public.mcp_oauth_clients
  where id = p_client_id;
$$;

-- Creates the connection and its authorization code together.
create or replace function public.mcp_create_connection(
  p_client_id uuid,
  p_redirect_uri text,
  p_code_hash text,
  p_code_challenge text,
  p_code_ttl_seconds integer
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_connection_id uuid;
begin
  if not exists (
    select 1 from public.mcp_oauth_clients
    where id = p_client_id and p_redirect_uri = any(redirect_uris)
  ) then
    return null;
  end if;

  delete from public.mcp_auth_codes where expires_at < now();

  insert into public.mcp_connections (client_id)
  values (p_client_id)
  returning id into v_connection_id;

  insert into public.mcp_auth_codes (
    code_hash, connection_id, client_id, redirect_uri, code_challenge, expires_at
  )
  values (
    p_code_hash, v_connection_id, p_client_id, p_redirect_uri, p_code_challenge,
    now() + make_interval(secs => p_code_ttl_seconds)
  );

  return v_connection_id;
end;
$$;

-- Consumes a code: it is deleted whether or not the caller's PKCE check then
-- passes, so a code can never be tried twice.
create or replace function public.mcp_consume_code(
  p_code_hash text,
  p_client_id uuid,
  p_redirect_uri text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code public.mcp_auth_codes%rowtype;
begin
  delete from public.mcp_auth_codes
  where code_hash = p_code_hash
  returning * into v_code;

  if v_code.code_hash is null
    or v_code.expires_at < now()
    or v_code.client_id <> p_client_id
    or v_code.redirect_uri <> p_redirect_uri then
    return jsonb_build_object('status', 'invalid');
  end if;

  return jsonb_build_object(
    'status', 'valid',
    'connectionId', v_code.connection_id,
    'codeChallenge', v_code.code_challenge
  );
end;
$$;

create or replace function public.mcp_issue_tokens(
  p_connection_id uuid,
  p_access_hash text,
  p_access_ttl_seconds integer,
  p_refresh_hash text,
  p_refresh_ttl_seconds integer
)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.mcp_tokens where expires_at < now();
  insert into public.mcp_tokens (token_hash, connection_id, kind, expires_at)
  values
    (p_access_hash, p_connection_id, 'access', now() + make_interval(secs => p_access_ttl_seconds)),
    (p_refresh_hash, p_connection_id, 'refresh', now() + make_interval(secs => p_refresh_ttl_seconds));
$$;

-- A refresh token is rotated: the old one is deleted in the same commit that
-- issues the new pair, and the connection it belonged to is returned.
create or replace function public.mcp_refresh_tokens(
  p_refresh_hash text,
  p_client_id uuid,
  p_new_access_hash text,
  p_access_ttl_seconds integer,
  p_new_refresh_hash text,
  p_refresh_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_connection_id uuid;
begin
  delete from public.mcp_tokens t
  using public.mcp_connections c
  where t.token_hash = p_refresh_hash
    and t.kind = 'refresh'
    and t.expires_at > now()
    and c.id = t.connection_id
    and c.client_id = p_client_id
  returning t.connection_id into v_connection_id;

  if v_connection_id is null then
    return jsonb_build_object('status', 'invalid');
  end if;

  perform public.mcp_issue_tokens(
    v_connection_id, p_new_access_hash, p_access_ttl_seconds,
    p_new_refresh_hash, p_refresh_ttl_seconds
  );
  return jsonb_build_object('status', 'valid', 'connectionId', v_connection_id);
end;
$$;

create or replace function public.mcp_touch_access_token(p_access_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_connection_id uuid;
begin
  select connection_id into v_connection_id
  from public.mcp_tokens
  where token_hash = p_access_hash and kind = 'access' and expires_at > now();

  if v_connection_id is not null then
    update public.mcp_connections set last_used_at = now() where id = v_connection_id;
  end if;
  return v_connection_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Event access held by a connection
-- ---------------------------------------------------------------------------

-- Attaches an event after its password has been verified in Node. Replaces any
-- earlier grant for the same event, so signing in again just refreshes it.
create or replace function public.mcp_grant_event(
  p_connection_id uuid,
  p_event_id uuid,
  p_password_version integer,
  p_session_token_hash text,
  p_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_hash text;
begin
  if not exists (select 1 from public.mcp_connections where id = p_connection_id) then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not exists (
    select 1 from public.event_access
    where event_id = p_event_id and password_version = p_password_version
  ) then
    return jsonb_build_object('status', 'version_mismatch');
  end if;

  select session_token_hash into v_old_hash
  from public.mcp_event_grants
  where connection_id = p_connection_id and event_id = p_event_id;
  if v_old_hash is not null then
    delete from public.event_sessions where token_hash = v_old_hash;
  end if;

  perform public.issue_event_session(
    p_event_id, p_session_token_hash, p_password_version, p_ttl_seconds
  );
  insert into public.mcp_event_grants (connection_id, event_id, session_token_hash)
  values (p_connection_id, p_event_id, p_session_token_hash);

  return jsonb_build_object('status', 'granted');
end;
$$;

-- Creates an event and attaches it to the connection in one commit.
create or replace function public.mcp_create_event(
  p_connection_id uuid,
  p_event jsonb,
  p_login_name text,
  p_password_hash text,
  p_session_token_hash text,
  p_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not exists (select 1 from public.mcp_connections where id = p_connection_id) then
    return jsonb_build_object('status', 'invalid');
  end if;

  v_result := public.create_controller_event(
    p_event, p_login_name, p_password_hash, p_session_token_hash, p_ttl_seconds
  );
  if v_result->>'status' = 'created' then
    insert into public.mcp_event_grants (connection_id, event_id, session_token_hash)
    values (
      p_connection_id,
      (v_result->'payload'->'event'->>'id')::uuid,
      p_session_token_hash
    );
  end if;
  return v_result;
end;
$$;

-- Changes the password (which retires every session, the connector's own
-- included) and re-attaches the event with the replacement session, in one
-- commit.
create or replace function public.mcp_change_password(
  p_connection_id uuid,
  p_event_id uuid,
  p_expected_version integer,
  p_password_hash text,
  p_session_token_hash text,
  p_ttl_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  v_result := public.change_controller_password(
    p_event_id, p_expected_version, p_password_hash, p_session_token_hash, p_ttl_seconds
  );
  if v_result->>'status' = 'changed' then
    insert into public.mcp_event_grants (connection_id, event_id, session_token_hash)
    values (p_connection_id, p_event_id, p_session_token_hash);
  end if;
  return v_result;
end;
$$;

-- Proves the connection may act on this event, sliding the session forward
-- exactly as a browser request does.
create or replace function public.mcp_touch_event(
  p_connection_id uuid,
  p_event_id uuid,
  p_ttl_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
  v_result jsonb;
begin
  select session_token_hash into v_hash
  from public.mcp_event_grants
  where connection_id = p_connection_id and event_id = p_event_id;
  if v_hash is null then
    return false;
  end if;

  v_result := public.touch_event_session(v_hash, p_ttl_seconds);
  return v_result->>'status' = 'valid' and (v_result->>'eventId')::uuid = p_event_id;
end;
$$;

-- The events a connection currently holds. Expired or retired sessions have
-- already taken their grant rows with them through the cascade.
create or replace function public.mcp_connection_events(p_connection_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.event_sessions s
  using public.mcp_event_grants g, public.event_access a
  where g.connection_id = p_connection_id
    and s.token_hash = g.session_token_hash
    and a.event_id = s.event_id
    and (s.expires_at < now() or s.password_version <> a.password_version);

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'eventId', e.id,
      'name', e.name,
      'date', e.event_date,
      'status', e.status,
      'loginName', a.login_name
    ) order by e.event_date desc, e.name)
    from public.mcp_event_grants g
    join public.events e on e.id = g.event_id
    join public.event_access a on a.event_id = e.id
    where g.connection_id = p_connection_id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.mcp_revoke_event(p_connection_id uuid, p_event_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
begin
  select session_token_hash into v_hash
  from public.mcp_event_grants
  where connection_id = p_connection_id and event_id = p_event_id;
  if v_hash is null then
    return false;
  end if;
  delete from public.event_sessions where token_hash = v_hash;
  return true;
end;
$$;

do $$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.mcp_register_client(text, text[])',
    'public.mcp_get_client(uuid)',
    'public.mcp_create_connection(uuid, text, text, text, integer)',
    'public.mcp_consume_code(text, uuid, text)',
    'public.mcp_issue_tokens(uuid, text, integer, text, integer)',
    'public.mcp_refresh_tokens(text, uuid, text, integer, text, integer)',
    'public.mcp_touch_access_token(text)',
    'public.mcp_grant_event(uuid, uuid, integer, text, integer)',
    'public.mcp_create_event(uuid, jsonb, text, text, text, integer)',
    'public.mcp_change_password(uuid, uuid, integer, text, text, integer)',
    'public.mcp_touch_event(uuid, uuid, integer)',
    'public.mcp_connection_events(uuid)',
    'public.mcp_revoke_event(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', v_signature);
    execute format('grant execute on function %s to service_role', v_signature);
  end loop;
end;
$$;

commit;
