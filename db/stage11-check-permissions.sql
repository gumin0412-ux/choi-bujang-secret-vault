-- Read-only. Expect 12 rows with permissions_ok = true. No device or vault data is read.
with roles(role_name) as (values ('public'::name), ('anon'), ('authenticated'), ('service_role')),
device_tables as (
  select oid, relname, relrowsecurity from pg_class
  where oid in ('public.stage11_devices'::regclass, 'public.stage11_used_proofs'::regclass)
),
checks as (
  select t.relname::text as object_name, r.role_name,
    t.relrowsecurity and
    not exists (select 1 from pg_policy where polrelid = t.oid) and
    bool_and(has_column_privilege(r.role_name, t.oid, a.attnum, 'SELECT') =
      (r.role_name = 'service_role' and t.relname = 'stage11_devices')) and
    bool_and(has_column_privilege(r.role_name, t.oid, a.attnum, 'INSERT') =
      (r.role_name = 'service_role' and t.relname = 'stage11_devices'
       and a.attname in ('owner_id', 'identity_scope', 'public_key'))) and
    bool_and(not has_column_privilege(r.role_name, t.oid, a.attnum, 'UPDATE, REFERENCES')) and
    not has_table_privilege(r.role_name, t.oid, 'DELETE, TRUNCATE, TRIGGER') as permissions_ok
  from device_tables t
  join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  cross join roles r
  group by t.oid, t.relname, t.relrowsecurity, r.role_name
  union all
  select 'stage11_consume_proof', role_name,
    has_function_privilege(role_name,
      'public.stage11_consume_proof(uuid,uuid,text,text,uuid,bigint)'::regprocedure,
      'EXECUTE') = (role_name = 'service_role')
  from roles
)
select object_name, role_name, permissions_ok from checks order by object_name, role_name;
