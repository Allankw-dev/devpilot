-- The unprivileged role the API runs as, so PostgreSQL enforces tenant isolation
-- (row-level security; see docs/SECURITY.md). A superuser skips every policy, and the
-- database user the Docker image creates is a superuser.
--
-- Docker runs this once, the first time the database volume is created. To add it to a
-- database that already exists, run it by hand (docs/SELF_HOSTING.md, step 6). It is safe to
-- run more than once. The role has no login of its own: the API logs in as the normal user and
-- switches to this role (DATABASE_ROLE in .env).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'devpilot_app') THEN
    CREATE ROLE devpilot_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;

  -- Tables and sequences that migrations create later are usable by the role too. This applies to
  -- the user running the migrations, whoever that is.
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ' || quote_ident(current_user)
    || ' IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO devpilot_app';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ' || quote_ident(current_user)
    || ' IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO devpilot_app';
  -- Lets the login user switch to the role (SET ROLE).
  EXECUTE 'GRANT devpilot_app TO ' || quote_ident(current_user);
END
$$;

GRANT USAGE ON SCHEMA public TO devpilot_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO devpilot_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO devpilot_app;
