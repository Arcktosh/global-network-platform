ALTER TABLE finance_policy_changes ADD COLUMN cooling_hours int NOT NULL DEFAULT 24 CHECK(cooling_hours BETWEEN 0 AND 720);
CREATE OR REPLACE VIEW active_finance_policies AS SELECT DISTINCT ON (asset_id) * FROM finance_policy_changes WHERE status='approved' ORDER BY asset_id,revision DESC;
UPDATE beneficiaries SET changed_at=now() WHERE state='confirmed' AND changed_at IS NULL;
ALTER TABLE beneficiaries ADD CHECK(state<>'confirmed' OR changed_at IS NOT NULL);

CREATE INDEX journal_source_time ON journal(debit_id,created_at);
CREATE INDEX journal_destination_time ON journal(credit_id,created_at);
CREATE TABLE account_controls(
 account_id uuid PRIMARY KEY REFERENCES accounts(id),
 target numeric(38,0) CHECK(target>0),
 single_max numeric(38,0) CHECK(single_max>0),
 daily_max numeric(38,0) CHECK(daily_max>0 AND daily_max>=single_max),
 CHECK((single_max IS NULL)=(daily_max IS NULL))
);
CREATE TABLE transfer_plans(
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id),
 source_id uuid NOT NULL REFERENCES accounts(id), destination_id uuid NOT NULL REFERENCES accounts(id),
 beneficiary_id uuid REFERENCES beneficiaries(id), cap numeric(38,0) NOT NULL CHECK(cap>0),
 basis_points int CHECK(basis_points BETWEEN 1 AND 10000),
 cadence text NOT NULL CHECK(cadence IN ('once','daily','weekly','monthly')),
 starts_at timestamptz NOT NULL, next_at timestamptz NOT NULL,
 runs int NOT NULL CHECK(runs BETWEEN 1 AND 366), completed int NOT NULL DEFAULT 0 CHECK(completed BETWEEN 0 AND runs),
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','cancelled','completed','stopped')),
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(source_id<>destination_id),
 CHECK(cadence<>'once' OR runs=1), CHECK(basis_points IS NULL OR beneficiary_id IS NULL)
);
CREATE INDEX plans_due ON transfer_plans(next_at) WHERE state='active';
CREATE INDEX plans_member ON transfer_plans(owner_id,state);
CREATE TABLE plan_results(
 plan_id uuid REFERENCES transfer_plans(id), due_at timestamptz, PRIMARY KEY(plan_id,due_at),
 posting uuid UNIQUE REFERENCES journal(id), failure text, CHECK((failure IS NULL)<>(posting IS NULL))
);
CREATE FUNCTION revoke_plans() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NEW.mfa_secret IS DISTINCT FROM OLD.mfa_secret
 OR NEW.mfa_recovery_required OR NEW.status<>'verified' THEN
  UPDATE transfer_plans SET state='cancelled' WHERE owner_id=NEW.id AND state='active';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER revoke_plans AFTER UPDATE OF password_hash,mfa_secret,mfa_recovery_required,status ON users FOR EACH ROW EXECUTE FUNCTION revoke_plans();

CREATE TABLE vendor_invoices(
 id uuid PRIMARY KEY, vendor_id uuid NOT NULL REFERENCES vendor_profiles(id), payer_id uuid NOT NULL REFERENCES users(id),
 beneficiary_id uuid NOT NULL REFERENCES beneficiaries(id), asset_id uuid NOT NULL REFERENCES assets(id),
 amount numeric(38,0) NOT NULL CHECK(amount>0), description text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 posting uuid UNIQUE REFERENCES journal(id), cancelled_at timestamptz, CHECK(posting IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX invoices_payer ON vendor_invoices(payer_id,created_at);
CREATE INDEX invoices_vendor ON vendor_invoices(vendor_id,created_at);
CREATE TABLE payment_cases(
 payment_id uuid PRIMARY KEY REFERENCES journal(id), reason text NOT NULL, opened_at timestamptz NOT NULL DEFAULT now(),
 decision text, reviewer uuid REFERENCES users(id), closed_at timestamptz,
 CHECK((closed_at IS NULL)=(decision IS NULL) AND (decision IS NULL)=(reviewer IS NULL))
);
CREATE TABLE payment_signals(
 payment_id uuid PRIMARY KEY REFERENCES journal(id), score int NOT NULL CHECK(score BETWEEN 1 AND 100),
 factors text[] NOT NULL, reviewer uuid REFERENCES users(id), note text, reviewed_at timestamptz,
 CHECK((reviewed_at IS NULL)=(reviewer IS NULL) AND (note IS NULL)=(reviewer IS NULL))
);
ALTER TABLE journal ADD COLUMN refund_of uuid UNIQUE REFERENCES journal(id),
 ADD CHECK((kind='member_refund')=(refund_of IS NOT NULL));

-- Enforce per-account controls and beneficiary waiting periods for every posting path.
CREATE OR REPLACE FUNCTION apply_posting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d accounts%ROWTYPE; c accounts%ROWTYPE; limits account_controls%ROWTYPE;
BEGIN
 PERFORM id FROM accounts WHERE id IN (NEW.debit_id,NEW.credit_id) ORDER BY id FOR UPDATE;
 SELECT * INTO STRICT d FROM accounts WHERE id=NEW.debit_id;
 SELECT * INTO STRICT c FROM accounts WHERE id=NEW.credit_id;
 IF d.asset_id<>NEW.asset_id OR c.asset_id<>NEW.asset_id THEN RAISE EXCEPTION 'asset mismatch'; END IF;
 IF d.kind IN ('payment','pocket','vault') THEN
  SELECT * INTO limits FROM account_controls WHERE account_id=d.id;
  IF NEW.amount>limits.single_max OR NEW.amount+COALESCE((SELECT sum(amount) FROM journal WHERE debit_id=d.id AND created_at>=now()-interval '24 hours'),0)>limits.daily_max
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
  WHERE b.id=NEW.beneficiary_id AND b.changed_at+p.cooling_hours*interval '1 hour'<=now()
 ) THEN RAISE EXCEPTION 'beneficiary waiting period'; END IF;
 IF (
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
CREATE OR REPLACE VIEW financial_exceptions AS
 WITH movements AS (SELECT debit_id id,-amount delta FROM journal UNION ALL SELECT credit_id,amount FROM journal),
 totals AS (SELECT id,sum(delta) expected FROM movements GROUP BY id),
 holds AS (SELECT user_id,asset_id,sum(amount) expected FROM orders WHERE status='queued' GROUP BY user_id,asset_id),
 activity AS (SELECT actor_id,asset_id,count(*) n FROM journal WHERE actor_id IS NOT NULL AND created_at>=now()-interval '24 hours'
 AND kind IN ('vault_to_payment','payment_to_vault','member_transfer','member_refund','account_transfer','purchase_hold') GROUP BY actor_id,asset_id)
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
