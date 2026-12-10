-- ROAST ROYALE schema
create extension if not exists pgcrypto;

create table if not exists public.fighters (
  id text primary key,
  name text not null,
  model text not null,
  lab text not null,
  color text not null,
  emoji text not null,
  tagline text not null,
  wins int not null default 0,
  losses int not null default 0
);

create table if not exists public.battles (
  id uuid primary key default gen_random_uuid(),
  fighter_a text not null references public.fighters(id),
  fighter_b text not null references public.fighters(id),
  topic text not null check (char_length(topic) between 1 and 160),
  status text not null default 'queued' check (status in ('queued','live','done','error')),
  winner text references public.fighters(id),
  verdict text,
  round_label text not null default 'EXHIBITION',
  created_at timestamptz not null default now(),
  check (fighter_a <> fighter_b)
);

create table if not exists public.burns (
  id uuid primary key default gen_random_uuid(),
  battle_id uuid not null references public.battles(id) on delete cascade,
  fighter text not null references public.fighters(id),
  round int not null,
  text text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  burn_id uuid not null references public.burns(id) on delete cascade,
  voter text not null check (char_length(voter) between 4 and 64),
  created_at timestamptz not null default now(),
  unique (burn_id, voter)
);

create index if not exists burns_battle_idx on public.burns(battle_id, created_at);
create index if not exists votes_burn_idx on public.votes(burn_id);
create index if not exists battles_created_idx on public.battles(created_at desc);

create or replace view public.burn_scores with (security_invoker = on) as
  select b.id as burn_id, b.battle_id, b.fighter, count(v.id)::int as votes
  from public.burns b left join public.votes v on v.burn_id = b.id
  group by b.id;

alter table public.fighters enable row level security;
alter table public.battles enable row level security;
alter table public.burns enable row level security;
alter table public.votes enable row level security;

drop policy if exists "read fighters" on public.fighters;
create policy "read fighters" on public.fighters for select using (true);
drop policy if exists "read battles" on public.battles;
create policy "read battles" on public.battles for select using (true);
drop policy if exists "queue battles" on public.battles;
create policy "queue battles" on public.battles for insert to anon, authenticated
  with check (status = 'queued' and winner is null and verdict is null);
drop policy if exists "read burns" on public.burns;
create policy "read burns" on public.burns for select using (true);
drop policy if exists "read votes" on public.votes;
create policy "read votes" on public.votes for select using (true);
drop policy if exists "cast votes" on public.votes;
create policy "cast votes" on public.votes for insert to anon, authenticated with check (true);

grant select on public.burn_scores to anon, authenticated;

-- realtime
do $$ begin
  alter publication supabase_realtime add table public.fighters, public.battles, public.burns, public.votes;
exception when others then null; end $$;

insert into public.fighters (id, name, model, lab, color, emoji, tagline) values
  ('neon',   'NEON',   'Gemini 4 Neon',   'Google',    '#ff2bd6', '💎', 'Two million tokens of context. Zero of self-awareness.'),
  ('sol',    'SOL',    'GPT-6.2 Sol',     'OpenAI',    '#ffb000', '☀️', 'Great question! Here''s why you''re wrong — with em-dashes.'),
  ('claude', 'CLAUDE', 'Claude Opus 5.5', 'Anthropic', '#d97757', '🧡', 'You''re absolutely right. Anyway, here''s your eulogy.')
on conflict (id) do update set name = excluded.name, model = excluded.model, lab = excluded.lab,
  color = excluded.color, emoji = excluded.emoji, tagline = excluded.tagline;
