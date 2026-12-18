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
-- Phase 2 account operations. Apply again after migrations.
GRANT UPDATE(email_verified_at,password_hash,password_changed_at,mfa_recovery_required) ON users TO gnp_runtime;
GRANT UPDATE(last_seen_at) ON sessions TO gnp_runtime;
GRANT SELECT,INSERT ON account_tokens,recovery_codes,notification_preferences,auth_throttle,staff_assignments,staff_changes,staff_invites,compliance_cases,compliance_results TO gnp_runtime;
GRANT SELECT ON notification_types,staff_permissions,staff_roles,staff_role_permissions,compliance_risk_levels,compliance_checks TO gnp_runtime;
GRANT UPDATE(used_at) ON account_tokens,recovery_codes,staff_invites TO gnp_runtime;
GRANT UPDATE(email_enabled) ON notification_preferences TO gnp_runtime;
GRANT UPDATE ON auth_throttle,staff_assignments,staff_changes,compliance_cases TO gnp_runtime;
GRANT DELETE ON recovery_codes,compliance_results TO gnp_runtime;
GRANT INSERT,UPDATE ON compliance_risk_levels,compliance_checks TO gnp_runtime;

REVOKE ALL ON mail_outbox FROM gnp_runtime;
GRANT INSERT(id,user_id,recipient,kind,payload,newsletter_id,token_id,staff_invite_id,notification_kind) ON mail_outbox TO gnp_runtime;
GRANT SELECT(id,user_id,newsletter_id,kind,status,attempts,created_at,next_attempt_at,sent_at,last_error) ON mail_outbox TO gnp_runtime;

-- Phase 3 isolated commerce and operations.
GRANT SELECT ON sandbox_policy,sandbox_merchants,sandbox_products,sandbox_wallets,sandbox_orders,sandbox_journal,sandbox_commands,sandbox_disputes,support_priorities,support_notes TO gnp_runtime;
GRANT INSERT ON sandbox_merchants,sandbox_products,sandbox_wallets,sandbox_orders,sandbox_journal,sandbox_commands,sandbox_disputes,support_priorities,support_notes TO gnp_runtime;
GRANT UPDATE(name,active) ON sandbox_merchants TO gnp_runtime;
GRANT UPDATE(title,description,price,active) ON sandbox_products TO gnp_runtime;
GRANT UPDATE(status,updated_at) ON sandbox_orders TO gnp_runtime;
GRANT UPDATE(status,decision_note,decided_by,decided_at) ON sandbox_disputes TO gnp_runtime;
GRANT UPDATE(label,response_hours,active,sort_order) ON support_priorities TO gnp_runtime;
-- PostgreSQL row locks require UPDATE privilege on at least one column.
GRANT UPDATE(created_at) ON sandbox_wallets TO gnp_runtime;
GRANT SELECT ON announcement_audiences,announcements,platform_brand,operations_health TO gnp_runtime;
GRANT INSERT ON announcements TO gnp_runtime;
GRANT UPDATE(recipient_count) ON announcements TO gnp_runtime;
GRANT UPDATE(display_name,member_label) ON platform_brand TO gnp_runtime;

-- Phase 4 readiness.
GRANT SELECT,INSERT,DELETE ON passkeys,passkey_challenges TO gnp_runtime;
GRANT UPDATE(counter,last_used_at,backed_up) ON passkeys TO gnp_runtime;
GRANT UPDATE(challenge,label,expires_at) ON passkey_challenges TO gnp_runtime;
GRANT UPDATE(locale) ON users TO gnp_runtime;
GRANT SELECT ON platform_locales,support_escalations TO gnp_runtime;
GRANT INSERT ON support_escalations TO gnp_runtime;
GRANT UPDATE(logo_png,default_locale) ON platform_brand TO gnp_runtime;
GRANT SELECT(name) ON schema_migrations TO gnp_runtime;

-- Phase 5 financial governance: append-only evidence; only decision columns can change.
GRANT SELECT ON finance_policy_changes,active_finance_policies,finance_order_reviews,financial_exceptions,reconciliation_runs,reconciliation_findings,reconciliation_acknowledgements,staff_access_reviews,governance_health TO gnp_runtime;
GRANT INSERT(asset_id,base_id,enabled,transfer_max,transfer_daily,purchase_max,purchase_daily,review_threshold,review_hours,activity_count,requested_by,reason) ON finance_policy_changes TO gnp_runtime;
GRANT UPDATE(status,decided_by,decision_note,decided_at) ON finance_policy_changes TO gnp_runtime;
GRANT INSERT(order_id,policy_id,state,due_at) ON finance_order_reviews TO gnp_runtime;
GRANT UPDATE(state,first_reviewer,first_note,first_at,final_reviewer,final_note,final_at) ON finance_order_reviews TO gnp_runtime;
GRANT INSERT ON reconciliation_runs,reconciliation_findings,reconciliation_acknowledgements,staff_access_reviews TO gnp_runtime;
-- Prevent runtime rewriting the exact authorized purchase payload; only settlement state may change.
REVOKE INSERT,UPDATE ON orders FROM gnp_runtime;
GRANT INSERT(user_id,asset_id,product_id,product_title,destination,amount) ON orders TO gnp_runtime;
GRANT UPDATE(status,provider_reference,settled_at) ON orders TO gnp_runtime;
