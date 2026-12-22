export class PreventiveMaintenance1798243200000 {
  name = 'PreventiveMaintenance1798243200000';

  async up(runner) {
    await runner.query(`CREATE TABLE maintenance_plans (
      plan_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      asset_id bigint NOT NULL REFERENCES assets(asset_id),
      service_area_id bigint NOT NULL REFERENCES service_areas(service_area_id),
      title varchar(160) NOT NULL, instructions varchar(4000) NOT NULL,
      frequency text NOT NULL CHECK (frequency IN ('daily','weekly','monthly','quarterly','yearly')),
      anchor_day integer NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
      next_due date NOT NULL,
      priority text NOT NULL CHECK (priority IN ('low','medium','high','critical')),
      permit_required boolean NOT NULL,
      status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Paused')),
      version integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX maintenance_due ON maintenance_plans(service_area_id,status,next_due);
    CREATE TABLE maintenance_occurrences (
      plan_id bigint NOT NULL REFERENCES maintenance_plans(plan_id),
      version integer NOT NULL CHECK (version > 0),
      due_date date NOT NULL,
      action text NOT NULL CHECK (action IN ('create','update','pause','activate','generate')),
      actor_id bigint NOT NULL REFERENCES users(user_id),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      snapshot jsonb NOT NULL,
      work_order_id bigint UNIQUE REFERENCES work_orders(work_order_id),
      PRIMARY KEY(plan_id,version),
      CHECK ((action='generate') = (work_order_id IS NOT NULL))
    );
    CREATE UNIQUE INDEX maintenance_generated ON maintenance_occurrences(plan_id,due_date)
      WHERE work_order_id IS NOT NULL`);
  }

  async down(runner) {
    await runner.query('DROP TABLE maintenance_occurrences, maintenance_plans');
  }
}
