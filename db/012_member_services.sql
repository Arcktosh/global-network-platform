CREATE TABLE basket_items(
 member_id uuid REFERENCES users(id),item_id uuid REFERENCES catalog_items(id),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000),PRIMARY KEY(member_id,item_id)
);
ALTER TABLE catalog_items ADD COLUMN subscription boolean NOT NULL DEFAULT false;
ALTER TABLE transfer_plans ADD COLUMN listing uuid REFERENCES catalog_items(id);
ALTER TABLE vendor_invoices ADD COLUMN subscription_plan uuid REFERENCES transfer_plans(id);
CREATE TABLE order_lines(
 invoice_id uuid REFERENCES vendor_invoices(id),item_id uuid REFERENCES catalog_items(id),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000),unit_price numeric(38,0) NOT NULL CHECK(unit_price>0),
 PRIMARY KEY(invoice_id,item_id)
);
INSERT INTO order_lines SELECT id,item_id,quantity,amount/quantity FROM vendor_invoices WHERE item_id IS NOT NULL;
CREATE FUNCTION record_single_item() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 INSERT INTO order_lines VALUES(NEW.id,NEW.item_id,NEW.quantity,NEW.amount/NEW.quantity);
 RETURN NEW;
END; $$;
CREATE TRIGGER record_single_item AFTER INSERT ON vendor_invoices FOR EACH ROW WHEN(NEW.item_id IS NOT NULL) EXECUTE FUNCTION record_single_item();
CREATE TABLE order_events(
 invoice_id uuid REFERENCES vendor_invoices(id),stage text CHECK(stage IN ('accepted','fulfilled','received')),
 actor uuid NOT NULL REFERENCES users(id),note text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(invoice_id,stage)
);

CREATE TABLE payment_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),link_id uuid NOT NULL REFERENCES beneficiaries(id),
 asset_id uuid NOT NULL REFERENCES assets(id),amount numeric(38,0) NOT NULL CHECK(amount>0),memo text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','declined','cancelled','paid')),
 posting uuid UNIQUE REFERENCES journal(id),CHECK((state='paid')=(posting IS NOT NULL))
);
CREATE INDEX requests_by_link ON payment_requests(link_id,created_at);
CREATE TABLE account_shares(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL,account_id uuid NOT NULL,
 partner_id uuid NOT NULL REFERENCES users(id),mode text NOT NULL CHECK(mode IN ('view','propose','joint')),
 state text NOT NULL DEFAULT 'invited' CHECK(state IN ('invited','active','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(),CHECK(owner_id<>partner_id),
 FOREIGN KEY(owner_id,account_id) REFERENCES payment_accounts(user_id,id)
);
CREATE UNIQUE INDEX current_share ON account_shares(account_id,partner_id) WHERE state<>'revoked';
CREATE UNIQUE INDEX joint_share ON account_shares(account_id) WHERE mode='joint' AND state<>'revoked';
CREATE TABLE payment_proposals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),share_id uuid NOT NULL REFERENCES account_shares(id),
 link_id uuid NOT NULL REFERENCES beneficiaries(id),asset_id uuid NOT NULL REFERENCES assets(id),
 amount numeric(38,0) NOT NULL CHECK(amount>0),expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','declined','paid')),
 posting uuid UNIQUE REFERENCES journal(id),CHECK((state='paid')=(posting IS NOT NULL))
);
-- The same database guard applies to direct payments, plans, invoice payments and payroll.
CREATE FUNCTION guard_joint_debit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE joint uuid;
BEGIN
 SELECT s.id INTO joint FROM accounts a JOIN account_shares s ON s.account_id=a.payment_account
 WHERE a.id=NEW.debit_id AND s.mode='joint' AND s.state='active';
 IF joint IS NOT NULL AND NOT EXISTS(SELECT FROM payment_proposals p WHERE p.share_id=joint
  AND NEW.reference='proposal:'||p.id AND NEW.beneficiary_id=p.link_id AND NEW.amount=p.amount
  AND NEW.asset_id=p.asset_id AND p.state='pending' AND p.expires_at>clock_timestamp())
 THEN RAISE EXCEPTION 'joint approval required'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER guard_joint BEFORE INSERT ON journal FOR EACH ROW WHEN(NEW.kind<>'transfer_fee') EXECUTE FUNCTION guard_joint_debit();
CREATE TABLE nominations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL,account_id uuid NOT NULL,
 nominee_id uuid NOT NULL REFERENCES users(id),state text NOT NULL DEFAULT 'invited'
 CHECK(state IN ('invited','accepted','claimed','reviewed','referred','declined','revoked')),
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(owner_id<>nominee_id),
 FOREIGN KEY(owner_id,account_id) REFERENCES payment_accounts(user_id,id)
);
CREATE UNIQUE INDEX one_nomination ON nominations(account_id) WHERE state NOT IN ('revoked','declined');
CREATE TABLE nomination_reviews(
 id uuid PRIMARY KEY,nomination_id uuid NOT NULL REFERENCES nominations(id),reviewer uuid NOT NULL REFERENCES users(id),
 decision text NOT NULL CHECK(decision IN ('reviewed','referred','declined')),note bytea NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(nomination_id,reviewer)
);
INSERT INTO staff_permissions VALUES('succession.review','Review succession claims without payment authority');
INSERT INTO staff_role_permissions SELECT id,'succession.review' FROM staff_roles WHERE code='owner';

CREATE TABLE dashboard_widgets(code text PRIMARY KEY,label text NOT NULL,sort_order integer NOT NULL);
INSERT INTO dashboard_widgets VALUES ('vault','Vault balance',1),('payment','Payment balance',2),
 ('documents','Required documents',3),('checklist','Verification checklist',4),('news','Recent updates',5);
CREATE TABLE dashboard_layout(member_id uuid PRIMARY KEY REFERENCES users(id),widgets text[] NOT NULL);
CREATE TABLE daily_reports(
 run_id uuid REFERENCES reconciliation_runs(id),asset_id uuid REFERENCES assets(id),
 member_total numeric NOT NULL,fee_total numeric NOT NULL,net numeric NOT NULL,
 differences integer NOT NULL,postings bigint NOT NULL,PRIMARY KEY(run_id,asset_id)
);
CREATE TABLE push_devices(
 id uuid PRIMARY KEY,member_id uuid NOT NULL REFERENCES users(id),endpoint_hash text UNIQUE NOT NULL,
 data bytea NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),last_sent timestamptz,
 attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX latest_member_alert ON alerts(user_id,created_at DESC);
ALTER TABLE vendor_invoices ADD COLUMN cart_digest text;

-- Recovery invalidates delivery credentials and unsigned pending decisions.
CREATE FUNCTION reset_device_access() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF OLD.password_hash IS DISTINCT FROM NEW.password_hash OR OLD.mfa_secret IS DISTINCT FROM NEW.mfa_secret
    OR NEW.mfa_recovery_required OR NEW.status='suspended' THEN
  DELETE FROM push_devices WHERE member_id=NEW.id;
  UPDATE payment_proposals p SET state='declined' FROM account_shares s
   WHERE s.id=p.share_id AND NEW.id IN(s.owner_id,s.partner_id) AND p.state='pending';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER reset_device_access AFTER UPDATE OF password_hash,mfa_secret,mfa_recovery_required,status ON users
 FOR EACH ROW EXECUTE FUNCTION reset_device_access();
