-- Isolated, non-redeemable purchase simulation. No foreign keys to live assets/orders/accounts.
CREATE TABLE sandbox_policy (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), initial_credits numeric(38,0) NOT NULL CHECK(initial_credits>0)
);
INSERT INTO sandbox_policy VALUES(true,10000);
CREATE TABLE sandbox_merchants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, active boolean NOT NULL DEFAULT false
);
CREATE TABLE sandbox_products (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid NOT NULL REFERENCES sandbox_merchants(id),
 title text NOT NULL, description text NOT NULL, price numeric(38,0) NOT NULL CHECK(price>0), active boolean NOT NULL DEFAULT false,
 UNIQUE(merchant_id,title)
);
CREATE TABLE sandbox_wallets(user_id uuid PRIMARY KEY REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sandbox_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES sandbox_wallets(user_id),
 product_id uuid NOT NULL REFERENCES sandbox_products(id), product_title text NOT NULL, merchant_name text NOT NULL,
 amount numeric(38,0) NOT NULL CHECK(amount>0), status text NOT NULL DEFAULT 'held' CHECK(status IN ('held','settled','cancelled','refunded')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sandbox_orders_member_idx ON sandbox_orders(user_id,created_at DESC);
CREATE TABLE sandbox_journal (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id uuid NOT NULL REFERENCES sandbox_wallets(user_id),
 source text NOT NULL, destination text NOT NULL, amount numeric(38,0) NOT NULL CHECK(amount>0), reference text NOT NULL UNIQUE,
 actor_id uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((source='issuance' AND destination='vault') OR
 (source='vault' AND destination='payment') OR (source='payment' AND destination='vault') OR
 (source='payment' AND destination='hold') OR (source='hold' AND destination IN ('payment','spent')) OR (source='spent' AND destination='payment'))
);
CREATE INDEX sandbox_journal_member_idx ON sandbox_journal(user_id,id);
CREATE TRIGGER immutable_sandbox_journal BEFORE UPDATE OR DELETE ON sandbox_journal FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TABLE sandbox_commands (
 user_id uuid NOT NULL REFERENCES sandbox_wallets(user_id), key uuid NOT NULL, fingerprint text NOT NULL,
 response jsonb NOT NULL, PRIMARY KEY(user_id,key)
);
CREATE TABLE sandbox_disputes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id uuid NOT NULL UNIQUE REFERENCES sandbox_orders(id),
 reason text NOT NULL,status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','approved','denied')),
 decision_note text,decided_by uuid REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),decided_at timestamptz
);
-- Enforce wallet serialization and no negative simulated balances at the database boundary.
CREATE FUNCTION sandbox_post_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE available numeric;
BEGIN
 PERFORM user_id FROM sandbox_wallets WHERE user_id=NEW.user_id FOR UPDATE;
 IF NEW.source='issuance' THEN
  IF EXISTS(SELECT 1 FROM sandbox_journal WHERE user_id=NEW.user_id AND source='issuance') THEN RAISE EXCEPTION 'duplicate sandbox issuance'; END IF;
  IF NEW.amount<>(SELECT initial_credits FROM sandbox_policy WHERE id) THEN RAISE EXCEPTION 'invalid sandbox issuance'; END IF;
 ELSE
  SELECT COALESCE(sum(CASE WHEN destination=NEW.source THEN amount ELSE 0 END)-sum(CASE WHEN source=NEW.source THEN amount ELSE 0 END),0)
   INTO available FROM sandbox_journal WHERE user_id=NEW.user_id;
  IF available<NEW.amount THEN RAISE EXCEPTION 'insufficient funds' USING ERRCODE='P0001'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER sandbox_post BEFORE INSERT ON sandbox_journal FOR EACH ROW EXECUTE FUNCTION sandbox_post_guard();
INSERT INTO staff_permissions VALUES ('sandbox.manage','Manage non-redeemable sandbox catalogue and orders'),('support.configure','Manage support priorities and service targets');
INSERT INTO staff_role_permissions SELECT r.id,p.code FROM staff_roles r CROSS JOIN staff_permissions p WHERE r.code='owner' AND p.code IN ('sandbox.manage','support.configure');
INSERT INTO staff_roles(code,label) VALUES ('commerce_operator','Sandbox commerce operator');
INSERT INTO staff_role_permissions SELECT id,'sandbox.manage' FROM staff_roles WHERE code='commerce_operator';

CREATE TABLE support_priorities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL UNIQUE,
 response_hours integer NOT NULL CHECK(response_hours BETWEEN 1 AND 720), active boolean NOT NULL DEFAULT true, sort_order integer NOT NULL DEFAULT 0
);
INSERT INTO support_priorities(label,response_hours,sort_order) VALUES ('Normal',48,10),('High',12,20),('Urgent',4,30);
ALTER TABLE threads ADD COLUMN priority_id uuid REFERENCES support_priorities(id);
ALTER TABLE threads ADD COLUMN assigned_to uuid REFERENCES users(id);
ALTER TABLE threads ADD COLUMN response_due_at timestamptz;
ALTER TABLE threads ADD COLUMN first_response_at timestamptz;
UPDATE threads SET priority_id=(SELECT id FROM support_priorities WHERE label='Normal'),response_due_at=created_at+interval '48 hours';
ALTER TABLE threads ALTER COLUMN priority_id SET NOT NULL;
UPDATE threads t SET first_response_at=(SELECT min(m.created_at) FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.thread_id=t.id AND u.role='admin');
CREATE INDEX support_queue_idx ON threads(status,response_due_at);
CREATE TABLE support_notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),thread_id uuid NOT NULL REFERENCES threads(id),author_id uuid NOT NULL REFERENCES users(id),
 body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE newsletters ADD COLUMN scheduled_at timestamptz;
CREATE INDEX newsletters_schedule_idx ON newsletters(scheduled_at) WHERE published_at IS NULL AND scheduled_at IS NOT NULL;
CREATE TABLE announcement_audiences (
 code text PRIMARY KEY, label text NOT NULL, member_status text CHECK(member_status IN ('pending','verified')), active boolean NOT NULL DEFAULT true
);
INSERT INTO announcement_audiences VALUES ('all','All active members',NULL,true),('pending','Pending verification','pending',true),('verified','Verified members','verified',true);
CREATE TABLE announcements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, body text NOT NULL,
 audience_code text NOT NULL REFERENCES announcement_audiences(code), author_id uuid NOT NULL REFERENCES users(id),
 recipient_count integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform_brand (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), display_name text NOT NULL, member_label text NOT NULL
);
INSERT INTO platform_brand VALUES(true,'Global Network','Member services');
INSERT INTO staff_permissions VALUES ('branding.manage','Manage platform display name and workspace label');
INSERT INTO staff_role_permissions SELECT id,'branding.manage' FROM staff_roles WHERE code='owner';
-- Aggregate operational status; accessible to a dedicated monitor without raw user/ledger records.
CREATE VIEW operations_health AS
 SELECT
 (SELECT count(*) FROM mail_outbox WHERE status IN ('queued','sending'))::integer AS mail_pending,
 (SELECT count(*) FROM mail_outbox WHERE status='failed')::integer AS mail_failed,
 (SELECT count(*) FROM mail_outbox WHERE status IN ('queued','sending') AND next_attempt_at<now()-interval '15 minutes')::integer AS mail_overdue,
 (SELECT count(*) FROM newsletters WHERE published_at IS NULL AND scheduled_at<now()-interval '5 minutes')::integer AS newsletters_overdue,
 (SELECT count(*) FROM threads WHERE status='open' AND first_response_at IS NULL AND response_due_at<now())::integer AS support_overdue,
 (SELECT count(*) FROM orders WHERE status='queued')::integer AS real_orders_queued,
 (SELECT count(*) FROM accounts a LEFT JOIN (
    SELECT id,sum(delta) expected FROM (SELECT debit_id id,-amount delta FROM journal UNION ALL SELECT credit_id,amount FROM journal) m GROUP BY id
  ) t ON a.id=t.id WHERE a.balance<>COALESCE(t.expected,0))::integer AS ledger_mismatches;
