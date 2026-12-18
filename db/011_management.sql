-- Prices are reference values only. Asset quantities always remain in the native ledger.
CREATE TABLE rate_quotes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),base_id uuid NOT NULL REFERENCES assets(id),
 quote_id uuid NOT NULL REFERENCES assets(id),rate numeric(38,18) NOT NULL CHECK(rate>0),
 source text NOT NULL,author uuid NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at),CHECK(base_id<>quote_id)
);
CREATE INDEX rate_history ON rate_quotes(base_id,quote_id,created_at DESC);
CREATE VIEW current_rates AS SELECT * FROM (
 SELECT DISTINCT ON(base_id,quote_id) * FROM rate_quotes ORDER BY base_id,quote_id,created_at DESC,id
) q WHERE expires_at>now();

ALTER TABLE finance_policy_changes ADD COLUMN transfer_fee numeric(38,0) NOT NULL DEFAULT 0 CHECK(transfer_fee>=0 AND transfer_fee<transfer_max);
CREATE OR REPLACE VIEW active_finance_policies AS SELECT DISTINCT ON (asset_id) * FROM finance_policy_changes WHERE status='approved' ORDER BY asset_id,revision DESC;
ALTER TABLE transfer_plans ADD COLUMN authorized_fee numeric(38,0) NOT NULL DEFAULT 0 CHECK(authorized_fee>=0);
ALTER TABLE accounts DROP CONSTRAINT accounts_check, ADD CONSTRAINT accounts_check CHECK(
 (kind IN ('custody','settled','fees') AND user_id IS NULL) OR
 (kind IN ('vault','payment','hold','pocket') AND user_id IS NOT NULL));
ALTER TABLE journal ADD COLUMN fee_amount numeric(38,0) NOT NULL DEFAULT 0 CHECK(fee_amount>=0 AND (kind='member_transfer' OR fee_amount=0)),
 ADD COLUMN fee_for uuid UNIQUE REFERENCES journal(id), ADD CHECK((kind='transfer_fee')=(fee_for IS NOT NULL));

CREATE TABLE spend_holds(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),member_id uuid NOT NULL REFERENCES users(id),
 mode text NOT NULL CHECK(mode IN ('frozen','own_only')),reason text NOT NULL,
 placed_by uuid NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),
 released_by uuid REFERENCES users(id),released_at timestamptz,release_note text,
 CHECK(released_by IS DISTINCT FROM placed_by),CHECK((released_at IS NULL)=(released_by IS NULL) AND (release_note IS NULL)=(released_by IS NULL))
);
CREATE UNIQUE INDEX current_hold ON spend_holds(member_id) WHERE released_at IS NULL;

CREATE TABLE pay_batches(
 id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES users(id),asset_id uuid NOT NULL REFERENCES assets(id),
 label text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX batch_label ON pay_batches(owner_id,lower(label));
CREATE TABLE pay_items(batch_id uuid REFERENCES pay_batches(id),posting uuid UNIQUE REFERENCES journal(id),PRIMARY KEY(batch_id,posting));
CREATE TABLE catalog_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),vendor_id uuid NOT NULL REFERENCES vendor_profiles(id),
 asset_id uuid NOT NULL REFERENCES assets(id),title text NOT NULL,description text NOT NULL,
 price numeric(38,0) NOT NULL CHECK(price>0),created_at timestamptz NOT NULL DEFAULT now(),retired_at timestamptz
);
CREATE INDEX vendor_products ON catalog_items(vendor_id) WHERE retired_at IS NULL;
ALTER TABLE vendor_invoices ADD COLUMN item_id uuid REFERENCES catalog_items(id),ADD COLUMN quantity int CHECK(quantity BETWEEN 1 AND 1000),
 ADD CHECK((item_id IS NULL)=(quantity IS NULL));

ALTER TABLE verification_requirements ADD COLUMN valid_days int CHECK(valid_days BETWEEN 1 AND 3650);
CREATE VIEW document_deadlines AS SELECT DISTINCT ON(u.user_id,r.id) u.user_id,r.id requirement_id,t.id ticket_id,r.title,
 t.reviewed_at+r.valid_days*interval '1 day' expires_at,
 t.reviewed_at+(r.valid_days-least(p.reminder_days,r.valid_days/2))*interval '1 day' warn_at
 FROM verification_requirements r JOIN uploads u ON u.requirement_id=r.id JOIN tickets t ON t.upload_id=u.id CROSS JOIN assurance_policy p
 WHERE r.active AND t.status='approved' AND u.scan_status='clean' AND r.valid_days IS NOT NULL
 ORDER BY u.user_id,r.id,u.created_at DESC,u.id DESC;
CREATE TABLE renewal_notifications(ticket_id uuid REFERENCES tickets(id),expires_at timestamptz,stage text CHECK(stage IN ('due','expired')),
 sent_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(ticket_id,expires_at,stage));
CREATE FUNCTION current_documents(member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT FROM document_deadlines d JOIN verification_requirements r ON r.id=d.requirement_id
 WHERE d.user_id=member AND r.required AND d.expires_at<=now())
$$;

CREATE TABLE organizations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),display_name text NOT NULL,legal_name text NOT NULL,contact text NOT NULL,
 member_label text NOT NULL,theme text NOT NULL CHECK(theme IN ('ocean','plum','forest')),
 created_at timestamptz NOT NULL DEFAULT now(),created_by uuid REFERENCES users(id)
);
ALTER TABLE platform_brand ADD COLUMN org_id uuid REFERENCES organizations(id);
CREATE TABLE notice_templates(
 kind text PRIMARY KEY REFERENCES notification_types(code),subject text NOT NULL,body text NOT NULL,
 in_app text NOT NULL,updated_by uuid NOT NULL REFERENCES users(id),updated_at timestamptz NOT NULL DEFAULT now()
);

-- Composite roles inherit two existing assignable roles. New composites can never be their own ancestor.
CREATE TABLE role_parents(child uuid REFERENCES staff_roles(id),parent uuid REFERENCES staff_roles(id),
 PRIMARY KEY(child,parent),CHECK(child<>parent));
CREATE VIEW effective_permissions AS WITH RECURSIVE inheritance(child,parent) AS (
 SELECT id,id FROM staff_roles WHERE active
 UNION SELECT i.child,p.parent FROM inheritance i JOIN role_parents p ON p.child=i.parent JOIN staff_roles r ON r.id=p.parent AND r.active
) SELECT DISTINCT i.child AS role_id,g.permission FROM inheritance i JOIN staff_role_permissions g ON g.role_id=i.parent;
CREATE FUNCTION compose_role(title text,a uuid,b uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE child_id uuid:=gen_random_uuid();
BEGIN
 IF (SELECT count(*) FROM staff_roles WHERE id IN (a,b) AND active AND assignable)<>2
 OR EXISTS(SELECT FROM effective_permissions WHERE role_id IN(a,b) AND permission IN ('staff.manage','finance.policy'))
 OR (SELECT count(DISTINCT permission) FROM effective_permissions WHERE role_id IN(a,b) AND permission IN ('compliance.review','compliance.approve'))=2
 THEN RAISE EXCEPTION 'incompatible roles'; END IF;
 INSERT INTO staff_roles(id,code,label) VALUES(child_id,'composite_'||child_id,title);
 INSERT INTO role_parents VALUES(child_id,a),(child_id,b);
 RETURN child_id;
END; $$;
REVOKE ALL ON FUNCTION compose_role(text,uuid,uuid) FROM PUBLIC;
CREATE OR REPLACE VIEW staff_review_schedule AS
 SELECT u.id AS target_id,u.name,u.email,b.snapshot,k.outcome,k.note,k.reviewed_by,k.created_at AS reviewed_at,
 COALESCE(k.snapshot=b.snapshot,false) AS unchanged,
 k.created_at+p.access_review_days*interval '1 day' AS review_due_at,
 CASE WHEN k.id IS NULL THEN 'never_reviewed' WHEN k.snapshot<>b.snapshot THEN 'changed'
      WHEN k.outcome='remediate' THEN 'remediation' WHEN k.created_at+p.access_review_days*interval '1 day'<=now() THEN 'overdue' ELSE 'current' END AS review_state
 FROM users u JOIN staff_assignments s ON s.user_id=u.id JOIN staff_roles r ON r.id=s.role_id
 CROSS JOIN LATERAL(SELECT jsonb_build_object('role_id',r.id,'role',r.label,'assignment_active',s.active,'role_active',r.active,'status',u.status,'assigned_at',s.assigned_at,'mfa_enabled',u.mfa_secret IS NOT NULL,'recovery_required',u.mfa_recovery_required,'passkey_enrolled',EXISTS(SELECT 1 FROM passkeys k WHERE k.user_id=u.id),'permissions',ARRAY(SELECT p.permission FROM effective_permissions p WHERE p.role_id=r.id ORDER BY p.permission)) snapshot) b
 LEFT JOIN LATERAL(SELECT * FROM staff_access_reviews WHERE target_id=u.id ORDER BY created_at DESC,id DESC LIMIT 1) k ON true
 CROSS JOIN assurance_policy p WHERE u.role='admin';
CREATE OR REPLACE FUNCTION member_compliance_ready(member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT current_documents(member) AND EXISTS(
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
CREATE OR REPLACE FUNCTION apply_posting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d accounts%ROWTYPE; c accounts%ROWTYPE; limits account_controls%ROWTYPE;
BEGIN
 PERFORM id FROM accounts WHERE id IN (NEW.debit_id,NEW.credit_id) ORDER BY id FOR UPDATE;
 SELECT * INTO STRICT d FROM accounts WHERE id=NEW.debit_id;
 SELECT * INTO STRICT c FROM accounts WHERE id=NEW.credit_id;
 IF d.asset_id<>NEW.asset_id OR c.asset_id<>NEW.asset_id THEN RAISE EXCEPTION 'asset mismatch'; END IF;
 IF d.kind IN ('payment','pocket','vault') THEN
  IF EXISTS(SELECT FROM spend_holds WHERE member_id=d.user_id AND released_at IS NULL AND
   (mode='frozen' OR NEW.kind NOT IN ('account_transfer','payment_to_vault','vault_to_payment')))
  THEN RAISE EXCEPTION 'spending restricted'; END IF;
  SELECT * INTO limits FROM account_controls WHERE account_id=d.id;
  IF NEW.amount+NEW.fee_amount>limits.single_max OR NEW.amount+NEW.fee_amount+COALESCE((SELECT sum(amount) FROM journal WHERE debit_id=d.id AND created_at>=now()-interval '24 hours'),0)>limits.daily_max
  THEN RAISE EXCEPTION 'account spending limit'; END IF;
 END IF;
 IF NEW.kind IN ('account_transfer','member_transfer','member_refund') THEN
  IF NEW.actor_id IS DISTINCT FROM d.user_id OR
    (SELECT value FROM settings WHERE key='funds_paused') IS DISTINCT FROM 'false'::jsonb OR
    EXISTS(SELECT 1 FROM users u WHERE u.id IN (d.user_id,c.user_id) AND
      (u.status<>'verified' OR u.mfa_secret IS NULL OR u.mfa_recovery_required OR NOT terms_current(u.id) OR NOT member_compliance_ready(u.id))) OR
    NOT EXISTS(SELECT 1 FROM assets a JOIN active_finance_policies p ON p.asset_id=a.id WHERE a.id=NEW.asset_id AND a.active AND p.enabled) OR
    EXISTS(SELECT 1 FROM payment_accounts p WHERE p.id IN (d.payment_account,c.payment_account) AND p.archived_at IS NOT NULL)
  THEN RAISE EXCEPTION 'restricted transfer'; END IF;
 END IF;
 IF NEW.kind='member_transfer' AND NOT EXISTS(
  SELECT FROM beneficiaries b JOIN active_finance_policies p ON p.asset_id=NEW.asset_id
  WHERE b.id=NEW.beneficiary_id AND p.transfer_fee=NEW.fee_amount AND b.changed_at+p.cooling_hours*interval '1 hour'<=now()
 ) THEN RAISE EXCEPTION 'beneficiary waiting period'; END IF;
 IF (
  (NEW.kind='transfer_fee' AND c.kind='fees' AND EXISTS(
   SELECT FROM journal j WHERE j.id=NEW.fee_for AND j.kind='member_transfer' AND j.fee_amount=NEW.amount AND j.debit_id=d.id AND j.actor_id=NEW.actor_id)) OR
  (NEW.kind='member_refund' AND d.kind='payment' AND c.kind='payment' AND EXISTS(
    SELECT FROM journal j JOIN accounts a ON a.id=j.debit_id WHERE j.id=NEW.refund_of
    AND j.kind='member_transfer' AND j.credit_id=d.id AND a.user_id=c.user_id
    AND j.amount=NEW.amount AND j.asset_id=NEW.asset_id)) OR
  (NEW.kind='account_transfer' AND d.user_id=c.user_id AND d.kind IN ('vault','payment','pocket') AND c.kind IN ('vault','payment','pocket') AND 'pocket' IN (d.kind,c.kind)) OR
  (NEW.kind='member_transfer' AND d.kind IN ('payment','pocket') AND c.kind='payment' AND
   EXISTS(SELECT 1 FROM beneficiaries b WHERE b.id=NEW.beneficiary_id AND b.sender=d.user_id AND b.recipient=c.user_id AND b.state='confirmed' AND (b.source_account IS NULL OR b.source_account=d.payment_account)
   AND (b.vendor_id IS NULL OR EXISTS(SELECT FROM vendor_profiles v WHERE v.id=b.vendor_id AND v.user_id=b.recipient AND v.state='approved')))) OR
  (NEW.kind='deposit' AND d.kind='custody' AND c.kind='vault') OR
  (NEW.kind='vault_to_payment' AND d.kind='vault' AND c.kind='payment' AND d.user_id=c.user_id) OR
  (NEW.kind='payment_to_vault' AND d.kind='payment' AND c.kind='vault' AND d.user_id=c.user_id) OR
  (NEW.kind='purchase_hold' AND d.kind='payment' AND c.kind='hold' AND d.user_id=c.user_id) OR
  (NEW.kind='purchase_failed' AND d.kind='hold' AND c.kind='payment' AND d.user_id=c.user_id) OR
  (NEW.kind='purchase_settled' AND d.kind='hold' AND c.kind='settled')
 ) IS NOT TRUE THEN RAISE EXCEPTION 'invalid posting'; END IF;
 IF d.kind<>'custody' AND d.balance<NEW.amount THEN RAISE EXCEPTION 'insufficient funds' USING ERRCODE='P0001'; END IF;
 UPDATE accounts SET balance=balance-NEW.amount WHERE id=d.id;
 UPDATE accounts SET balance=balance+NEW.amount WHERE id=c.id;
 RETURN NEW;
END; $$;
-- Post the fee in the same transaction. Uniqueness on fee_for prevents a second charge.
CREATE FUNCTION post_fee() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE revenue uuid;
BEGIN
 INSERT INTO accounts(asset_id,kind) VALUES(NEW.asset_id,'fees') ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT revenue FROM accounts WHERE asset_id=NEW.asset_id AND kind='fees';
 INSERT INTO journal(asset_id,debit_id,credit_id,amount,kind,reference,actor_id,fee_for)
 VALUES(NEW.asset_id,NEW.debit_id,revenue,NEW.fee_amount,'transfer_fee','fee:'||NEW.id,NEW.actor_id,NEW.id);
 RETURN NEW;
END; $$;
CREATE TRIGGER post_fee AFTER INSERT ON journal FOR EACH ROW WHEN(NEW.fee_amount>0) EXECUTE FUNCTION post_fee();
