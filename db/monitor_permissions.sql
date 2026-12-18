-- Create a distinct gnp_monitor LOGIN role offline before applying. No raw table access.
GRANT USAGE ON SCHEMA public TO gnp_monitor;
GRANT SELECT ON operations_health TO gnp_monitor;
GRANT SELECT ON governance_health TO gnp_monitor;
GRANT SELECT ON assurance_health TO gnp_monitor;
