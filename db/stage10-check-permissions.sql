-- Supabase SQL Editor. Read only catalog metadata for the two vault tables.
with roles(role_name) as (
  values ('public'::name), ('anon'), ('authenticated'), ('service_role')
)
select c.relname as table_name, r.role_name, c.relrowsecurity as rls_enabled,
       bool_and(has_column_privilege(r.role_name, c.oid, a.attnum, 'SELECT')
                = (r.role_name = 'service_role')) as select_ok,
       bool_and(has_column_privilege(r.role_name, c.oid, a.attnum, 'INSERT')
                = (r.role_name = 'service_role' and c.relname = 'notes')) as insert_ok,
       bool_and(has_column_privilege(r.role_name, c.oid, a.attnum, 'UPDATE')
                = (r.role_name = 'service_role'
                   and (c.relname = 'notes' or a.attname in ('title', 'body')))) as update_ok,
       (has_table_privilege(r.role_name, c.oid, 'DELETE')
        = (r.role_name = 'service_role' and c.relname = 'notes')) as delete_ok
from pg_class c
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
cross join roles r
where c.oid in ('public.notes'::regclass, 'public.announcements'::regclass)
group by c.oid, c.relname, c.relrowsecurity, r.role_name
order by c.relname, r.role_name;
