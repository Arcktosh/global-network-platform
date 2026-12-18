-- Phase 6: policy-controlled assurance and privacy workflow.
INSERT INTO staff_permissions VALUES ('assurance.policy','Propose and independently decide assurance policies'),
 ('privacy.manage','Manage privacy requests, preservation holds and eligible denied-document purges'),
 ('security.incidents','Manage security incident cases');
INSERT INTO staff_role_permissions SELECT r.id,p.code FROM staff_roles r CROSS JOIN staff_permissions p WHERE r.code='owner' AND p.code IN ('assurance.policy','privacy.manage','security.incidents');
INSERT INTO staff_roles(code,label) VALUES ('privacy_officer','Privacy officer'),('security_officer','Security incident officer');
INSERT INTO staff_role_permissions SELECT id,'privacy.manage' FROM staff_roles WHERE code='privacy_officer';
INSERT INTO staff_role_permissions SELECT id,'security.incidents' FROM staff_roles WHERE code='security_officer';

CREATE TABLE assurance_policy_changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 base_id uuid REFERENCES assurance_policy_changes(id),
 verification_days int NOT NULL CHECK(verification_days BETWEEN 1 AND 3650),
 reminder_days int NOT NULL CHECK(reminder_days>=0 AND reminder_days<verification_days),
 access_review_days int NOT NULL CHECK(access_review_days BETWEEN 1 AND 3650),
 privacy_target_days int NOT NULL CHECK(privacy_target_days BETWEEN 1 AND 365),
 denied_retention_days int NOT NULL CHECK(denied_retention_days BETWEEN 1 AND 3650),
 purge_enabled boolean NOT NULL DEFAULT false,
 throttle_retention_days int NOT NULL CHECK(throttle_retention_days BETWEEN 1 AND 365),
 risk_attempt_threshold int NOT NULL CHECK(risk_attempt_threshold BETWEEN 1 AND 10000),
 reason text NOT NULL, requested_by uuid REFERENCES users(id),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 decided_by uuid REFERENCES users(id), decision_note text, decided_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='pending' AND requested_by IS NOT NULL AND decided_by IS NULL AND decision_note IS NULL AND decided_at IS NULL)
 OR (status<>'pending' AND requested_by IS NOT NULL AND decided_by IS NOT NULL AND decided_by<>requested_by AND decision_note IS NOT NULL AND decided_at IS NOT NULL)
 OR (revision=1 AND status='approved' AND requested_by IS NULL AND decided_by IS NULL AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX assurance_one_pending ON assurance_policy_changes((true)) WHERE status='pending';
-- Operational starter values, not legal retention periods. Destructive processing is disabled.
INSERT INTO assurance_policy_changes(verification_days,reminder_days,access_review_days,privacy_target_days,denied_retention_days,purge_enabled,throttle_retention_days,risk_attempt_threshold,reason,status,decided_at)
VALUES(365,30,90,30,365,false,30,10,'Starter operational policy; confirm jurisdiction and business obligations before activation','approved',now());
CREATE VIEW assurance_policy AS SELECT * FROM assurance_policy_changes WHERE status='approved' ORDER BY revision DESC LIMIT 1;
CREATE FUNCTION assurance_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status<>'pending' OR NEW.status NOT IN ('approved','rejected') OR
 (to_jsonb(NEW)-ARRAY['status','decided_by','decision_note','decided_at'])<>(to_jsonb(OLD)-ARRAY['status','decided_by','decision_note','decided_at'])
 THEN RAISE EXCEPTION 'immutable assurance policy'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER assurance_policy_guard BEFORE UPDATE ON assurance_policy_changes FOR EACH ROW EXECUTE FUNCTION assurance_policy_guard();
-- Preserve dated approvals; every later tightening applies to that approval and cannot be undone by a subsequent extension.
ALTER TABLE compliance_cases ADD COLUMN review_valid_until timestamptz;
UPDATE compliance_cases c SET review_valid_until=c.decided_at+p.verification_days*interval '1 day' FROM assurance_policy p WHERE c.status='approved' AND c.decided_at IS NOT NULL;
CREATE FUNCTION compliance_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status<>'submitted' OR NEW.status NOT IN ('approved','declined','returned') OR
 (to_jsonb(NEW)-ARRAY['status','approver_id','decision_note','decided_at','review_valid_until'])<>(to_jsonb(OLD)-ARRAY['status','approver_id','decision_note','decided_at','review_valid_until'])
 THEN RAISE EXCEPTION 'immutable compliance assessment'; END IF;
 IF NEW.approver_id IS NULL OR NEW.approver_id=NEW.reviewer_id OR NEW.decided_at IS NULL OR NEW.decision_note IS NULL THEN RAISE EXCEPTION 'independent compliance decision required'; END IF;
 IF NEW.status='approved' THEN
  PERFORM pg_advisory_xact_lock_shared(702001);
  SELECT NEW.decided_at+verification_days*interval '1 day' INTO NEW.review_valid_until FROM assurance_policy;
 ELSE NEW.review_valid_until:=NULL; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER compliance_review_guard BEFORE UPDATE ON compliance_cases FOR EACH ROW EXECUTE FUNCTION compliance_review_guard();
ALTER TABLE compliance_cases ADD CONSTRAINT valid_approved_review CHECK(status<>'approved' OR (review_valid_until IS NOT NULL AND approver_id IS NOT NULL AND decided_at IS NOT NULL)) NOT VALID;
CREATE FUNCTION compliance_result_insert_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE case_state text;
BEGIN
 SELECT status INTO case_state FROM compliance_cases WHERE id=NEW.case_id FOR SHARE;
 IF case_state IS DISTINCT FROM 'submitted' THEN RAISE EXCEPTION 'decided compliance evidence is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER compliance_result_insert_guard BEFORE INSERT ON compliance_results FOR EACH ROW EXECUTE FUNCTION compliance_result_insert_guard();
CREATE FUNCTION compliance_deadline(valid_until timestamptz,decision_at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN valid_until IS NULL OR decision_at IS NULL THEN NULL ELSE LEAST(valid_until,decision_at+(SELECT min(verification_days) FROM assurance_policy_changes WHERE status='approved' AND decided_at>=decision_at)*interval '1 day') END
$$;
CREATE OR REPLACE FUNCTION member_compliance_ready(member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM users u JOIN LATERAL (SELECT * FROM compliance_cases WHERE user_id=u.id ORDER BY created_at DESC,id DESC LIMIT 1) c ON true
  JOIN compliance_risk_levels r ON r.id=c.risk_id
  WHERE u.id=member AND u.role='member' AND u.status='verified' AND u.email_verified_at IS NOT NULL
   AND EXISTS(SELECT 1 FROM assurance_policy)
   AND c.status='approved' AND compliance_deadline(c.review_valid_until,c.decided_at)>now() AND r.active AND NOT r.requires_escalation AND r.label=c.risk_label
   AND c.identity_fingerprint=member_identity_fingerprint(member) AND c.documents_fingerprint=member_documents_fingerprint(member)
   AND EXISTS(SELECT 1 FROM compliance_checks WHERE required AND active)
   AND NOT EXISTS(SELECT 1 FROM compliance_checks k WHERE k.active AND k.required AND NOT EXISTS(SELECT 1 FROM compliance_results z WHERE z.case_id=c.id AND z.check_id=k.id AND z.required_snapshot AND z.label_snapshot=k.label AND z.outcome='pass'))
 )
$$;
CREATE VIEW member_review_schedule AS
 SELECT u.id AS user_id,c.id AS case_id,c.status AS case_status,d.deadline,
 CASE WHEN c.status IS DISTINCT FROM 'approved' OR d.deadline IS NULL THEN 'assessment_required'
      WHEN d.deadline<=now() THEN 'expired'
      WHEN d.deadline<=now()+p.reminder_days*interval '1 day' THEN 'due_soon' ELSE 'current' END AS stage
 FROM users u LEFT JOIN LATERAL (SELECT * FROM compliance_cases WHERE user_id=u.id ORDER BY created_at DESC,id DESC LIMIT 1) c ON true
 CROSS JOIN assurance_policy p CROSS JOIN LATERAL(SELECT compliance_deadline(c.review_valid_until,c.decided_at) AS deadline) d WHERE u.role='member';
CREATE TABLE reverification_notices (
 case_id uuid NOT NULL REFERENCES compliance_cases(id), stage text NOT NULL CHECK(stage IN ('due_soon','expired')),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(case_id,stage)
);
CREATE TRIGGER immutable_reverification_notices BEFORE UPDATE OR DELETE ON reverification_notices FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- The latest access snapshot is compared with current effective permission and authenticator state.
CREATE VIEW staff_review_schedule AS
 SELECT u.id AS target_id,u.name,u.email,b.snapshot,k.outcome,k.note,k.reviewed_by,k.created_at AS reviewed_at,
 COALESCE(k.snapshot=b.snapshot,false) AS unchanged,
 k.created_at+p.access_review_days*interval '1 day' AS review_due_at,
 CASE WHEN k.id IS NULL THEN 'never_reviewed' WHEN k.snapshot<>b.snapshot THEN 'changed'
      WHEN k.outcome='remediate' THEN 'remediation' WHEN k.created_at+p.access_review_days*interval '1 day'<=now() THEN 'overdue' ELSE 'current' END AS review_state
 FROM users u JOIN staff_assignments s ON s.user_id=u.id JOIN staff_roles r ON r.id=s.role_id
 CROSS JOIN LATERAL(SELECT jsonb_build_object('role_id',r.id,'role',r.label,'assignment_active',s.active,'role_active',r.active,'status',u.status,'assigned_at',s.assigned_at,'mfa_enabled',u.mfa_secret IS NOT NULL,'recovery_required',u.mfa_recovery_required,'passkey_enrolled',EXISTS(SELECT 1 FROM passkeys k WHERE k.user_id=u.id),'permissions',ARRAY(SELECT p.permission FROM staff_role_permissions p WHERE p.role_id=r.id ORDER BY p.permission)) snapshot) b
 LEFT JOIN LATERAL(SELECT * FROM staff_access_reviews WHERE target_id=u.id ORDER BY created_at DESC,id DESC LIMIT 1) k ON true
 CROSS JOIN assurance_policy p WHERE u.role='admin';
CREATE TABLE access_review_notices (
 week_start date NOT NULL, recipient_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(week_start,recipient_id)
);
CREATE TRIGGER immutable_access_review_notices BEFORE UPDATE OR DELETE ON access_review_notices FOR EACH ROW EXECUTE FUNCTION immutable_record();
INSERT INTO notification_types(code,label,description,default_enabled) VALUES
 ('assurance','Assurance reminders','Membership and staff access review reminders',true),
 ('privacy','Privacy requests','Status of your privacy requests',true);

CREATE TABLE privacy_request_types (
 code text PRIMARY KEY,label text NOT NULL, active boolean NOT NULL DEFAULT true
);
INSERT INTO privacy_request_types VALUES ('access','Access to personal information',true),('correction','Correct personal information',true),
 ('erasure','Request deletion or destruction',true),('restriction','Restrict processing',true),('objection','Object to processing',true);
CREATE TABLE privacy_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL REFERENCES users(id),
 type_code text NOT NULL REFERENCES privacy_request_types(code), description bytea NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','proposed','completed','declined')),
 due_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX privacy_open_type ON privacy_requests(member_id,type_code) WHERE status IN ('open','proposed');
CREATE TABLE privacy_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL REFERENCES privacy_requests(id),
 outcome text NOT NULL CHECK(outcome IN ('completed','declined')), response bytea NOT NULL,
 proposed_by uuid NOT NULL REFERENCES users(id), proposed_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','returned')),
 decided_by uuid REFERENCES users(id), decision_note bytea, decided_at timestamptz,
 CHECK((state='pending' AND decided_by IS NULL AND decision_note IS NULL AND decided_at IS NULL)
 OR (state<>'pending' AND decided_by IS NOT NULL AND decided_by<>proposed_by AND decision_note IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX privacy_pending_decision ON privacy_decisions(request_id) WHERE state='pending';
CREATE UNIQUE INDEX privacy_one_final_decision ON privacy_decisions(request_id) WHERE state='approved';
CREATE FUNCTION privacy_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state<>'pending' OR NEW.state NOT IN ('approved','returned') OR
 (to_jsonb(NEW)-ARRAY['state','decided_by','decision_note','decided_at'])<>(to_jsonb(OLD)-ARRAY['state','decided_by','decision_note','decided_at'])
 THEN RAISE EXCEPTION 'immutable privacy decision'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER privacy_decision_guard BEFORE UPDATE ON privacy_decisions FOR EACH ROW EXECUTE FUNCTION privacy_decision_guard();
CREATE FUNCTION privacy_request_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF (to_jsonb(NEW)-'status')<>(to_jsonb(OLD)-'status') OR NOT (
  (OLD.status='open' AND NEW.status='proposed' AND EXISTS(SELECT 1 FROM privacy_decisions WHERE request_id=OLD.id AND state='pending')) OR
  (OLD.status='proposed' AND NEW.status='open' AND EXISTS(SELECT 1 FROM privacy_decisions WHERE request_id=OLD.id AND state='returned') AND NOT EXISTS(SELECT 1 FROM privacy_decisions WHERE request_id=OLD.id AND state IN ('approved','pending'))) OR
  (OLD.status='proposed' AND NEW.status IN ('completed','declined') AND EXISTS(SELECT 1 FROM privacy_decisions WHERE request_id=OLD.id AND state='approved' AND outcome=NEW.status))
 ) THEN RAISE EXCEPTION 'invalid privacy request transition'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER privacy_request_guard BEFORE UPDATE ON privacy_requests FOR EACH ROW EXECUTE FUNCTION privacy_request_guard();

CREATE TABLE privacy_holds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL REFERENCES users(id), placed_by uuid NOT NULL REFERENCES users(id),
 reason bytea NOT NULL, placed_at timestamptz NOT NULL DEFAULT now(),
 released_by uuid REFERENCES users(id), release_note bytea,released_at timestamptz,
 CHECK((released_by IS NULL AND release_note IS NULL AND released_at IS NULL) OR
 (released_by IS NOT NULL AND released_by<>placed_by AND release_note IS NOT NULL AND released_at IS NOT NULL))
);
CREATE UNIQUE INDEX privacy_active_hold ON privacy_holds(member_id) WHERE released_at IS NULL;
CREATE FUNCTION privacy_hold_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR
 (to_jsonb(NEW)-ARRAY['released_by','release_note','released_at'])<>(to_jsonb(OLD)-ARRAY['released_by','release_note','released_at'])
 THEN RAISE EXCEPTION 'immutable preservation hold'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER privacy_hold_guard BEFORE UPDATE ON privacy_holds FOR EACH ROW EXECUTE FUNCTION privacy_hold_guard();

-- Reviewed ticket evidence cannot be silently rewritten to turn an approved document into a purge candidate.
CREATE FUNCTION ticket_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status<>'pending' OR NEW.status NOT IN ('approved','denied') OR
 (to_jsonb(NEW)-ARRAY['status','reason_id','reason_snapshot','note','reviewed_by','reviewed_at'])<>(to_jsonb(OLD)-ARRAY['status','reason_id','reason_snapshot','note','reviewed_by','reviewed_at'])
 THEN RAISE EXCEPTION 'immutable ticket decision'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER ticket_decision_guard BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION ticket_decision_guard();
CREATE FUNCTION upload_scan_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tickets WHERE upload_id=OLD.id AND status='pending') THEN RAISE EXCEPTION 'only pending uploads can be rescanned'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER upload_scan_guard BEFORE UPDATE OF scan_status ON uploads FOR EACH ROW EXECUTE FUNCTION upload_scan_guard();
ALTER TABLE uploads ALTER COLUMN encrypted_data DROP NOT NULL;
ALTER TABLE uploads ADD COLUMN payload_purged_at timestamptz;
ALTER TABLE uploads ADD CHECK((encrypted_data IS NULL)=(payload_purged_at IS NOT NULL));
CREATE TABLE document_purge_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), upload_id uuid NOT NULL REFERENCES uploads(id),
 requested_by uuid NOT NULL REFERENCES users(id), reason bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 decided_by uuid REFERENCES users(id), note bytea, decided_at timestamptz,
 CHECK((status='pending' AND decided_by IS NULL AND note IS NULL AND decided_at IS NULL)
 OR (status<>'pending' AND decided_by IS NOT NULL AND decided_by<>requested_by AND note IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX document_purge_pending ON document_purge_requests(upload_id) WHERE status='pending';
CREATE FUNCTION document_purge_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status<>'pending' OR NEW.status NOT IN ('approved','rejected') OR
 (to_jsonb(NEW)-ARRAY['status','decided_by','note','decided_at'])<>(to_jsonb(OLD)-ARRAY['status','decided_by','note','decided_at'])
 THEN RAISE EXCEPTION 'immutable purge decision'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER document_purge_guard BEFORE UPDATE ON document_purge_requests FOR EACH ROW EXECUTE FUNCTION document_purge_guard();
CREATE VIEW denied_retention_candidates AS
 SELECT u.id AS upload_id,u.user_id AS member_id,u.requirement_id,t.id AS ticket_id,t.reviewed_at,
 t.reviewed_at+p.denied_retention_days*interval '1 day' AS eligible_at,
 p.purge_enabled,NOT EXISTS(SELECT 1 FROM privacy_holds h WHERE h.member_id=u.user_id AND h.released_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM privacy_requests r WHERE r.member_id=u.user_id AND r.status IN ('open','proposed')) AS unblocked
 FROM uploads u JOIN tickets t ON t.upload_id=u.id AND t.status='denied' CROSS JOIN assurance_policy p WHERE u.payload_purged_at IS NULL;
-- The application role has no ciphertext UPDATE grant. This narrow owner function can only
-- erase a denied payload following a recorded independent decision and current eligibility checks.
CREATE FUNCTION purge_denied_payload(request uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE q document_purge_requests%ROWTYPE; member uuid;
BEGIN
 SELECT * INTO STRICT q FROM document_purge_requests WHERE id=request;
 SELECT user_id INTO STRICT member FROM uploads WHERE id=q.upload_id;
 PERFORM id FROM users WHERE id=member FOR UPDATE;
 PERFORM pg_advisory_xact_lock_shared(702001);
 IF q.status<>'approved' OR NOT EXISTS(SELECT 1 FROM denied_retention_candidates c WHERE c.upload_id=q.upload_id AND c.purge_enabled AND c.unblocked AND c.eligible_at<=now())
 THEN RAISE EXCEPTION 'purge not eligible'; END IF;
 UPDATE uploads SET encrypted_data=NULL,payload_purged_at=now() WHERE id=q.upload_id AND payload_purged_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'purge not eligible'; END IF;
END; $$;
REVOKE ALL ON FUNCTION purge_denied_payload(uuid) FROM PUBLIC;

CREATE TABLE incident_severities (code text PRIMARY KEY,label text NOT NULL,target_hours int NOT NULL CHECK(target_hours BETWEEN 1 AND 720),active boolean NOT NULL DEFAULT true);
INSERT INTO incident_severities VALUES ('low','Low',168,true),('medium','Medium',72,true),('high','High',24,true),('critical','Critical',4,true);
CREATE TABLE security_incidents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, summary bytea NOT NULL,
 severity_code text NOT NULL REFERENCES incident_severities(code), opened_by uuid NOT NULL REFERENCES users(id),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','investigating','contained','resolved')),
 created_at timestamptz NOT NULL DEFAULT now(), due_at timestamptz NOT NULL, contained_by uuid REFERENCES users(id), resolved_by uuid REFERENCES users(id), resolved_at timestamptz,
 CHECK((state='resolved' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND contained_by IS NOT NULL AND resolved_by<>opened_by AND resolved_by<>contained_by) OR (state<>'resolved' AND resolved_at IS NULL AND resolved_by IS NULL))
);
CREATE FUNCTION security_incident_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['state','contained_by','resolved_by','resolved_at'])<>(to_jsonb(OLD)-ARRAY['state','contained_by','resolved_by','resolved_at']) OR NOT (
 (OLD.state='open' AND NEW.state='investigating') OR (OLD.state='investigating' AND NEW.state='contained' AND NEW.contained_by IS NOT NULL)
 OR (OLD.state='contained' AND NEW.state IN ('investigating','resolved')))
 OR (NEW.state<>'contained' AND NEW.contained_by IS DISTINCT FROM OLD.contained_by)
 THEN RAISE EXCEPTION 'invalid security incident transition'; END IF; RETURN NEW;
END; $$;
CREATE TRIGGER security_incident_guard BEFORE UPDATE ON security_incidents FOR EACH ROW EXECUTE FUNCTION security_incident_guard();
CREATE TABLE incident_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_key uuid NOT NULL UNIQUE, incident_id uuid NOT NULL REFERENCES security_incidents(id),
 actor_id uuid NOT NULL REFERENCES users(id), state text NOT NULL CHECK(state IN ('open','investigating','contained','resolved')),
 action text NOT NULL CHECK(action IN ('opened','note','investigating','contained','resolved')),
 note bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incident_event_idx ON incident_events(incident_id,id);
CREATE TRIGGER immutable_incident_events BEFORE UPDATE OR DELETE ON incident_events FOR EACH ROW EXECUTE FUNCTION immutable_record();

INSERT INTO platform_locales VALUES ('fr-FR','Français (France)',true),('pt-PT','Português (Portugal)',true);
CREATE VIEW assurance_health AS SELECT
 (SELECT count(*) FROM member_review_schedule s JOIN users u ON u.id=s.user_id WHERE u.status='verified' AND s.stage='expired')::int AS expired_member_reviews,
 (SELECT count(*) FROM member_review_schedule s JOIN users u ON u.id=s.user_id WHERE u.status='verified' AND s.stage='due_soon')::int AS upcoming_member_reviews,
 (SELECT count(*) FROM staff_review_schedule WHERE review_state<>'current' AND (snapshot->>'assignment_active')::boolean AND (snapshot->>'role_active')::boolean AND snapshot->>'status'='verified')::int AS staff_reviews_due,
 (SELECT count(*) FROM privacy_requests WHERE status IN ('open','proposed') AND due_at<now())::int AS privacy_overdue,
 (SELECT count(*) FROM security_incidents WHERE state<>'resolved' AND due_at<now())::int AS incidents_overdue,
 (SELECT count(*) FROM security_incidents WHERE state<>'resolved')::int AS open_incidents,
 (SELECT count(*) FROM auth_throttle t CROSS JOIN assurance_policy p WHERE t.window_started_at>now()-interval '15 minutes' AND t.attempts>=p.risk_attempt_threshold)::int AS authentication_activity_signals;

CREATE FUNCTION prune_old_throttles() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE n integer;
BEGIN
 DELETE FROM auth_throttle WHERE key IN (SELECT t.key FROM auth_throttle t CROSS JOIN assurance_policy p WHERE t.window_started_at<now()-p.throttle_retention_days*interval '1 day' ORDER BY t.window_started_at LIMIT 500 FOR UPDATE OF t SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END; $$;
REVOKE ALL ON FUNCTION prune_old_throttles() FROM PUBLIC;
