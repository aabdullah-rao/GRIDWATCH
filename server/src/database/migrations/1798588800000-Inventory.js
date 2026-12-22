export class Inventory1798588800000 {
  name = 'Inventory1798588800000';

  async up(runner) {
    await runner.query(`CREATE TABLE inventory_items (
      item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      service_area_id bigint NOT NULL REFERENCES service_areas(service_area_id),
      code varchar(40) NOT NULL, name varchar(120) NOT NULL, unit varchar(24) NOT NULL,
      balance integer NOT NULL DEFAULT 0 CHECK(balance >= 0),
      version integer NOT NULL DEFAULT 1 CHECK(version > 0),
      created_by bigint NOT NULL REFERENCES users(user_id),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(service_area_id,code)
    )`);
    await runner.query(`CREATE TABLE material_transactions (
      transaction_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      reference uuid NOT NULL UNIQUE,
      item_id bigint NOT NULL REFERENCES inventory_items(item_id),
      actor_id bigint NOT NULL REFERENCES users(user_id),
      kind text NOT NULL CHECK(kind IN ('consume','replenish')),
      quantity integer NOT NULL CHECK(quantity > 0),
      balance_after integer NOT NULL CHECK(balance_after >= 0),
      work_order_id bigint REFERENCES work_orders(work_order_id),
      diagnosis_id bigint REFERENCES outage_diagnoses(diagnosis_id),
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK(num_nonnulls(work_order_id,diagnosis_id)=CASE WHEN kind='consume' THEN 1 ELSE 0 END)
    )`);
    for (const key of ['item_id','diagnosis_id','work_order_id']) {
      await runner.query(`CREATE INDEX material_${key} ON material_transactions(${key},transaction_id DESC)`);
    }
  }

  async down(runner) {
    await runner.query('DROP TABLE material_transactions');
    await runner.query('DROP TABLE inventory_items');
  }
}
