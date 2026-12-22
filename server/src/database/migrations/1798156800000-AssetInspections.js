export class AssetInspections1798156800000 {
  name = 'AssetInspections1798156800000';

  async up(runner) {
    await runner.query(`CREATE TABLE asset_inspections (
      inspection_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      asset_id bigint NOT NULL REFERENCES assets(asset_id),
      service_area_id bigint NOT NULL REFERENCES service_areas(service_area_id),
      crew_id bigint NOT NULL REFERENCES crews(crew_id),
      technician_id bigint NOT NULL REFERENCES technician_profiles(technician_id),
      scheduled_by bigint NOT NULL REFERENCES users(user_id),
      scheduled_start timestamptz NOT NULL,
      scheduled_end timestamptz NOT NULL CHECK (scheduled_end>scheduled_start),
      permit_required boolean NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'Scheduled',
      started_at timestamptz, completed_at timestamptz,
      condition_score numeric(5,2) CHECK (condition_score BETWEEN 0 AND 100),
      condition_label varchar(30),
      version integer NOT NULL DEFAULT 1 CHECK (version>0),
      CHECK (NOT permit_required OR status='Scheduled'),
      CHECK ((status='Scheduled' AND started_at IS NULL AND completed_at IS NULL)
        OR (status='In Progress' AND started_at IS NOT NULL AND completed_at IS NULL)
        OR (status='Completed' AND started_at IS NOT NULL AND completed_at IS NOT NULL
          AND completed_at>=started_at AND condition_score IS NOT NULL AND condition_label IS NOT NULL))
    )`);
    for (const key of ['asset_id','technician_id']) {
      await runner.query(`ALTER TABLE asset_inspections ADD CONSTRAINT inspection_booking_${key}
        EXCLUDE USING gist (int8range(${key},${key},'[]') WITH &&,
          tstzrange(scheduled_start,scheduled_end,'[)') WITH &&) WHERE (status<>'Completed')`);
      await runner.query(`CREATE UNIQUE INDEX inspecting_${key} ON asset_inspections(${key})
        WHERE status='In Progress'`);
    }
    await runner.query('CREATE INDEX inspection_calendar ON asset_inspections(service_area_id,scheduled_start)');
    await runner.query(`CREATE TABLE inspection_items (
      item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      inspection_id bigint NOT NULL REFERENCES asset_inspections(inspection_id),
      prompt varchar(250) NOT NULL CHECK (btrim(prompt)<>''),
      result varchar(4) CHECK (result IN ('Pass','Fail')),
      finding text,
      work_order_id bigint UNIQUE REFERENCES work_orders(work_order_id),
      UNIQUE(inspection_id,prompt),
      CHECK (result IS DISTINCT FROM 'Fail' OR (finding IS NOT NULL AND btrim(finding)<>'')),
      CHECK (work_order_id IS NULL OR result IS NOT DISTINCT FROM 'Fail')
    )`);
    await runner.query(`CREATE TABLE inspection_history (
      inspection_id bigint NOT NULL REFERENCES asset_inspections(inspection_id),
      version integer NOT NULL,
      actor_id bigint NOT NULL REFERENCES users(user_id),
      action varchar(16) NOT NULL CHECK (action IN ('schedule','start','complete','corrective')),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      details jsonb NOT NULL, PRIMARY KEY(inspection_id,version)
    )`);
  }

  async down(runner) {
    await runner.query('DROP TABLE inspection_history, inspection_items, asset_inspections');
  }
}
