-- Privileges for the role that serves the admin key API, and nothing more.
--
-- `POST /v1/admin/keys` with a target `workspace_id` (the platform mint the
-- gateway uses) does two things in one transaction: it creates the target row in
-- `workspaces`, which is under FORCE ROW LEVEL SECURITY, and it inserts the key
-- into `loopscale_api_keys`, which carries no row level security. Until now that
-- path ran on whatever connection the request pool used, and the suite proved it
-- only as a superuser (#197). `loopmem_admin` gives it a role of its own, so the
-- connection that can mint credentials is not also the one that serves memory
-- reads and writes.
--
-- WHAT THE ROLE RECEIVES, statement by statement of the admin API:
--   * `loopscale_api_keys`: SELECT, INSERT, UPDATE. The caller lookup, the mint,
--     list, lineage, rotate (insert + expiry update) and revoke (sets
--     `revoked_at`). No DELETE: a key is revoked, never removed.
--   * `workspaces`: INSERT, and SELECT of the `id` column alone. The mint
--     provisions the target with `INSERT ... ON CONFLICT (id) DO NOTHING` after
--     setting `app.workspace_id` to that target, so the self-isolation policy of
--     0029 admits the row. A conflict target needs SELECT on the columns it names
--     (without it the insert fails with `permission denied for table workspaces`),
--     and the policy still limits that SELECT to the workspace in the context. No
--     UPDATE or DELETE: removing a tenant is not an admin-key operation.
--   * `workspace_users`: SELECT. The mint reads the caller's role and the bound
--     member's role, each under that workspace's context, for the anti-escalation
--     guard. The 0029 policy still limits every read to one workspace.
--   * `admin_config`: SELECT and UPDATE of the two bootstrap columns, the same
--     grant 0034 gives the application role for the same bootstrap flow.
--
-- WHAT IT DOES NOT RECEIVE, on purpose: any privilege on memories, entities,
-- history, messages, traces or any other tenant data. Setting `app.workspace_id`
-- does not help it read them; the statement fails on the table privilege before a
-- policy is consulted. No sequence grants either: none of the four tables above
-- draws from one. No named cross-workspace policy and no BYPASSRLS.
--
-- Like 0030, 0032 and 0034, the role is provisioned by the operator (dev/roles.sql
-- locally, the deployment elsewhere) and this migration only grants, and only when
-- the role exists. Create the role before migrating, or migrate again afterwards.
--
-- @see 0029_rls_fail_closed.sql: the policies this role stays subject to
-- @see 0034_app_role_bootstrap_grants.sql: the admin_config grant it mirrors
-- @see packages/api/src/server/handlers/admin-keys.ts: the statements granted here

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loopmem_admin') THEN
        RAISE NOTICE 'loopmem_admin absent: no grants issued. The admin key API keeps running on the request connection.';
        RETURN;
    END IF;

    EXECUTE 'GRANT USAGE ON SCHEMA public TO loopmem_admin';

    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'loopscale_api_keys') THEN
        EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.loopscale_api_keys TO loopmem_admin';
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'workspaces') THEN
        EXECUTE 'GRANT INSERT ON public.workspaces TO loopmem_admin';
        EXECUTE 'GRANT SELECT (id) ON public.workspaces TO loopmem_admin';
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'workspace_users') THEN
        EXECUTE 'GRANT SELECT ON public.workspace_users TO loopmem_admin';
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'admin_config') THEN
        EXECUTE 'GRANT SELECT ON public.admin_config TO loopmem_admin';
        EXECUTE 'GRANT UPDATE (bootstrap_consumed, consumed_at) ON public.admin_config TO loopmem_admin';
    END IF;
END $$;
