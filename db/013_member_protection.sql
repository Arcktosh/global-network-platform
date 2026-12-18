-- Independent of staff holds. Only a decision on a live request can lift a member freeze.
CREATE TABLE member_freezes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 member_id uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 released_at timestamptz
);
CREATE UNIQUE INDEX active_member_freeze ON member_freezes(member_id) WHERE released_at IS NULL;
CREATE TABLE release_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 freeze_id uuid NOT NULL REFERENCES member_freezes(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '24 hours',
 decision text CHECK(decision IN ('withdrawn','expired','denied','approved','invalidated')),
 reviewer uuid REFERENCES users(id),
 decided_at timestamptz,
 CHECK (expires_at>created_at),
 CHECK ((decision IS NULL)=(decided_at IS NULL)),
 CHECK ((reviewer IS NOT NULL)=coalesce(decision IN ('approved','denied'),false))
);
CREATE UNIQUE INDEX pending_release ON release_requests(freeze_id) WHERE decision IS NULL;
CREATE INDEX member_security_activity ON audit_log(actor_id,created_at DESC,id DESC);
CREATE FUNCTION decide_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF OLD.decision IS NOT NULL OR NEW.decision IS NULL THEN RAISE EXCEPTION 'invalid release transition'; END IF;
 NEW.decided_at=clock_timestamp();
 IF NEW.decision IN ('approved','denied') THEN
  IF NEW.expires_at<=NEW.decided_at OR NOT EXISTS (
   SELECT FROM users u JOIN staff_assignments a ON a.user_id=u.id JOIN staff_roles r ON r.id=a.role_id
   JOIN effective_permissions p ON p.role_id=r.id
   WHERE u.id=NEW.reviewer AND u.role='admin' AND u.status='verified' AND a.active AND r.active
    AND p.permission='members.suspend' AND u.mfa_secret IS NOT NULL AND NOT u.mfa_recovery_required
    AND u.email_verified_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'invalid release transition'; END IF;
  IF NEW.decision='approved' THEN
   UPDATE member_freezes SET released_at=NEW.decided_at
    WHERE id=OLD.freeze_id AND released_at IS NULL AND member_id<>NEW.reviewer;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid release transition'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER decide_release BEFORE UPDATE ON release_requests FOR EACH ROW EXECUTE FUNCTION decide_release();

CREATE FUNCTION invalidate_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF OLD.password_hash IS DISTINCT FROM NEW.password_hash OR OLD.mfa_secret IS DISTINCT FROM NEW.mfa_secret
    OR NEW.mfa_recovery_required OR NEW.status='suspended' THEN
  UPDATE release_requests r SET decision='invalidated' FROM member_freezes f
   WHERE r.freeze_id=f.id AND f.member_id=NEW.id AND f.released_at IS NULL AND r.decision IS NULL;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER invalidate_release AFTER UPDATE OF password_hash,mfa_secret,mfa_recovery_required,status ON users
 FOR EACH ROW EXECUTE FUNCTION invalidate_release();

-- Serialize with member actions even for postings outside the interactive command path.
CREATE FUNCTION protect_member_debit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE owner_id uuid;
BEGIN
 SELECT user_id INTO owner_id FROM accounts WHERE id=NEW.debit_id AND kind IN ('vault','payment','pocket');
 IF owner_id IS NOT NULL THEN
  PERFORM id FROM users WHERE id=owner_id FOR SHARE;
  IF EXISTS(SELECT FROM member_freezes WHERE member_id=owner_id AND released_at IS NULL)
   THEN RAISE EXCEPTION 'spending restricted'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER check_member_freeze BEFORE INSERT ON journal FOR EACH ROW EXECUTE FUNCTION protect_member_debit();
REVOKE ALL ON FUNCTION protect_member_debit(),invalidate_release(),decide_release() FROM PUBLIC;
