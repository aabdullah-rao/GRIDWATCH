export class WorkOrders1798070400000 {
  name = 'WorkOrders1798070400000';

  async up(runner) {
    // Singleton bigint ranges let PostgreSQL enforce scheduling without extensions.
    await runner.query(`CREATE TABLE work_orders (
      work_order_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      asset_id bigint NOT NULL REFERENCES assets(asset_id),
      crew_id bigint NOT NULL REFERENCES crews(crew_id),
      service_area_id bigint NOT NULL REFERENCES service_areas(service_area_id),
      created_by bigint NOT NULL REFERENCES users(user_id),
      title varchar(160) NOT NULL CHECK (btrim(title)<>''),
      instructions text NOT NULL CHECK (btrim(instructions)<>''),
      priority varchar(12) NOT NULL CHECK (priority IN ('low','medium','high','critical')),
      scheduled_start timestamptz NOT NULL,
      scheduled_end timestamptz NOT NULL CHECK (scheduled_end>scheduled_start),
      permit_required boolean NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'Scheduled',
      progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
      version integer NOT NULL DEFAULT 1 CHECK (version>0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      started_at timestamptz, completed_at timestamptz,
      CHECK ((status='Scheduled' AND progress=0 AND started_at IS NULL AND completed_at IS NULL)
        OR (status='In Progress' AND progress<100 AND started_at IS NOT NULL AND completed_at IS NULL)
        OR (status='Completed' AND progress=100 AND started_at IS NOT NULL AND completed_at IS NOT NULL)),
      CHECK (NOT permit_required OR status='Scheduled'),
      CHECK (completed_at>=started_at)
    )`);
    for (const resource of ['crew_id', 'asset_id']) {
      await runner.query(`ALTER TABLE work_orders ADD CONSTRAINT work_order_slot_${resource}
        EXCLUDE USING gist (int8range(${resource},${resource},'[]') WITH &&,
          tstzrange(scheduled_start,scheduled_end,'[)') WITH &&) WHERE (status <> 'Completed')`);
      await runner.query(`CREATE UNIQUE INDEX working_${resource} ON work_orders(${resource})
        WHERE status='In Progress'`);
    }
    await runner.query('CREATE INDEX order_area_schedule ON work_orders(service_area_id,scheduled_start)');
    await runner.query(`CREATE TABLE work_order_history (
      work_order_id bigint NOT NULL REFERENCES work_orders(work_order_id),
      version integer NOT NULL,
      actor_id bigint NOT NULL REFERENCES users(user_id),
      action varchar(16) NOT NULL CHECK (action IN ('create','update','start','progress','complete')),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      note text, snapshot jsonb NOT NULL,
      PRIMARY KEY (work_order_id,version),
      CHECK (action NOT IN ('progress','complete') OR (note IS NOT NULL AND btrim(note)<>''))
    )`);
  }

  async down(runner) {
    await runner.query('DROP TABLE work_order_history');
    await runner.query('DROP TABLE work_orders');
  }
}
