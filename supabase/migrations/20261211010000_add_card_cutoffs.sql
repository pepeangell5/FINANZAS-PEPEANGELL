create table if not exists finance.card_cutoffs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) between 1 and 120),
  cutoff_day smallint not null check (cutoff_day between 1 and 31)
);

create unique index if not exists card_cutoffs_user_name_idx
on finance.card_cutoffs (user_id, lower(name));

alter table finance.card_cutoffs enable row level security;

drop policy if exists "Users can view their card cutoffs" on finance.card_cutoffs;
create policy "Users can view their card cutoffs"
on finance.card_cutoffs for select to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users can register their card cutoffs" on finance.card_cutoffs;
create policy "Users can register their card cutoffs"
on finance.card_cutoffs for insert to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users can update their card cutoffs" on finance.card_cutoffs;
create policy "Users can update their card cutoffs"
on finance.card_cutoffs for update to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update on finance.card_cutoffs to authenticated;
grant select on finance.card_cutoffs to service_role;
