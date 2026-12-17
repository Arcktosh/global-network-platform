-- Run as the migration owner AFTER creating the separate LOGIN role gnp_runtime.
-- Never use a superuser / table owner as the HTTP service database identity.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO gnp_runtime;
GRANT SELECT ON users,sessions,verification_requirements,rejection_reasons,uploads,tickets,threads,messages,newsletters,alerts,audit_log,settings,assets,accounts,journal,deposit_addresses,merchants,products,orders,commands,provider_events,confirmed_deposits TO gnp_runtime;
GRANT INSERT ON users,sessions,verification_requirements,rejection_reasons,uploads,tickets,threads,messages,newsletters,alerts,audit_log,journal,deposit_addresses,orders,commands,provider_events,confirmed_deposits TO gnp_runtime;
GRANT INSERT(user_id,asset_id,kind) ON accounts TO gnp_runtime;
GRANT UPDATE(name,phone,country,newsletter,mfa_secret,mfa_pending,mfa_counter,status) ON users TO gnp_runtime;
GRANT UPDATE ON verification_requirements,rejection_reasons,tickets,threads,newsletters,alerts,orders TO gnp_runtime;
GRANT UPDATE(scan_status) ON uploads TO gnp_runtime;
GRANT UPDATE(value) ON settings TO gnp_runtime;
GRANT DELETE ON sessions TO gnp_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO gnp_runtime;
REVOKE ALL ON FUNCTION apply_posting() FROM PUBLIC;
