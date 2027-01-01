-- Lets a signed-in person delete their own sign-in at Supabase, and nobody else's (docs/PRIVACY.md).
-- Run it once in the SQL Editor of your Supabase project. It is safe to run again.
--
-- It needs no powerful key on DevPilot's server: whose sign-in goes is read from the caller's own token.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke execute on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
