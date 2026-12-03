-- Migration 022: Lock down Seller Portal Supabase RPC function permissions
--
-- Audit findings:
--   Migrations 003, 013_1, 018, and 021 revoked privileges only from PUBLIC,
--   leaving Supabase default EXECUTE grants to `anon` and `authenticated` intact.
--   Migration 006 already revoked from PUBLIC, anon, and authenticated; it is
--   re-asserted here so all five sensitive SECURITY DEFINER RPCs have uniform
--   least-privilege permissions.
--
-- Scope:
--   - Preserves SECURITY DEFINER, search_path, and all function bodies/logic.
--   - Restricts EXECUTE solely to service_role (and owner/superuser roles).
--   - Explicitly revokes EXECUTE from PUBLIC, anon, and authenticated.

revoke execute on function public.authenticate_seller(text, text, text) from public, anon, authenticated;
grant execute on function public.authenticate_seller(text, text, text) to service_role;

revoke execute on function public.change_seller_password(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.change_seller_password(uuid, text, text, text) to service_role;

revoke execute on function public.reset_seller_password(text, text, text) from public, anon, authenticated;
grant execute on function public.reset_seller_password(text, text, text) to service_role;

revoke execute on function public.bulk_update_seller_stock(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.bulk_update_seller_stock(uuid, jsonb) to service_role;

revoke execute on function public.replace_seller_state_locations(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.replace_seller_state_locations(uuid, text, text[]) to service_role;

notify pgrst, 'reload schema';
