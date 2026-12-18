-- Fail closed: each asset needs an independently approved policy before new member commands.
INSERT INTO staff_permissions VALUES
 ('finance.policy','Propose or independently approve financial controls'),
 ('finance.review','Review high-value reserved purchases'),
 ('finance.reconcile','Capture internal reconciliation and acknowledge exceptions'),
 ('access.review','Review another administrator’s effective access');
INSERT INTO staff_role_permissions SELECT id,p.code FROM staff_roles CROSS JOIN staff_permissions p WHERE staff_roles.code='owner' AND p.code IN ('finance.policy','finance.review','finance.reconcile','access.review');
INSERT INTO staff_role_permissions SELECT id,'finance.review' FROM staff_roles WHERE code='finance_operator';
INSERT INTO staff_role_permissions SELECT id,p FROM staff_roles CROSS JOIN unnest(ARRAY['finance.reconcile','access.review']) p WHERE code='auditor';
CREATE TABLE finance_policy_changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 asset_id uuid NOT NULL REFERENCES assets(id), base_id uuid REFERENCES finance_policy_changes(id),
 enabled boolean NOT NULL, transfer_max numeric(38,0) NOT NULL CHECK(transfer_max>0),
 transfer_daily numeric(38,0) NOT NULL CHECK(transfer_daily>=transfer_max),
 purchase_max numeric(38,0) NOT NULL CHECK(purchase_max>0),
 purchase_daily numeric(38,0) NOT NULL CHECK(purchase_daily>=purchase_max),
 review_threshold numeric(38,0) NOT NULL CHECK(review_threshold>0 AND review_threshold<=purchase_max),
 review_hours integer NOT NULL CHECK(review_hours BETWEEN 1 AND 720),
 activity_count integer NOT NULL CHECK(activity_count BETWEEN 1 AND 100000),
 requested_by uuid NOT NULL REFERENCES users(id), reason text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 decided_by uuid REFERENCES users(id), decision_note text, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='pending' AND decided_by IS NULL AND decision_note IS NULL AND decided_at IS NULL) OR
 (status<>'pending' AND decided_by IS NOT NULL AND decided_by<>requested_by AND decision_note IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE UNIQUE INDEX finance_policy_pending ON finance_policy_changes(asset_id) WHERE status='pending';
CREATE VIEW active_finance_policies AS SELECT DISTINCT ON (asset_id) * FROM finance_policy_changes WHERE status='approved' ORDER BY asset_id,revision DESC;
CREATE FUNCTION finance_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status<>'pending' OR NEW.status NOT IN ('approved','rejected') OR
 (to_jsonb(NEW)-ARRAY['status','decided_by','decision_note','decided_at'])<>(to_jsonb(OLD)-ARRAY['status','decided_by','decision_note','decided_at'])
 THEN RAISE EXCEPTION 'immutable financial policy'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER finance_policy_guard BEFORE UPDATE ON finance_policy_changes FOR EACH ROW EXECUTE FUNCTION finance_policy_guard();

-- Purchase funds are reserved in hold while review proceeds; gateway must not dispatch until released.
CREATE TABLE finance_order_reviews (
 order_id uuid PRIMARY KEY REFERENCES orders(id), policy_id uuid REFERENCES finance_policy_changes(id),
 state text NOT NULL CHECK(state IN ('automatic','pending','first_approved','approved','rejected')),
 due_at timestamptz,
 first_reviewer uuid REFERENCES users(id), first_note text, first_at timestamptz,
 final_reviewer uuid REFERENCES users(id), final_note text, final_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((first_reviewer IS NULL AND first_note IS NULL AND first_at IS NULL) OR
       (first_reviewer IS NOT NULL AND first_note IS NOT NULL AND first_at IS NOT NULL)),
 CHECK((final_reviewer IS NULL AND final_note IS NULL AND final_at IS NULL) OR
       (final_reviewer IS NOT NULL AND final_note IS NOT NULL AND final_at IS NOT NULL)),
 CHECK((state IN ('automatic','pending') AND first_reviewer IS NULL AND final_reviewer IS NULL) OR
       (state='first_approved' AND first_reviewer IS NOT NULL AND final_reviewer IS NULL) OR
       (state='approved' AND first_reviewer IS NOT NULL AND final_reviewer IS NOT NULL AND first_reviewer<>final_reviewer) OR
       (state='rejected' AND final_reviewer IS NOT NULL)),
 CHECK(state<>'automatic' OR policy_id IS NOT NULL)
);
-- Existing queued orders (including potentially in-flight provider orders) require offline reconciliation before release.
-- Pending legacy holds cannot be denied or released online: a provider could already have dispatched them.
INSERT INTO finance_order_reviews(order_id,state,created_at) SELECT id,'pending',created_at FROM orders WHERE status='queued';
CREATE FUNCTION finance_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.order_id<>OLD.order_id OR NEW.policy_id IS DISTINCT FROM OLD.policy_id OR NEW.due_at IS DISTINCT FROM OLD.due_at OR NEW.created_at<>OLD.created_at OR
 OLD.policy_id IS NULL OR NOT ((OLD.state='pending' AND NEW.state IN ('first_approved','rejected')) OR (OLD.state='first_approved' AND NEW.state IN ('approved','rejected'))) OR
 (OLD.first_reviewer IS NOT NULL AND (NEW.first_reviewer,NEW.first_note,NEW.first_at) IS DISTINCT FROM (OLD.first_reviewer,OLD.first_note,OLD.first_at))
 THEN RAISE EXCEPTION 'invalid purchase review transition'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER finance_review_guard BEFORE UPDATE ON finance_order_reviews FOR EACH ROW EXECUTE FUNCTION finance_review_guard();
-- Also enforce the purchase authorization and exact order binding at the ledger boundary.
CREATE FUNCTION governed_order_post() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE o orders%ROWTYPE; r finance_order_reviews%ROWTYPE; d accounts%ROWTYPE; c accounts%ROWTYPE; suffix text;
BEGIN
 IF NEW.kind NOT IN ('purchase_hold','purchase_failed','purchase_settled') THEN RETURN NEW; END IF;
 suffix:=CASE WHEN NEW.kind='purchase_hold' THEN 'hold' ELSE 'final' END;
 IF NEW.reference !~ '^order:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(hold|final)$'
 THEN RAISE EXCEPTION 'invalid order posting reference'; END IF;
 SELECT * INTO STRICT o FROM orders WHERE id=split_part(NEW.reference,':',2)::uuid FOR UPDATE;
 SELECT * INTO STRICT d FROM accounts WHERE id=NEW.debit_id;
 SELECT * INTO STRICT c FROM accounts WHERE id=NEW.credit_id;
 IF NEW.reference<>'order:'||o.id||':'||suffix OR o.status<>'queued' OR o.asset_id<>NEW.asset_id OR o.amount<>NEW.amount OR d.user_id IS DISTINCT FROM o.user_id OR
    (NEW.kind<>'purchase_settled' AND c.user_id IS DISTINCT FROM o.user_id)
 THEN RAISE EXCEPTION 'order posting mismatch'; END IF;
 IF NEW.kind='purchase_hold' THEN
  IF NEW.actor_id IS DISTINCT FROM o.user_id THEN RAISE EXCEPTION 'invalid purchase actor'; END IF;
 ELSE
  SELECT * INTO STRICT r FROM finance_order_reviews WHERE order_id=o.id;
  IF NOT ((r.state IN ('automatic','approved') AND NEW.actor_id IS NULL) OR
    (NEW.kind='purchase_failed' AND r.state='rejected' AND NEW.actor_id=r.final_reviewer)) THEN RAISE EXCEPTION 'purchase not authorized for final posting'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER governed_order_post BEFORE INSERT ON journal FOR EACH ROW EXECUTE FUNCTION governed_order_post();
CREATE INDEX finance_order_review_queue ON finance_order_reviews(state,due_at);
CREATE INDEX journal_actor_activity ON journal(actor_id,asset_id,created_at);
CREATE INDEX orders_member_activity ON orders(user_id,asset_id,created_at);
CREATE INDEX orders_queued_asset ON orders(asset_id,user_id) WHERE status='queued';

-- Operational signals, NOT fraud findings or external proof of reserves.
CREATE VIEW financial_exceptions AS
 WITH movements AS (SELECT debit_id id,-amount delta FROM journal UNION ALL SELECT credit_id,amount FROM journal),
 totals AS (SELECT id,sum(delta) expected FROM movements GROUP BY id),
 holds AS (SELECT user_id,asset_id,sum(amount) expected FROM orders WHERE status='queued' GROUP BY user_id,asset_id),
 activity AS (SELECT actor_id,asset_id,count(*) n FROM journal WHERE actor_id IS NOT NULL AND created_at>=now()-interval '24 hours'
 AND kind IN ('vault_to_payment','payment_to_vault','purchase_hold') GROUP BY actor_id,asset_id)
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
CREATE TABLE reconciliation_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_day date, started_by uuid REFERENCES users(id),
 captured_at timestamptz NOT NULL DEFAULT now(),
 CHECK((run_day IS NULL)<>(started_by IS NULL)), UNIQUE(run_day)
);
CREATE TABLE reconciliation_findings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL REFERENCES reconciliation_runs(id),
 code text NOT NULL, asset_id uuid NOT NULL REFERENCES assets(id), entity_key text NOT NULL, expected text NOT NULL, observed text NOT NULL
);
CREATE INDEX reconciliation_findings_run ON reconciliation_findings(run_id);
CREATE TABLE reconciliation_acknowledgements (
 finding_id uuid PRIMARY KEY REFERENCES reconciliation_findings(id), reviewed_by uuid NOT NULL REFERENCES users(id),
 note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable_reconciliation_runs BEFORE UPDATE OR DELETE ON reconciliation_runs FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER immutable_reconciliation_findings BEFORE UPDATE OR DELETE ON reconciliation_findings FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER immutable_reconciliation_ack BEFORE UPDATE OR DELETE ON reconciliation_acknowledgements FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Access reviews are evidence; remediation is a separate existing dual-control staff-change workflow.
CREATE TABLE staff_access_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), target_id uuid NOT NULL REFERENCES users(id), reviewed_by uuid NOT NULL REFERENCES users(id),
 snapshot jsonb NOT NULL, outcome text NOT NULL CHECK(outcome IN ('retain','remediate')), note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(target_id<>reviewed_by)
);
CREATE INDEX staff_access_review_latest ON staff_access_reviews(target_id,created_at DESC);
CREATE TRIGGER immutable_staff_access_reviews BEFORE UPDATE OR DELETE ON staff_access_reviews FOR EACH ROW EXECUTE FUNCTION immutable_record();

-- Separate monitor view: no user IDs or monetary amounts.
CREATE VIEW governance_health AS SELECT
 (SELECT count(*) FROM financial_exceptions WHERE code IN ('balance_mismatch','asset_net','hold_mismatch','deposit_posting_missing','order_hold_posting_mismatch','order_final_posting_mismatch'))::int AS integrity_exceptions,
 (SELECT count(*) FROM financial_exceptions WHERE code IN ('review_overdue','settlement_overdue','legacy_unresolved','dispatch_blocked'))::int AS overdue_or_legacy_orders,
 (SELECT count(*) FROM financial_exceptions WHERE code='activity_threshold')::int AS activity_signals,
 (SELECT count(*) FROM finance_policy_changes WHERE status='pending')::int AS policy_requests,
 (SELECT count(*) FROM finance_order_reviews WHERE state IN ('pending','first_approved'))::int AS order_reviews,
 (SELECT count(*) FROM assets a WHERE a.active AND NOT EXISTS (SELECT 1 FROM active_finance_policies p WHERE p.asset_id=a.id AND p.enabled))::int AS assets_without_enabled_policy,
 NOT EXISTS(SELECT 1 FROM reconciliation_runs WHERE captured_at>now()-interval '25 hours') AS reconciliation_stale;
