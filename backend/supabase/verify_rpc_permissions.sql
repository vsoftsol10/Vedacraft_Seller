-- Verification queries for Seller Portal RPC function permissions.
-- Run in Supabase SQL Editor or psql AFTER applying migration 022.

-- 1. Effective EXECUTE privileges, SECURITY DEFINER flag, and search_path
--    Expected for every row:
--      is_security_definer       = true
--      public_has_execute        = false
--      anon_can_execute          = false
--      authenticated_can_execute = false
--      service_role_can_execute  = true
select
  n.nspname as schema_name,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as identity_args,
  p.prosecdef as is_security_definer,
  p.proconfig as function_config,
  exists (
    select 1
    from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
    where acl.grantee = 0
      and acl.privilege_type = 'EXECUTE'
  ) as public_has_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'authenticate_seller',
    'change_seller_password',
    'reset_seller_password',
    'bulk_update_seller_stock',
    'replace_seller_state_locations'
  )
order by p.proname, identity_args;

-- 2. Explicit ACL entries per function (verifies no stray role grants remain)
--    Expected grantees: only function owner (e.g., postgres) and service_role.
select
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as identity_args,
  case when acl.grantee = 0 then 'PUBLIC' else coalesce(r.rolname, acl.grantee::text) end as grantee,
  acl.privilege_type,
  acl.is_grantable
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
left join pg_roles r on r.oid = acl.grantee
where n.nspname = 'public'
  and p.proname in (
    'authenticate_seller',
    'change_seller_password',
    'reset_seller_password',
    'bulk_update_seller_stock',
    'replace_seller_state_locations'
  )
order by p.proname, identity_args, grantee;

-- 3. Overload sanity check (expected: signature_count = 1 for each function)
select
  p.proname as function_name,
  count(*) as signature_count,
  array_agg(pg_get_function_identity_arguments(p.oid) order by p.oid) as signatures
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'authenticate_seller',
    'change_seller_password',
    'reset_seller_password',
    'bulk_update_seller_stock',
    'replace_seller_state_locations'
  )
group by p.proname
order by p.proname;
