-- Stable, non-sequential member references for payee invitations.
ALTER TABLE users ADD COLUMN member_no text NOT NULL UNIQUE DEFAULT upper(left(replace(gen_random_uuid()::text,'-',''),16));
INSERT INTO staff_permissions VALUES
 ('membership.configure','Manage member fields and agreements'),
 ('membership.private','Read additional member information'),
 ('vendors.review','Review vendor applications'),
 ('membership.report','Read aggregate membership reports');
INSERT INTO staff_role_permissions SELECT r.id,p.code FROM staff_roles r CROSS JOIN staff_permissions p
 WHERE r.code='owner' AND p.code IN ('membership.configure','membership.private','vendors.review','membership.report');
CREATE TABLE member_fields (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),label text NOT NULL,
 scope text NOT NULL CHECK(scope IN ('registration','profile','both')),
 kind text NOT NULL CHECK(kind IN ('text','date','select','tel')),
 choices text[] NOT NULL, required boolean NOT NULL, sort_order int NOT NULL,
 active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((kind='select')=(cardinality(choices)>0))
);
CREATE UNIQUE INDEX field_label ON member_fields(lower(label)) WHERE active;
CREATE TABLE member_answers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users(id),
 field_id uuid NOT NULL REFERENCES member_fields(id), value bytea NOT NULL, UNIQUE(user_id,field_id)
);
CREATE TABLE member_agreements(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text NOT NULL,version integer NOT NULL CHECK(version>0),
 body text NOT NULL,digest text NOT NULL,author uuid NOT NULL REFERENCES users(id),
 published_at timestamptz NOT NULL DEFAULT now(), retired_at timestamptz
);
CREATE UNIQUE INDEX agreement_version ON member_agreements(lower(title),version);
CREATE UNIQUE INDEX agreement_current ON member_agreements(lower(title)) WHERE retired_at IS NULL;
CREATE TABLE agreement_receipts(
 user_id uuid REFERENCES users(id),agreement_id uuid REFERENCES member_agreements(id),
 accepted_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,agreement_id)
);
CREATE TRIGGER immutable_receipt BEFORE UPDATE OR DELETE ON agreement_receipts FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE FUNCTION terms_current(member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT FROM member_agreements a WHERE retired_at IS NULL AND NOT EXISTS
  (SELECT FROM agreement_receipts r WHERE r.user_id=member AND r.agreement_id=a.id))
$$;
CREATE TABLE vendor_profiles(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users(id),
 business_name text NOT NULL, description text NOT NULL, registration bytea NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','declined','suspended')),
 created_at timestamptz NOT NULL DEFAULT now(),note text,reviewer uuid REFERENCES users(id),reviewed_at timestamptz,
 CHECK(reviewer IS DISTINCT FROM user_id),
 CHECK((state='pending' AND reviewer IS NULL AND reviewed_at IS NULL AND note IS NULL)
 OR (state<>'pending' AND reviewer IS NOT NULL AND reviewed_at IS NOT NULL AND note IS NOT NULL))
);
CREATE UNIQUE INDEX one_vendor ON vendor_profiles(user_id) WHERE state<>'declined';
CREATE UNIQUE INDEX approved_business_name ON vendor_profiles(lower(business_name)) WHERE state='approved';
CREATE TABLE payment_accounts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 label text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),archived_at timestamptz,
 UNIQUE(user_id,id)
);
CREATE UNIQUE INDEX payment_name ON payment_accounts(user_id,lower(label));
CREATE TABLE beneficiaries(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),sender uuid NOT NULL REFERENCES users(id),
 recipient uuid NOT NULL REFERENCES users(id),vendor_id uuid REFERENCES vendor_profiles(id),
 label text NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','confirmed','removed')),
 created_at timestamptz NOT NULL DEFAULT now(),changed_at timestamptz,
 source_account uuid, FOREIGN KEY(sender,source_account) REFERENCES payment_accounts(user_id,id),
 CHECK(sender<>recipient)
);
CREATE UNIQUE INDEX active_payee ON beneficiaries(sender,recipient,(vendor_id IS NULL)) WHERE state<>'removed';
CREATE INDEX payee_incoming ON beneficiaries(recipient,state);
ALTER TABLE accounts DROP CONSTRAINT accounts_kind_check, DROP CONSTRAINT accounts_check;
ALTER TABLE accounts ADD COLUMN payment_account uuid,
 ADD FOREIGN KEY(user_id,payment_account) REFERENCES payment_accounts(user_id,id),
 ADD CHECK((kind IN ('custody','settled') AND user_id IS NULL) OR (kind IN ('vault','payment','hold','pocket') AND user_id IS NOT NULL)),
 ADD CHECK((kind='pocket')=(payment_account IS NOT NULL));
DROP INDEX member_account_unique;
CREATE UNIQUE INDEX member_account_unique ON accounts(user_id,asset_id,kind) WHERE user_id IS NOT NULL AND kind<>'pocket';
CREATE UNIQUE INDEX named_account_unique ON accounts(payment_account,asset_id) WHERE kind='pocket';
ALTER TABLE journal ADD COLUMN beneficiary_id uuid REFERENCES beneficiaries(id),
 ADD CHECK((kind='member_transfer')=(beneficiary_id IS NOT NULL));
CREATE INDEX internal_payments_by_beneficiary ON journal(beneficiary_id,created_at) WHERE beneficiary_id IS NOT NULL;
CREATE OR REPLACE FUNCTION apply_posting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d accounts%ROWTYPE; c accounts%ROWTYPE;
BEGIN
 PERFORM id FROM accounts WHERE id IN (NEW.debit_id,NEW.credit_id) ORDER BY id FOR UPDATE;
 SELECT * INTO STRICT d FROM accounts WHERE id=NEW.debit_id;
 SELECT * INTO STRICT c FROM accounts WHERE id=NEW.credit_id;
 IF d.asset_id<>NEW.asset_id OR c.asset_id<>NEW.asset_id THEN RAISE EXCEPTION 'asset mismatch'; END IF;
 IF NEW.kind IN ('account_transfer','member_transfer') THEN
  IF NEW.actor_id IS DISTINCT FROM d.user_id OR
    (SELECT value FROM settings WHERE key='funds_paused') IS DISTINCT FROM 'false'::jsonb OR
    EXISTS(SELECT 1 FROM users u WHERE u.id IN (d.user_id,c.user_id) AND
      (u.status<>'verified' OR u.mfa_secret IS NULL OR u.mfa_recovery_required OR NOT terms_current(u.id) OR NOT member_compliance_ready(u.id))) OR
    NOT EXISTS(SELECT 1 FROM assets a JOIN active_finance_policies p ON p.asset_id=a.id WHERE a.id=NEW.asset_id AND a.active AND p.enabled) OR
    EXISTS(SELECT 1 FROM payment_accounts p WHERE p.id IN (d.payment_account,c.payment_account) AND p.archived_at IS NOT NULL)
  THEN RAISE EXCEPTION 'restricted transfer'; END IF;
 END IF;
 IF (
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
CREATE OR REPLACE VIEW financial_exceptions AS
 WITH movements AS (SELECT debit_id id,-amount delta FROM journal UNION ALL SELECT credit_id,amount FROM journal),
 totals AS (SELECT id,sum(delta) expected FROM movements GROUP BY id),
 holds AS (SELECT user_id,asset_id,sum(amount) expected FROM orders WHERE status='queued' GROUP BY user_id,asset_id),
 activity AS (SELECT actor_id,asset_id,count(*) n FROM journal WHERE actor_id IS NOT NULL AND created_at>=now()-interval '24 hours'
 AND kind IN ('vault_to_payment','payment_to_vault','member_transfer','account_transfer','purchase_hold') GROUP BY actor_id,asset_id)
 SELECT 'balance_mismatch'::text code,a.asset_id,a.id::text entity_key,COALESCE(t.expected,0)::text expected,a.balance::text observed FROM accounts a LEFT JOIN totals t ON a.id=t.id WHERE a.balance<>COALESCE(t.expected,0)
 UNION ALL SELECT 'asset_net',asset_id,asset_id::text,'0',sum(balance)::text FROM accounts GROUP BY asset_id HAVING sum(balance)<>0
 UNION ALL SELECT 'hold_mismatch',COALESCE(a.asset_id,h.asset_id),COALESCE(a.user_id,h.user_id)::text,COALESCE(h.expected,0)::text,COALESCE(a.balance,0)::text FROM (SELECT * FROM accounts WHERE kind='hold') a FULL JOIN holds h ON a.user_id=h.user_id AND a.asset_id=h.asset_id WHERE COALESCE(a.balance,0)<>COALESCE(h.expected,0)
 UNION ALL SELECT 'legacy_unresolved',o.asset_id,o.id::text,'offline reconciliation','legacy queued order' FROM orders o LEFT JOIN finance_order_reviews r ON r.order_id=o.id WHERE o.status='queued' AND (r.policy_id IS NULL)
 UNION ALL SELECT 'review_overdue',o.asset_id,o.id::text,r.due_at::text,r.state FROM orders o JOIN finance_order_reviews r ON r.order_id=o.id WHERE o.status='queued' AND r.state IN ('pending','first_approved') AND r.due_at<now()
 UNION ALL SELECT 'settlement_overdue',o.asset_id,o.id::text,(COALESCE(r.final_at,r.created_at)+p.review_hours*interval '1 hour')::text,r.state FROM orders o JOIN finance_order_reviews r ON r.order_id=o.id JOIN finance_policy_changes p ON p.id=r.policy_id WHERE o.status='queued' AND r.state IN ('automatic','approved') AND COALESCE(r.final_at,r.created_at)+p.review_hours*interval '1 hour'<now()
 UNION ALL SELECT 'activity_threshold',a.asset_id,a.actor_id::text,p.activity_count::text,a.n::text FROM activity a JOIN active_finance_policies p ON p.asset_id=a.asset_id WHERE a.n>=p.activity_count
 UNION ALL SELECT 'deposit_posting_missing',d.asset_id,d.transfer_id,d.amount::text,COALESCE(j.amount::text,'missing or incorrect') FROM confirmed_deposits d JOIN deposit_addresses da ON da.id=d.address_id LEFT JOIN journal j ON j.reference='deposit:'||d.asset_id||':'||d.transfer_id AND j.asset_id=d.asset_id AND j.kind='deposit' LEFT JOIN accounts c ON c.id=j.credit_id WHERE j.id IS NULL OR j.amount<>d.amount OR c.user_id IS DISTINCT FROM da.user_id OR c.kind IS DISTINCT FROM 'vault'
 UNION ALL SELECT 'order_hold_posting_mismatch',o.asset_id,o.id::text,o.amount::text,COALESCE(j.amount::text,'missing or incorrect') FROM orders o LEFT JOIN journal j ON j.reference='order:'||o.id||':hold' AND j.asset_id=o.asset_id AND j.kind='purchase_hold' LEFT JOIN accounts d ON d.id=j.debit_id LEFT JOIN accounts c ON c.id=j.credit_id WHERE j.id IS NULL OR j.amount<>o.amount OR d.user_id IS DISTINCT FROM o.user_id OR c.user_id IS DISTINCT FROM o.user_id OR d.kind IS DISTINCT FROM 'payment' OR c.kind IS DISTINCT FROM 'hold'
 UNION ALL SELECT 'order_final_posting_mismatch',o.asset_id,o.id::text,CASE WHEN o.status='queued' THEN 'none' ELSE o.amount::text END,COALESCE(j.amount::text,'missing or incorrect') FROM orders o LEFT JOIN journal j ON j.reference='order:'||o.id||':final' LEFT JOIN accounts d ON d.id=j.debit_id LEFT JOIN accounts c ON c.id=j.credit_id WHERE (o.status='queued' AND j.id IS NOT NULL) OR (o.status<>'queued' AND (j.id IS NULL OR j.asset_id<>o.asset_id OR j.amount<>o.amount OR j.kind<>'purchase_'||o.status OR d.user_id IS DISTINCT FROM o.user_id OR d.kind IS DISTINCT FROM 'hold' OR (o.status='failed' AND (c.user_id IS DISTINCT FROM o.user_id OR c.kind IS DISTINCT FROM 'payment')) OR (o.status='settled' AND c.kind IS DISTINCT FROM 'settled')))
 UNION ALL SELECT 'dispatch_blocked',o.asset_id,o.id::text,'eligible active policy','policy or asset disabled / limit lowered' FROM orders o JOIN finance_order_reviews r ON r.order_id=o.id JOIN assets a ON a.id=o.asset_id LEFT JOIN active_finance_policies p ON p.asset_id=o.asset_id WHERE o.status='queued' AND r.state IN ('automatic','approved') AND (NOT a.active OR p.enabled IS DISTINCT FROM true OR o.amount>p.purchase_max);
