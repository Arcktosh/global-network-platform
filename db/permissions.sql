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

-- Phase 6: controlled assurance decisions and append-only evidence.
GRANT SELECT ON assurance_policy_changes,assurance_policy,member_review_schedule,staff_review_schedule,reverification_notices,access_review_notices,privacy_request_types,privacy_requests,privacy_decisions,privacy_holds,document_purge_requests,denied_retention_candidates,incident_severities,security_incidents,incident_events,assurance_health TO gnp_runtime;
GRANT INSERT(base_id,verification_days,reminder_days,access_review_days,privacy_target_days,denied_retention_days,purge_enabled,throttle_retention_days,risk_attempt_threshold,reason,requested_by) ON assurance_policy_changes TO gnp_runtime;
GRANT UPDATE(status,decided_by,decision_note,decided_at) ON assurance_policy_changes TO gnp_runtime;
GRANT INSERT ON reverification_notices,access_review_notices TO gnp_runtime;
GRANT INSERT(id,member_id,type_code,description,due_at) ON privacy_requests TO gnp_runtime;
GRANT UPDATE(status) ON privacy_requests TO gnp_runtime;
GRANT INSERT(id,request_id,outcome,response,proposed_by) ON privacy_decisions TO gnp_runtime;
GRANT UPDATE(state,decided_by,decision_note,decided_at) ON privacy_decisions TO gnp_runtime;
GRANT INSERT(id,member_id,placed_by,reason) ON privacy_holds TO gnp_runtime;
GRANT UPDATE(released_by,release_note,released_at) ON privacy_holds TO gnp_runtime;
GRANT INSERT(id,upload_id,requested_by,reason) ON document_purge_requests TO gnp_runtime;
GRANT UPDATE(status,decided_by,note,decided_at) ON document_purge_requests TO gnp_runtime;
GRANT EXECUTE ON FUNCTION purge_denied_payload(uuid) TO gnp_runtime;
GRANT INSERT(id,title,summary,severity_code,opened_by,due_at) ON security_incidents TO gnp_runtime;
GRANT UPDATE(state,contained_by,resolved_by,resolved_at) ON security_incidents TO gnp_runtime;
GRANT INSERT ON incident_events TO gnp_runtime;
GRANT EXECUTE ON FUNCTION prune_old_throttles() TO gnp_runtime;
REVOKE INSERT,UPDATE ON compliance_cases FROM gnp_runtime;
GRANT INSERT(user_id,status,risk_id,risk_label,recommendation,reviewer_id,review_note,submitted_at,identity_fingerprint,documents_fingerprint) ON compliance_cases TO gnp_runtime;
GRANT UPDATE(status,approver_id,decision_note,decided_at) ON compliance_cases TO gnp_runtime;
REVOKE DELETE ON compliance_results FROM gnp_runtime;

REVOKE INSERT ON uploads FROM gnp_runtime;
GRANT INSERT(id,user_id,requirement_id,filename,mime,byte_size,sha256,encrypted_data,scan_status) ON uploads TO gnp_runtime;
REVOKE INSERT,UPDATE ON tickets FROM gnp_runtime;
GRANT INSERT(upload_id) ON tickets TO gnp_runtime;
GRANT UPDATE(status,reason_id,reason_snapshot,note,reviewed_by,reviewed_at) ON tickets TO gnp_runtime;

-- Phase 7. No writes to thresholds or direct modification of completion time.
GRANT SELECT(checksum) ON schema_migrations TO gnp_runtime;
GRANT SELECT ON worker_health,monitor_rules TO gnp_runtime;
GRANT EXECUTE ON FUNCTION complete_operations_run() TO gnp_runtime;
GRANT EXECUTE ON FUNCTION monitor_assurance() TO gnp_runtime;

-- Phase 8. Revisions and receipts remain immutable. No direct balance writes.
GRANT SELECT ON member_fields,member_answers,member_agreements,agreement_receipts,vendor_profiles,payment_accounts,beneficiaries TO gnp_runtime;
GRANT INSERT(label,scope,kind,choices,required,sort_order),UPDATE(active) ON member_fields TO gnp_runtime;
GRANT INSERT(id,user_id,field_id,value),UPDATE(value),DELETE ON member_answers TO gnp_runtime;
GRANT INSERT(title,body,digest,version,author),UPDATE(retired_at) ON member_agreements TO gnp_runtime;
GRANT INSERT(user_id,agreement_id) ON agreement_receipts TO gnp_runtime;
GRANT INSERT(id,user_id,business_name,description,registration),UPDATE(state,note,reviewer,reviewed_at) ON vendor_profiles TO gnp_runtime;
GRANT INSERT(user_id,label),UPDATE(archived_at) ON payment_accounts TO gnp_runtime;
GRANT INSERT(sender,recipient,vendor_id,label,source_account),UPDATE(state,changed_at) ON beneficiaries TO gnp_runtime;
GRANT INSERT(payment_account) ON accounts TO gnp_runtime;

-- Phase 9. No direct changes to authorized destinations, amounts or posted entries.
GRANT INSERT(cooling_hours) ON finance_policy_changes TO gnp_runtime;
GRANT SELECT ON account_controls,transfer_plans,plan_results,vendor_invoices,payment_cases,payment_signals TO gnp_runtime;
GRANT INSERT,UPDATE(target,single_max,daily_max) ON account_controls TO gnp_runtime;
GRANT INSERT(id,owner_id,source_id,destination_id,beneficiary_id,cap,basis_points,cadence,starts_at,next_at,runs),UPDATE(next_at,state,completed) ON transfer_plans TO gnp_runtime;
GRANT INSERT ON plan_results TO gnp_runtime;
GRANT INSERT(id,vendor_id,payer_id,beneficiary_id,asset_id,amount,description,expires_at),UPDATE(posting,cancelled_at) ON vendor_invoices TO gnp_runtime;
GRANT INSERT(payment_id,reason),UPDATE(reviewer,decision,closed_at) ON payment_cases TO gnp_runtime;
GRANT INSERT(payment_id,score,factors),UPDATE(reviewer,note,reviewed_at) ON payment_signals TO gnp_runtime;

-- Phase 10. Keep direct role grants, posted fees and published prices immutable.
GRANT SELECT ON rate_quotes,current_rates,spend_holds,pay_batches,pay_items,catalog_items,document_deadlines,renewal_notifications,organizations,notice_templates,role_parents,effective_permissions TO gnp_runtime;
GRANT EXECUTE ON FUNCTION compose_role(text,uuid,uuid) TO gnp_runtime;
GRANT INSERT(symbol,network,scale,min_confirmations,active) ON assets TO gnp_runtime;
GRANT INSERT(transfer_fee) ON finance_policy_changes TO gnp_runtime;
GRANT INSERT(authorized_fee) ON transfer_plans TO gnp_runtime;
GRANT INSERT ON rate_quotes,pay_batches,pay_items,renewal_notifications,organizations TO gnp_runtime;
GRANT INSERT(member_id,mode,reason,placed_by),UPDATE(released_by,released_at,release_note) ON spend_holds TO gnp_runtime;
GRANT INSERT(vendor_id,asset_id,title,description,price),UPDATE(retired_at) ON catalog_items TO gnp_runtime;
GRANT INSERT(item_id,quantity) ON vendor_invoices TO gnp_runtime;
GRANT UPDATE(org_id) ON platform_brand TO gnp_runtime;
GRANT INSERT,UPDATE ON notice_templates TO gnp_runtime;

-- Phase 11
GRANT SELECT ON basket_items,order_lines,order_events,payment_requests,account_shares,payment_proposals,nominations,nomination_reviews,dashboard_widgets,dashboard_layout,daily_reports,push_devices TO gnp_runtime;
GRANT INSERT,UPDATE(quantity),DELETE ON basket_items TO gnp_runtime;
GRANT INSERT(subscription) ON catalog_items TO gnp_runtime;
GRANT INSERT(listing) ON transfer_plans TO gnp_runtime;
GRANT INSERT(posting,subscription_plan) ON vendor_invoices TO gnp_runtime;
GRANT INSERT ON order_lines,order_events,nomination_reviews,daily_reports TO gnp_runtime;
GRANT INSERT(link_id,asset_id,amount,memo,expires_at),UPDATE(state,posting) ON payment_requests TO gnp_runtime;
GRANT INSERT(account_id,owner_id,partner_id,mode),UPDATE(state) ON account_shares TO gnp_runtime;
GRANT INSERT(share_id,link_id,asset_id,amount),UPDATE(state,posting) ON payment_proposals TO gnp_runtime;
GRANT INSERT(account_id,owner_id,nominee_id),UPDATE(state) ON nominations TO gnp_runtime;
GRANT INSERT,UPDATE(widgets) ON dashboard_layout TO gnp_runtime;
GRANT INSERT(id,member_id,endpoint_hash,data),UPDATE(last_sent,attempts,available_at),DELETE ON push_devices TO gnp_runtime;
GRANT INSERT(cart_digest) ON vendor_invoices TO gnp_runtime;

-- Phase 12. Only the decision trigger may set released_at.
GRANT SELECT ON member_freezes,release_requests TO gnp_runtime;
GRANT INSERT(member_id) ON member_freezes TO gnp_runtime;
GRANT INSERT(freeze_id),UPDATE(decision,reviewer) ON release_requests TO gnp_runtime;
