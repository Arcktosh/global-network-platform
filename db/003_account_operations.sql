ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN password_changed_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE users ADD COLUMN mfa_recovery_required boolean NOT NULL DEFAULT false;
ALTER TABLE sessions ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN user_agent text NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN recovery_only boolean NOT NULL DEFAULT false;
CREATE TABLE account_tokens (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 purpose text NOT NULL CHECK(purpose IN ('verify_email','password_reset')),
 token_hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE INDEX account_token_user_idx ON account_tokens(user_id,purpose,created_at DESC);
CREATE TABLE recovery_codes (
 user_id uuid NOT NULL REFERENCES users(id), code_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 used_at timestamptz, PRIMARY KEY(user_id,code_hash)
);
CREATE TABLE mail_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id), recipient text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('verify_email','password_reset','security','notice','newsletter','staff_invite')),
 payload bytea, newsletter_id uuid REFERENCES newsletters(id), token_id uuid REFERENCES account_tokens(id),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','failed','cancelled')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), next_attempt_at timestamptz NOT NULL DEFAULT now(),
 locked_until timestamptz, lease_id uuid, last_error text, created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
 CHECK(kind<>'newsletter' OR newsletter_id IS NOT NULL), UNIQUE(user_id,newsletter_id)
);
CREATE INDEX mail_queue_idx ON mail_outbox(status,next_attempt_at);
CREATE TABLE notification_types (
 code text PRIMARY KEY, label text NOT NULL, description text NOT NULL, default_enabled boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT true
);
INSERT INTO notification_types(code,label,description,default_enabled) VALUES
 ('document','Document reviews','Upload and review updates',true),('message','Support messages','New replies and conversation updates',true),
 ('account','Account updates','Membership and compliance decisions',true),('funds','Fund activity','Updates about your vault and payments',true),
 ('news','Newsletters','Published network news',false),('update','General updates','Other service announcements',false);
CREATE TABLE notification_preferences (
 user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL REFERENCES notification_types(code), email_enabled boolean NOT NULL,
 PRIMARY KEY(user_id,kind)
);
CREATE TABLE auth_throttle (
 key text PRIMARY KEY, attempts integer NOT NULL DEFAULT 1, window_started_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE staff_permissions (code text PRIMARY KEY,label text NOT NULL);
INSERT INTO staff_permissions VALUES
 ('tickets.review','Review and download submitted documents'),('members.read','View member directory'),
 ('members.suspend','Suspend or return members to pending'),('compliance.review','Perform manual compliance review'),
 ('compliance.approve','Independently decide compliance recommendation'),('configuration.manage','Manage requirement and rejection lists'),
 ('support.manage','Read and respond to support conversations'),('newsletter.manage','Draft and publish newsletters'),
 ('finance.read','Read financial reconciliation'),('finance.pause','Emergency freeze'),('audit.read','Read audit activity'),
 ('staff.manage','Request and approve non-owner staff changes'),('delivery.read','View email delivery queue');
CREATE TABLE staff_roles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE,label text NOT NULL, active boolean NOT NULL DEFAULT true,
 assignable boolean NOT NULL DEFAULT true
);
INSERT INTO staff_roles(code,label,assignable) VALUES ('owner','Platform owner',false),('document_reviewer','Document reviewer',true),
 ('compliance_reviewer','Compliance reviewer',true),('compliance_approver','Compliance approver',true),('support','Support specialist',true),
 ('communications','Communications editor',true),('finance_observer','Finance observer',true),('finance_operator','Finance operator',true),('auditor','Auditor',true);
CREATE TABLE staff_role_permissions (
 role_id uuid NOT NULL REFERENCES staff_roles(id), permission text NOT NULL REFERENCES staff_permissions(code),PRIMARY KEY(role_id,permission)
);
INSERT INTO staff_role_permissions SELECT r.id,p.code FROM staff_roles r CROSS JOIN staff_permissions p WHERE r.code='owner';
INSERT INTO staff_role_permissions SELECT r.id,p.code FROM staff_roles r JOIN staff_permissions p ON
 (r.code='document_reviewer' AND p.code IN ('tickets.review')) OR
 (r.code='compliance_reviewer' AND p.code IN ('members.read','tickets.review','compliance.review')) OR
 (r.code='compliance_approver' AND p.code IN ('members.read','tickets.review','compliance.approve','members.suspend')) OR
 (r.code='support' AND p.code IN ('support.manage')) OR
 (r.code='communications' AND p.code IN ('newsletter.manage','delivery.read')) OR
 (r.code='finance_observer' AND p.code IN ('finance.read')) OR
 (r.code='finance_operator' AND p.code IN ('finance.read','finance.pause')) OR
 (r.code='auditor' AND p.code IN ('audit.read','finance.read','delivery.read'));
CREATE TABLE staff_assignments (
 user_id uuid PRIMARY KEY REFERENCES users(id), role_id uuid NOT NULL REFERENCES staff_roles(id), active boolean NOT NULL DEFAULT true,
 assigned_at timestamptz NOT NULL DEFAULT now()
);
-- Preserve existing administrator access; all newly created administrators require explicit assignment.
INSERT INTO staff_assignments(user_id,role_id) SELECT u.id,r.id FROM users u CROSS JOIN staff_roles r WHERE u.role='admin' AND r.code='owner';
CREATE TABLE staff_changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text NOT NULL CHECK(action IN ('invite','role_change','suspend','reactivate')),
 email text, name text, target_id uuid REFERENCES users(id), role_id uuid REFERENCES staff_roles(id),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 requested_by uuid NOT NULL REFERENCES users(id), decided_by uuid REFERENCES users(id),
 reason text NOT NULL, decision_note text, created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz,
 CHECK(decided_by IS NULL OR decided_by<>requested_by),
 CHECK((action='invite' AND email IS NOT NULL AND name IS NOT NULL AND role_id IS NOT NULL AND target_id IS NULL)
 OR (action='role_change' AND target_id IS NOT NULL AND role_id IS NOT NULL AND email IS NULL)
 OR (action IN ('suspend','reactivate') AND target_id IS NOT NULL AND role_id IS NULL AND email IS NULL))
);
CREATE TABLE staff_invites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), change_id uuid NOT NULL UNIQUE REFERENCES staff_changes(id),
 email text NOT NULL, name text NOT NULL, role_id uuid NOT NULL REFERENCES staff_roles(id),token_hash text NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL, used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE compliance_risk_levels (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL UNIQUE, description text NOT NULL DEFAULT '',
 active boolean NOT NULL DEFAULT true, requires_escalation boolean NOT NULL DEFAULT false
);
INSERT INTO compliance_risk_levels(label,description,requires_escalation) VALUES
 ('Standard','No identified elevated risks based on completed manual assessment',false),
 ('Elevated','Additional review or enhanced due diligence required',true),('High','Escalate for specialist compliance review',true);
CREATE TABLE compliance_checks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL UNIQUE, description text NOT NULL,
 required boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true, sort_order integer NOT NULL DEFAULT 0
);
INSERT INTO compliance_checks(label,description,sort_order) VALUES
 ('Identity assessment','Compare submitted identity documentation to member details and verify authenticity using approved procedures.',10),
 ('Address assessment','Review address evidence according to the approved policy.',20),
 ('Sanctions and PEP review','Record result and evidence reference from an approved screening procedure, not a self-declaration.',30),
 ('Risk assessment','Review geography, purpose and risk factors under the approved policy.',40);
CREATE TABLE compliance_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','approved','declined','returned')),
 risk_id uuid REFERENCES compliance_risk_levels(id), risk_label text,
 recommendation text CHECK(recommendation IN ('approve','decline','return')),
 reviewer_id uuid REFERENCES users(id), approver_id uuid REFERENCES users(id), review_note text, decision_note text,
 created_at timestamptz NOT NULL DEFAULT now(), submitted_at timestamptz, decided_at timestamptz,
 CHECK(approver_id IS NULL OR approver_id<>reviewer_id)
);
CREATE UNIQUE INDEX compliance_open_unique ON compliance_cases(user_id) WHERE status IN ('draft','submitted');
CREATE INDEX compliance_member_idx ON compliance_cases(user_id,created_at DESC);
CREATE TABLE compliance_results (
 case_id uuid NOT NULL REFERENCES compliance_cases(id), check_id uuid NOT NULL REFERENCES compliance_checks(id),
 label_snapshot text NOT NULL, required_snapshot boolean NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('pass','fail','attention')), evidence_ref text NOT NULL,
 PRIMARY KEY(case_id,check_id)
);
-- Existing members must be reassessed before relying on a prior verification.
UPDATE users SET status='pending' WHERE role='member' AND status='verified';
ALTER TABLE mail_outbox ADD COLUMN staff_invite_id uuid REFERENCES staff_invites(id);
ALTER TABLE users ALTER COLUMN newsletter SET DEFAULT false;
CREATE UNIQUE INDEX staff_pending_target_idx ON staff_changes(target_id) WHERE status='pending' AND target_id IS NOT NULL;
CREATE UNIQUE INDEX staff_pending_email_idx ON staff_changes(email) WHERE status='pending' AND email IS NOT NULL;
ALTER TABLE mail_outbox ADD COLUMN notification_kind text REFERENCES notification_types(code);
ALTER TABLE compliance_cases ADD COLUMN identity_fingerprint text;
ALTER TABLE compliance_cases ADD COLUMN documents_fingerprint text;
-- Fingerprints bind a decision to the exact identity fields and current required document policy/evidence.
CREATE FUNCTION member_identity_fingerprint(member uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(name,email,country)::text,'UTF8')),'hex') FROM users WHERE id=member
$$;
CREATE FUNCTION member_documents_fingerprint(member uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT encode(sha256(convert_to(COALESCE(jsonb_agg(jsonb_build_array(r.id,r.title,r.description,r.allowed_mimes,r.max_bytes,u.id) ORDER BY r.id),'[]'::jsonb)::text,'UTF8')),'hex')
 FROM verification_requirements r LEFT JOIN LATERAL (
  SELECT x.id FROM uploads x JOIN tickets t ON t.upload_id=x.id WHERE x.user_id=member AND x.requirement_id=r.id AND x.scan_status='clean' AND t.status='approved' ORDER BY x.created_at DESC,x.id DESC LIMIT 1
 ) u ON true WHERE r.active AND r.required
$$;
CREATE FUNCTION member_compliance_ready(member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM users u JOIN LATERAL (SELECT * FROM compliance_cases WHERE user_id=u.id ORDER BY created_at DESC,id DESC LIMIT 1) c ON true
  JOIN compliance_risk_levels r ON r.id=c.risk_id
  WHERE u.id=member AND u.role='member' AND u.status='verified' AND u.email_verified_at IS NOT NULL
   AND c.status='approved' AND r.active AND NOT r.requires_escalation AND r.label=c.risk_label
   AND c.identity_fingerprint=member_identity_fingerprint(member) AND c.documents_fingerprint=member_documents_fingerprint(member)
   AND EXISTS(SELECT 1 FROM compliance_checks WHERE required AND active)
   AND NOT EXISTS(SELECT 1 FROM compliance_checks k WHERE k.active AND k.required AND NOT EXISTS(SELECT 1 FROM compliance_results z WHERE z.case_id=c.id AND z.check_id=k.id AND z.required_snapshot AND z.label_snapshot=k.label AND z.outcome='pass'))
 )
$$;
