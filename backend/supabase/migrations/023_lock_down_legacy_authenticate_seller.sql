-- Migration 023: Lock down legacy authenticate_seller(text, text) overload
--
-- Verification Query 1 revealed a legacy 2-argument overload in live DB:
--   public.authenticate_seller(p_seller_id text, p_password text)
-- with anon_can_execute = true and authenticated_can_execute = true.
--
-- Guarded with to_regprocedure(...) so this migration is safe on both
-- existing databases (that have the legacy overload) and fresh databases
-- created solely from migrations 000..022.

do $$
begin
  if to_regprocedure('public.authenticate_seller(text, text)') is not null then
    revoke execute on function public.authenticate_seller(text, text) from public, anon, authenticated;
    grant execute on function public.authenticate_seller(text, text) to service_role;
  end if;
end;
$$;

notify pgrst, 'reload schema';
