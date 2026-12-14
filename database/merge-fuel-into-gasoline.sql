-- Replace null with your user ID as a quoted UUID before running.
-- Back up your database first. This changes category names and budget rows only.
begin;

do $$
declare
    v_user_id uuid := 7f5c3786-1696-4078-a0fd-a301af291c2c;
    v_keep_row tid;
    v_limit numeric;
begin
    if v_user_id is null or not exists (select 1 from auth.users where id = v_user_id) then
        raise exception 'Set v_user_id to an existing user ID before running this update.';
    end if;

    perform 1 from public.budget_categories
    where user_id = v_user_id and lower(btrim(category_name)) in ('fuel', 'gasoline')
    for update;

    if exists (
        select 1 from public.budget_categories
        where user_id = v_user_id and lower(btrim(category_name)) = 'fuel'
    ) then
        -- Some installations do not have a budget category ID.
        select ctid into v_keep_row
        from public.budget_categories
        where user_id = v_user_id and lower(btrim(category_name)) in ('fuel', 'gasoline')
        order by case when lower(btrim(category_name)) = 'gasoline' then 0 else 1 end, ctid
        limit 1;

        select sum(greatest(coalesce(monthly_budget, 0), 0)) into v_limit
        from public.budget_categories
        where user_id = v_user_id and lower(btrim(category_name)) in ('fuel', 'gasoline');

        delete from public.budget_categories
        where user_id = v_user_id and lower(btrim(category_name)) in ('fuel', 'gasoline')
          and ctid <> v_keep_row;

        update public.budget_categories
        set category_name = 'Gasoline', monthly_budget = v_limit
        where user_id = v_user_id and ctid = v_keep_row;
    end if;

    update public.money_transactions
    set category = 'Gasoline'
    where user_id = v_user_id and lower(btrim(category)) = 'fuel';
end $$;

commit;
