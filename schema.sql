-- عمارة العدامة: إعداد قاعدة البيانات في Supabase
-- 1) غيّر كلمات السر الثلاث (CHANGE_ME_...) واسم أخوك قبل ما تشغّل الملف
-- 2) الصق الملف كامل في SQL Editor واضغط Run
-- كلمة سر طويلة أحسن (مثلاً 10 حروف وأرقام أو أكثر)، لأن فيها بيانات المستأجرين.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.adama (
  id int primary key default 1,
  data jsonb not null,
  version bigint not null default 0,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.adama_users (
  id serial primary key,
  name text not null,
  pin_hash text not null,
  role text not null default 'member' check (role in ('member', 'bot'))
);

-- نقفل الجداول: ما أحد يقرأ أو يكتب فيها مباشرة، كل شي يمر عبر الدوال تحت مع كلمة السر
alter table public.adama enable row level security;
alter table public.adama_users enable row level security;
revoke all on public.adama from anon, authenticated;
revoke all on public.adama_users from anon, authenticated;

insert into public.adama (id, data)
values (1, '{"v":1,"units":[],"tenants":[],"contracts":[],"schedule":[],"payments":[],"expenses":[],"account":[]}'::jsonb)
on conflict (id) do nothing;

-- المستخدمين: كل واحد له كلمة سر، والترحيب يطلع باسمه
-- (التنبيهات = كلمة سر للتنبيهات اليومية من GitHub، تقرأ بس وما تعدّل)
insert into public.adama_users (name, pin_hash, role)
select * from (values
  ('أحمد',     extensions.crypt('CHANGE_ME_AHMAD',   extensions.gen_salt('bf')), 'member'),
  ('اسم أخوك', extensions.crypt('CHANGE_ME_BROTHER', extensions.gen_salt('bf')), 'member'),
  ('التنبيهات', extensions.crypt('CHANGE_ME_BOT',     extensions.gen_salt('bf')), 'bot')
) as v(name, pin_hash, role)
where not exists (select 1 from public.adama_users);

create or replace function public.adama_who(p_pin text)
returns public.adama_users
language plpgsql
security definer
set search_path = public, extensions
as $$
declare u public.adama_users%rowtype;
begin
  select * into u from public.adama_users
  where pin_hash = extensions.crypt(p_pin, pin_hash)
  limit 1;
  if not found then
    perform pg_sleep(1);
    raise exception 'bad_pin';
  end if;
  return u;
end $$;

create or replace function public.adama_get(p_pin text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare u public.adama_users%rowtype; r public.adama%rowtype;
begin
  u := public.adama_who(p_pin);
  select * into r from public.adama where id = 1;
  return json_build_object('data', r.data, 'version', r.version, 'user', u.name, 'role', u.role,
                           'updated_at', r.updated_at, 'updated_by', r.updated_by);
end $$;

create or replace function public.adama_save(p_pin text, p_data jsonb, p_version bigint)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare u public.adama_users%rowtype; r public.adama%rowtype; v bigint;
begin
  u := public.adama_who(p_pin);
  if u.role <> 'member' then
    raise exception 'read_only';
  end if;
  select * into r from public.adama where id = 1 for update;
  if r.version <> p_version then
    return json_build_object('conflict', true, 'data', r.data, 'version', r.version);
  end if;
  update public.adama set data = p_data, version = version + 1, updated_at = now(), updated_by = u.name
  where id = 1 returning version into v;
  return json_build_object('ok', true, 'version', v);
end $$;

revoke all on function public.adama_who(text) from public, anon, authenticated;
revoke all on function public.adama_get(text) from public;
revoke all on function public.adama_save(text, jsonb, bigint) from public;
grant execute on function public.adama_get(text) to anon, authenticated;
grant execute on function public.adama_save(text, jsonb, bigint) to anon, authenticated;

-- لتغيير كلمة سر أو اسم بعدين:
-- update public.adama_users set pin_hash = extensions.crypt('كلمة_السر_الجديدة', extensions.gen_salt('bf')) where name = 'أحمد';
-- update public.adama_users set name = 'الاسم الصحيح' where name = 'اسم أخوك';
