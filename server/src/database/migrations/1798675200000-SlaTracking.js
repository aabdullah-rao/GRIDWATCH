export class SlaTracking1798675200000 {
  name = 'SlaTracking1798675200000';

  async up(runner) {
    await runner.query(`CREATE TABLE sla_policies (
      policy_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      priority text NOT NULL CHECK(priority IN ('low','medium','high','critical')),
      severity text NOT NULL CHECK(severity IN ('minor','moderate','major','critical')),
      response_minutes integer NOT NULL CHECK(response_minutes BETWEEN 1 AND 32768),
      restoration_minutes integer NOT NULL CHECK(restoration_minutes BETWEEN 1 AND 32768),
      warning_minutes integer NOT NULL CHECK(warning_minutes BETWEEN 1 AND least(response_minutes,restoration_minutes)),
      published_by bigint NOT NULL REFERENCES users(user_id),
      published_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await runner.query('CREATE INDEX sla_versions ON sla_policies(priority,severity,policy_id DESC)');
    await runner.query(`CREATE TABLE sla_tracking (
      outage_id bigint NOT NULL REFERENCES outages(outage_id),
      milestone text NOT NULL CHECK(milestone IN ('response','restoration')),
      policy_id bigint NOT NULL REFERENCES sla_policies(policy_id),
      started_at timestamptz NOT NULL,
      deadline timestamptz NOT NULL CHECK(deadline>started_at),
      completed_at timestamptz,
      breach_detected_at timestamptz,
      PRIMARY KEY(outage_id,milestone)
    )`);
    await runner.query('CREATE INDEX sla_pending ON sla_tracking(deadline) WHERE breach_detected_at IS NULL');
  }

  async down(runner) {
    await runner.query('DROP TABLE sla_tracking, sla_policies');
  }
}
