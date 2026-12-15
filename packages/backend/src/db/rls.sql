-- Row-Level Security policies (spec §16.1), a second line of defence behind
-- application-level workspace scoping. These policies key off the session GUC
-- `app.workspace_id`, which the app sets per transaction via withWorkspace().
--
-- They only take effect when the app connects as a NON-owner role (the table
-- owner bypasses RLS unless FORCE is set). In the default dev setup the app
-- connects as the table owner, so these are inert until a restricted role is
-- configured. Enabling them does not change behaviour for the owner role.
--
-- This file is applied idempotently by the migrate entrypoint after Drizzle
-- migrations. Guards make re-runs safe.

DO $$
DECLARE
  t text;
  ws_tables text[] := ARRAY[
    'settings','widget_keys','secrets','provider_profiles','tools',
    'sessions','documents','chunks','collections','ingestion_jobs',
    'utility_ai_runs','leads','test_cases','workspace_members','audit_log'
  ];
BEGIN
  FOREACH t IN ARRAY ws_tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = t) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS ws_isolation ON %I', t);
      IF t = 'workspace_members' OR t = 'audit_log' THEN
        -- workspace_id column present but may be null (audit); scope when set.
        EXECUTE format($f$
          CREATE POLICY ws_isolation ON %I
          USING (
            current_setting('app.workspace_id', true) IS NULL
            OR workspace_id IS NULL
            OR workspace_id = current_setting('app.workspace_id', true)
          )
        $f$, t);
      ELSE
        EXECUTE format($f$
          CREATE POLICY ws_isolation ON %I
          USING (
            current_setting('app.workspace_id', true) IS NULL
            OR workspace_id = current_setting('app.workspace_id', true)
          )
        $f$, t);
      END IF;
    END IF;
  END LOOP;
END $$;
