-- Only a successful operations run updates the heartbeat. Timing and severity
-- are maintained by the deployment owner. Monitor credentials remain read-only.
CREATE TABLE operations_heartbeat (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 completed_at timestamptz,
 stale_after interval NOT NULL DEFAULT interval '5 minutes'
   CHECK (stale_after BETWEEN interval '1 minute' AND interval '1 day')
);
INSERT INTO operations_heartbeat DEFAULT VALUES;
CREATE VIEW worker_health AS SELECT
 (completed_at IS NULL OR completed_at < now()-stale_after) AS operations_stale
 FROM operations_heartbeat;
CREATE FUNCTION complete_operations_run() RETURNS void LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
 UPDATE public.operations_heartbeat SET completed_at=clock_timestamp() WHERE id;
$$;
REVOKE ALL ON FUNCTION complete_operations_run() FROM PUBLIC;

CREATE TABLE monitor_rules (
 metric text PRIMARY KEY CHECK(metric ~ '^[a-z][a-z_]{1,62}$'),
 severity text NOT NULL CHECK (severity IN ('warning','critical')),
 threshold integer NOT NULL DEFAULT 1 CHECK (threshold>0)
);
INSERT INTO monitor_rules(metric,severity) VALUES
 ('ledger_mismatches','critical'), ('integrity_exceptions','critical'),
 ('incidents_overdue','critical'), ('operations_stale','critical'),
 ('reconciliation_stale','critical'), ('mail_overdue','warning'),
 ('newsletters_overdue','warning'), ('support_escalations_pending','warning'),
 ('support_escalations_unrouted','warning'), ('overdue_or_legacy_orders','warning'),
 ('privacy_overdue','warning'), ('authentication_activity_signals','warning');

-- The nested review functions in assurance_health read protected policy rows.
-- Expose exactly the aggregate result to the isolated monitor.
CREATE FUNCTION monitor_assurance() RETURNS SETOF public.assurance_health
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT * FROM public.assurance_health;
$$;
REVOKE ALL ON FUNCTION monitor_assurance() FROM PUBLIC;
