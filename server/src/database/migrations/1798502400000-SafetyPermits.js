export class SafetyPermits1798502400000 {
  name = 'SafetyPermits1798502400000';

  async up(runner) {
    await runner.query(`CREATE TABLE safety_permits (
      permit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      reference uuid NOT NULL UNIQUE,
      work_order_id bigint NOT NULL REFERENCES work_orders(work_order_id),
      crew_id bigint NOT NULL REFERENCES crews(crew_id),
      checklist jsonb NOT NULL CHECK (jsonb_typeof(checklist)='array' AND jsonb_array_length(checklist)>0),
      requester_id bigint NOT NULL REFERENCES users(user_id),
      requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      valid_from timestamptz NOT NULL, valid_until timestamptz NOT NULL CHECK(valid_until>valid_from),
      status text NOT NULL CHECK(status IN ('Submitted','Approved','Rejected','Revoked','Expired','Active','Closed','Cancelled')),
      reviewer_id bigint REFERENCES users(user_id) CHECK(reviewer_id<>requester_id),
      decision text CHECK(decision IN ('Approved','Rejected')), decided_at timestamptz,
      activated_by bigint REFERENCES users(user_id), activated_at timestamptz,
      ended_by bigint REFERENCES users(user_id), ended_at timestamptz, reason varchar(500),
      CHECK ((decision IS NULL)=(reviewer_id IS NULL) AND (decision IS NULL)=(decided_at IS NULL)),
      CHECK (status NOT IN ('Approved','Active','Closed','Revoked') OR decision IS NOT DISTINCT FROM 'Approved'),
      CHECK (status NOT IN ('Active','Closed') OR (activated_at IS NOT NULL AND activated_by IS NOT NULL))
    )`);
    await runner.query("CREATE UNIQUE INDEX permit_live ON safety_permits(work_order_id) WHERE status IN ('Submitted','Approved','Active')");
    // Replace only the original blanket execution block, whose name PostgreSQL generated.
    await runner.query(`DO $permit$ DECLARE old_guard name;
      BEGIN
        SELECT conname INTO STRICT old_guard FROM pg_constraint
        WHERE conrelid='work_orders'::regclass AND contype='c'
          AND pg_get_constraintdef(oid) LIKE '%NOT permit_required%Scheduled%';
        EXECUTE format('ALTER TABLE work_orders DROP CONSTRAINT %I', old_guard);
      END $permit$`);
    await runner.query(`CREATE FUNCTION guard_permitted_execution() RETURNS trigger LANGUAGE plpgsql AS $permit$
      BEGIN
        IF TG_OP='UPDATE' AND OLD.permit_required <> NEW.permit_required THEN
          RAISE EXCEPTION 'Immutable permit requirement' USING ERRCODE='23514';
        END IF;
        IF NEW.permit_required AND NEW.status <> 'Scheduled' THEN
          PERFORM 1 FROM safety_permits WHERE work_order_id=NEW.work_order_id
            AND crew_id=NEW.crew_id AND status='Active'
            AND valid_from=NEW.scheduled_start AND valid_until=NEW.scheduled_end
            AND valid_from<=clock_timestamp() AND clock_timestamp()<valid_until FOR UPDATE;
          IF NOT FOUND THEN RAISE EXCEPTION 'Active permit required' USING ERRCODE='23514',
            CONSTRAINT='work_order_permit_guard'; END IF;
        END IF;
        RETURN NEW;
      END $permit$`);
    await runner.query(`CREATE TRIGGER work_order_permit_guard BEFORE INSERT OR UPDATE ON work_orders
      FOR EACH ROW EXECUTE FUNCTION guard_permitted_execution()`);
    await runner.query('CREATE INDEX permit_history ON safety_permits(work_order_id,permit_id DESC)');
  }

  async down(runner) {
    await runner.query("ALTER TABLE work_orders ADD CHECK (NOT permit_required OR status='Scheduled')");
    await runner.query('DROP TRIGGER work_order_permit_guard ON work_orders');
    await runner.query('DROP FUNCTION guard_permitted_execution()');
    await runner.query('DROP TABLE safety_permits');
  }
}
