-- Create a distinct gnp_monitor LOGIN role offline before applying. No raw table access.
GRANT USAGE ON SCHEMA public TO gnp_monitor;
GRANT SELECT ON operations_health TO gnp_monitor;
GRANT SELECT ON governance_health TO gnp_monitor;
REVOKE SELECT ON assurance_health FROM gnp_monitor;
GRANT EXECUTE ON FUNCTION monitor_assurance() TO gnp_monitor;
GRANT SELECT ON worker_health,monitor_rules TO gnp_monitor;
