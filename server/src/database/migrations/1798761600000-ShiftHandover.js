export class ShiftHandover1798761600000 {
  name = 'ShiftHandover1798761600000';

  async up(runner) {
    await runner.query(`CREATE TABLE shifts (
      shift_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id bigint NOT NULL REFERENCES users(user_id),
      role_id bigint NOT NULL REFERENCES roles(role_id),
      starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
      created_by bigint NOT NULL REFERENCES users(user_id),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), cancelled_at timestamptz,
      EXCLUDE USING gist (int8range(user_id,user_id,'[]') WITH &&,
        tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE (cancelled_at IS NULL)
    );
    CREATE TABLE handovers (
      handover_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      outgoing_shift_id bigint NOT NULL REFERENCES shifts(shift_id),
      incoming_shift_id bigint NOT NULL REFERENCES shifts(shift_id),
      CHECK(outgoing_shift_id<>incoming_shift_id), UNIQUE(outgoing_shift_id,incoming_shift_id),
      notes varchar(2000), version integer NOT NULL DEFAULT 1 CHECK(version>0),
      status text NOT NULL DEFAULT 'Draft' CHECK(status IN ('Draft','Submitted','Acknowledged')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      submitted_at timestamptz, acknowledged_at timestamptz,
      CHECK((status='Draft')=(submitted_at IS NULL)),
      CHECK((status='Acknowledged')=(acknowledged_at IS NOT NULL)),
      CHECK(acknowledged_at>=submitted_at)
    );
    CREATE TABLE handover_items (
      item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      handover_id bigint NOT NULL REFERENCES handovers(handover_id),
      outage_id bigint REFERENCES outages(outage_id),
      work_order_id bigint REFERENCES work_orders(work_order_id),
      crew_assignment_id bigint REFERENCES crew_assignments(crew_assignment_id),
      CHECK(num_nonnulls(outage_id,work_order_id,crew_assignment_id)=1),
      UNIQUE(handover_id,outage_id), UNIQUE(handover_id,work_order_id), UNIQUE(handover_id,crew_assignment_id),
      snapshot jsonb NOT NULL
    );
    ALTER TABLE notifications DROP CONSTRAINT notifications_related_entity_type_check;
    ALTER TABLE notifications ADD CONSTRAINT notifications_related_entity_type_check
      CHECK(related_entity_type IN ('outage','work_order','inspection','handover'))`);
  }

  async down(runner) {
    await runner.query(`ALTER TABLE notifications DROP CONSTRAINT notifications_related_entity_type_check;
      ALTER TABLE notifications ADD CONSTRAINT notifications_related_entity_type_check
        CHECK(related_entity_type IN ('outage','work_order','inspection'));
      DROP TABLE handover_items,handovers,shifts`);
  }
}
