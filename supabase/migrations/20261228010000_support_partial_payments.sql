alter table finance.fixed_expenses
  add column if not exists partial_parent_id uuid references finance.fixed_expenses(id) on delete restrict;

-- Delete the linked expense after its payment row is gone so the foreign key
-- does not attempt to update a row whose deletion is already in progress.
drop trigger if exists delete_linked_expense_from_fixed_expense on finance.fixed_expenses;
create trigger delete_linked_expense_from_fixed_expense
after delete on finance.fixed_expenses
for each row execute function finance.delete_linked_expense_from_fixed_expense();

create index if not exists fixed_expenses_partial_parent_id_idx
  on finance.fixed_expenses(partial_parent_id) where partial_parent_id is not null;

create or replace function finance.register_pending_payment(
  p_payment_id uuid,
  p_amount numeric,
  p_expected_balance numeric,
  p_paid_date date,
  p_payment_method_id uuid
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  payment finance.fixed_expenses%rowtype;
  new_expense_id uuid;
  full_month_amount numeric;
begin
  select * into payment
  from finance.fixed_expenses
  where id = p_payment_id and user_id = auth.uid()
  for update;

  if not found or payment.status <> 'pending' or payment.partial_parent_id is not null
    or payment.amount is distinct from p_expected_balance then
    raise exception 'El saldo cambió. Actualiza la lista e intenta de nuevo.' using errcode = 'PFP01';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > payment.amount
    or p_amount <> round(p_amount, 2) then
    raise exception 'El importe debe ser mayor a cero y no puede superar el saldo pendiente.' using errcode = 'PFP02';
  end if;

  if p_paid_date is null or p_paid_date > current_date then
    raise exception 'Selecciona una fecha de pago válida.' using errcode = 'PFP02';
  end if;

  if not exists (
    select 1 from finance.payment_methods
    where id = p_payment_method_id and user_id = payment.user_id
  ) then
    raise exception 'Selecciona un método de pago válido.' using errcode = 'PFP02';
  end if;

  insert into finance.expenses (
    user_id, category_id, concept, amount, expense_date, note, payment_method_id
  ) values (
    payment.user_id, payment.category_id, payment.concept, p_amount, p_paid_date,
    concat_ws(' | ', nullif(trim(payment.note), ''),
      case when p_amount < payment.amount then 'Abono parcial desde pagos pendientes.'
        else 'Generado desde pagos pendientes.' end),
    p_payment_method_id
  )
  returning id into new_expense_id;

  if p_amount < payment.amount then
    insert into finance.fixed_expenses (
      user_id, category_id, concept, amount, due_date, note, status, paid_at, expense_id, partial_parent_id
    ) values (
      payment.user_id, payment.category_id, payment.concept, p_amount, payment.due_date,
      payment.note, 'paid', p_paid_date, new_expense_id, payment.id
    );

    update finance.fixed_expenses
    set amount = payment.amount - p_amount
    where id = payment.id;

    return 'partial';
  end if;

  update finance.fixed_expenses
  set status = 'paid', paid_at = p_paid_date, expense_id = new_expense_id
  where id = payment.id;

  if payment.is_recurring and not exists (
    select 1 from finance.fixed_expenses where recurring_parent_id = payment.id
  ) then
    select payment.amount + coalesce(sum(amount), 0) into full_month_amount
    from finance.fixed_expenses
    where partial_parent_id = payment.id and user_id = payment.user_id;

    insert into finance.fixed_expenses (
      user_id, category_id, concept, amount, due_date, note, is_recurring, recurring_parent_id
    ) values (
      payment.user_id, payment.category_id, payment.concept, full_month_amount,
      (payment.due_date + interval '1 month')::date, payment.note, true, payment.id
    );

    return 'paid_recurring';
  end if;

  return 'paid';
end;
$$;

revoke all on function finance.register_pending_payment(uuid, numeric, numeric, date, uuid) from public, anon;
grant execute on function finance.register_pending_payment(uuid, numeric, numeric, date, uuid) to authenticated;

create or replace function finance.restore_balance_after_partial_payment_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update finance.fixed_expenses
  set amount = amount + old.amount
  where id = old.partial_parent_id and user_id = old.user_id and status = 'pending';

  if not found and exists (
    select 1 from finance.fixed_expenses where id = old.partial_parent_id and user_id = old.user_id
  ) then
    raise exception 'Reabre el pago liquidado antes de eliminar uno de sus abonos.' using errcode = 'PFP03';
  end if;

  return old;
end;
$$;

drop trigger if exists restore_balance_after_partial_payment_delete on finance.fixed_expenses;
create trigger restore_balance_after_partial_payment_delete
after delete on finance.fixed_expenses
for each row when (old.partial_parent_id is not null)
execute function finance.restore_balance_after_partial_payment_delete();

create or replace function finance.protect_partial_payment_amount()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1 from finance.fixed_expenses
    where expense_id = old.id and user_id = old.user_id and partial_parent_id is not null
  ) then
    raise exception 'Para cambiar el importe de un abono, elimínalo y vuelve a registrarlo desde Pendientes.'
      using errcode = 'PFP04';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_partial_payment_amount on finance.expenses;
create trigger protect_partial_payment_amount
before update of amount on finance.expenses
for each row when (old.amount is distinct from new.amount)
execute function finance.protect_partial_payment_amount();
