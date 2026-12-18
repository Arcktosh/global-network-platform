-- Run as migration owner after creating LOGIN role gnp_mail.
GRANT USAGE ON SCHEMA public TO gnp_mail;
GRANT SELECT ON mail_outbox TO gnp_mail;
GRANT UPDATE(status,attempts,next_attempt_at,locked_until,lease_id,last_error,sent_at,payload) ON mail_outbox TO gnp_mail;
GRANT SELECT(id,email,status,email_verified_at,newsletter) ON users TO gnp_mail;
GRANT SELECT(id,user_id,used_at,expires_at) ON account_tokens TO gnp_mail;
GRANT SELECT(id,email,used_at,expires_at) ON staff_invites TO gnp_mail;
GRANT SELECT(id,title,published_at) ON newsletters TO gnp_mail;
GRANT SELECT ON notification_types,notification_preferences TO gnp_mail;
