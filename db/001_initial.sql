CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL CHECK(email=lower(email)),
 password_hash text NOT NULL, name text NOT NULL, phone text NOT NULL DEFAULT '', country text NOT NULL DEFAULT '',
 role text NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','suspended')),
 mfa_secret bytea, mfa_pending bytea, mfa_counter bigint NOT NULL DEFAULT -1, newsletter boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
 token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 csrf text NOT NULL, mfa_verified boolean NOT NULL DEFAULT false,
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE TABLE verification_requirements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, description text NOT NULL DEFAULT '',
 allowed_mimes text[] NOT NULL CHECK(cardinality(allowed_mimes)>0 AND allowed_mimes <@ ARRAY['application/pdf','image/jpeg','image/png']::text[]),
 max_bytes integer NOT NULL CHECK(max_bytes BETWEEN 1 AND 10485760),
 required boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true, sort_order integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rejection_reasons (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), label text NOT NULL UNIQUE, active boolean NOT NULL DEFAULT true
);
CREATE TABLE uploads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 requirement_id uuid NOT NULL REFERENCES verification_requirements(id), filename text NOT NULL,
 mime text NOT NULL, byte_size integer NOT NULL, sha256 text NOT NULL, encrypted_data bytea NOT NULL,
 scan_status text NOT NULL CHECK(scan_status IN ('clean','demo','quarantined')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), upload_id uuid NOT NULL UNIQUE REFERENCES uploads(id),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied')),
 reason_id uuid REFERENCES rejection_reasons(id), reason_snapshot text, note text,
 reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='denied' AND reason_id IS NOT NULL AND reason_snapshot IS NOT NULL) OR (status<>'denied' AND reason_id IS NULL)),
 CHECK((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR (status<>'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX uploads_member_requirement ON uploads(user_id,requirement_id,created_at DESC);
CREATE INDEX tickets_status_idx ON tickets(status,created_at);
CREATE TABLE threads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 subject text NOT NULL, status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), thread_id uuid NOT NULL REFERENCES threads(id),
 sender_id uuid NOT NULL REFERENCES users(id), body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_thread_idx ON messages(thread_id,created_at);
CREATE TABLE newsletters (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, body text NOT NULL,
 author_id uuid NOT NULL REFERENCES users(id), published_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE alerts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 title text NOT NULL, body text NOT NULL, kind text NOT NULL,
 read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alerts_user_idx ON alerts(user_id,created_at DESC);
CREATE TABLE audit_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid REFERENCES users(id),
 action text NOT NULL, target_id text, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL);
INSERT INTO settings VALUES ('funds_paused','true'), ('registration_open','true');
CREATE TABLE assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), symbol text NOT NULL, network text NOT NULL,
 scale integer NOT NULL CHECK(scale BETWEEN 0 AND 18), min_confirmations integer NOT NULL CHECK(min_confirmations>0),
 active boolean NOT NULL DEFAULT false, UNIQUE(symbol,network)
);
CREATE TABLE accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id),
 asset_id uuid NOT NULL REFERENCES assets(id), kind text NOT NULL CHECK(kind IN ('vault','payment','hold','custody','settled')),
 balance numeric(38,0) NOT NULL DEFAULT 0,
 CHECK((kind IN ('custody','settled') AND user_id IS NULL) OR (kind IN ('vault','payment','hold') AND user_id IS NOT NULL)),
 CHECK(kind='custody' OR balance>=0)
);
CREATE UNIQUE INDEX member_account_unique ON accounts(user_id,asset_id,kind) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX platform_account_unique ON accounts(asset_id,kind) WHERE user_id IS NULL;
CREATE TABLE journal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), asset_id uuid NOT NULL REFERENCES assets(id),
 debit_id uuid NOT NULL REFERENCES accounts(id), credit_id uuid NOT NULL REFERENCES accounts(id),
 amount numeric(38,0) NOT NULL CHECK(amount>0), kind text NOT NULL, reference text NOT NULL UNIQUE,
 actor_id uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), CHECK(debit_id<>credit_id)
);
CREATE FUNCTION apply_posting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE d accounts%ROWTYPE; c accounts%ROWTYPE;
BEGIN
 PERFORM id FROM accounts WHERE id IN (NEW.debit_id,NEW.credit_id) ORDER BY id FOR UPDATE;
 SELECT * INTO STRICT d FROM accounts WHERE id=NEW.debit_id;
 SELECT * INTO STRICT c FROM accounts WHERE id=NEW.credit_id;
 IF d.asset_id<>NEW.asset_id OR c.asset_id<>NEW.asset_id THEN RAISE EXCEPTION 'asset mismatch'; END IF;
 IF NOT (
  (NEW.kind='deposit' AND d.kind='custody' AND c.kind='vault') OR
  (NEW.kind='vault_to_payment' AND d.kind='vault' AND c.kind='payment' AND d.user_id=c.user_id) OR
  (NEW.kind='payment_to_vault' AND d.kind='payment' AND c.kind='vault' AND d.user_id=c.user_id) OR
  (NEW.kind='purchase_hold' AND d.kind='payment' AND c.kind='hold' AND d.user_id=c.user_id) OR
  (NEW.kind='purchase_failed' AND d.kind='hold' AND c.kind='payment' AND d.user_id=c.user_id) OR
  (NEW.kind='purchase_settled' AND d.kind='hold' AND c.kind='settled')
 ) THEN RAISE EXCEPTION 'invalid posting'; END IF;
 IF d.kind<>'custody' AND d.balance<NEW.amount THEN RAISE EXCEPTION 'insufficient funds' USING ERRCODE='P0001'; END IF;
 UPDATE accounts SET balance=balance-NEW.amount WHERE id=d.id;
 UPDATE accounts SET balance=balance+NEW.amount WHERE id=c.id;
 RETURN NEW;
END; $$;
CREATE TRIGGER journal_post BEFORE INSERT ON journal FOR EACH ROW EXECUTE FUNCTION apply_posting();
CREATE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable record'; END; $$;
CREATE TRIGGER immutable_journal BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TABLE deposit_addresses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 asset_id uuid NOT NULL REFERENCES assets(id), address text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,asset_id), UNIQUE(asset_id,address)
);
CREATE TABLE merchants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, asset_id uuid NOT NULL REFERENCES assets(id),
 destination text NOT NULL, active boolean NOT NULL DEFAULT false
);
CREATE TABLE products (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid NOT NULL REFERENCES merchants(id),
 title text NOT NULL, description text NOT NULL DEFAULT '', amount numeric(38,0) NOT NULL CHECK(amount>0), active boolean NOT NULL DEFAULT false
);
CREATE TABLE orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 asset_id uuid NOT NULL REFERENCES assets(id), product_id uuid NOT NULL REFERENCES products(id),
 product_title text NOT NULL, destination text NOT NULL, amount numeric(38,0) NOT NULL CHECK(amount>0),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','settled','failed')),
 provider_reference text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz
);
CREATE TABLE commands (
 user_id uuid NOT NULL REFERENCES users(id), key uuid NOT NULL, fingerprint text NOT NULL,
 response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,key)
);
CREATE TABLE provider_events (
 event_id text PRIMARY KEY, fingerprint text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE confirmed_deposits (
 asset_id uuid NOT NULL REFERENCES assets(id), transfer_id text NOT NULL, address_id uuid NOT NULL REFERENCES deposit_addresses(id),
 amount numeric(38,0) NOT NULL CHECK(amount>0), confirmations integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(asset_id,transfer_id)
);
