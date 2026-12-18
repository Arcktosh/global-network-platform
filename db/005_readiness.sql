-- Phase 4: WebAuthn, brand assets, locale preferences and first-response escalations.
ALTER TABLE sessions ADD COLUMN mfa_method text NOT NULL DEFAULT 'password' CHECK(mfa_method IN ('password','totp','passkey'));
UPDATE sessions SET mfa_method='totp' WHERE mfa_verified;
CREATE TABLE passkeys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 credential_id text NOT NULL UNIQUE CHECK(length(credential_id) BETWEEN 1 AND 2048),
 public_key bytea NOT NULL, counter bigint NOT NULL CHECK(counter BETWEEN 0 AND 4294967295),
 label text NOT NULL, device_type text NOT NULL CHECK(device_type IN ('singleDevice','multiDevice')),
 backed_up boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz
);
CREATE INDEX passkeys_user_idx ON passkeys(user_id);
CREATE TABLE passkey_challenges (
 session_hash text NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('register','authenticate')),
 challenge text NOT NULL, label text, expires_at timestamptz NOT NULL,
 PRIMARY KEY(session_hash,purpose)
);
-- Logo accepted only as a decoded, re-encoded PNG; no remote URLs or SVG.
ALTER TABLE platform_brand ADD COLUMN logo_png bytea CHECK(logo_png IS NULL OR octet_length(logo_png)<=262144);
CREATE TABLE platform_locales (
 code text PRIMARY KEY, label text NOT NULL, active boolean NOT NULL DEFAULT true
);
INSERT INTO platform_locales VALUES ('en-ZA','English (South Africa)',true),('en-GB','English (United Kingdom)',true),
 ('en-US','English (United States)',true),('af-ZA','Afrikaans (South Africa)',true);
ALTER TABLE users ADD COLUMN locale text NOT NULL DEFAULT 'en-ZA' REFERENCES platform_locales(code);
ALTER TABLE platform_brand ADD COLUMN default_locale text NOT NULL DEFAULT 'en-ZA' REFERENCES platform_locales(code);

-- Only one first-response escalation per thread. History is immutable.
CREATE TABLE support_escalations (
 thread_id uuid PRIMARY KEY REFERENCES threads(id), due_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), recipient_count integer NOT NULL CHECK(recipient_count>=0)
);
CREATE TRIGGER immutable_support_escalations BEFORE UPDATE OR DELETE ON support_escalations FOR EACH ROW EXECUTE FUNCTION immutable_record();
INSERT INTO notification_types(code,label,description,default_enabled) VALUES
 ('support_escalation','Support escalation','First response deadline missed on an assigned or unassigned support conversation',true);
CREATE OR REPLACE VIEW operations_health AS
 SELECT
 (SELECT count(*) FROM mail_outbox WHERE status IN ('queued','sending'))::integer AS mail_pending,
 (SELECT count(*) FROM mail_outbox WHERE status='failed')::integer AS mail_failed,
 (SELECT count(*) FROM mail_outbox WHERE status IN ('queued','sending') AND next_attempt_at<now()-interval '15 minutes')::integer AS mail_overdue,
 (SELECT count(*) FROM newsletters WHERE published_at IS NULL AND scheduled_at<now()-interval '5 minutes')::integer AS newsletters_overdue,
 (SELECT count(*) FROM threads WHERE status='open' AND first_response_at IS NULL AND response_due_at<now())::integer AS support_overdue,
 (SELECT count(*) FROM orders WHERE status='queued')::integer AS real_orders_queued,
 (SELECT count(*) FROM accounts a LEFT JOIN (
    SELECT id,sum(delta) expected FROM (SELECT debit_id id,-amount delta FROM journal UNION ALL SELECT credit_id,amount FROM journal) m GROUP BY id
  ) t ON a.id=t.id WHERE a.balance<>COALESCE(t.expected,0))::integer AS ledger_mismatches,
 (SELECT count(*) FROM threads t WHERE t.status='open' AND t.first_response_at IS NULL AND t.response_due_at<now()
  AND NOT EXISTS(SELECT 1 FROM support_escalations e WHERE e.thread_id=t.id))::integer AS support_escalations_pending,
 (SELECT count(*) FROM support_escalations e JOIN threads t ON t.id=e.thread_id WHERE e.recipient_count=0 AND t.status='open' AND t.first_response_at IS NULL)::integer AS support_escalations_unrouted;
