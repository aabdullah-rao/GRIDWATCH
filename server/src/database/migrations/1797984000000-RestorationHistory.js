export class RestorationHistory1797984000000 {
  name = 'RestorationHistory1797984000000';

  async up(runner) {
    await runner.query(`CREATE TABLE restoration_submissions (
      submission_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      outage_id bigint NOT NULL REFERENCES outages(outage_id),
      crew_assignment_id bigint NOT NULL,
      FOREIGN KEY (crew_assignment_id, outage_id) REFERENCES crew_assignments(crew_assignment_id, outage_id),
      submitted_by bigint NOT NULL REFERENCES users(user_id),
      submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      restoration_type varchar(20) NOT NULL CHECK (restoration_type IN ('temporary','permanent')),
      actual_restoration_at timestamptz NOT NULL CHECK (actual_restoration_at <= submitted_at),
      evidence text NOT NULL CHECK (btrim(evidence) <> ''),
      work_confirmed boolean NOT NULL CHECK (work_confirmed),
      safety_confirmed boolean NOT NULL CHECK (safety_confirmed),
      materials_confirmed boolean NOT NULL CHECK (materials_confirmed),
      repairs jsonb NOT NULL CHECK (jsonb_typeof(repairs)='array' AND jsonb_array_length(repairs)>0),
      decision varchar(10) NOT NULL DEFAULT 'Pending' CHECK (decision IN ('Pending','Approved','Rejected')),
      decided_by bigint REFERENCES users(user_id) CHECK (decided_by <> submitted_by),
      decided_at timestamptz CHECK (decided_at >= submitted_at),
      review_confirmed boolean NOT NULL DEFAULT false,
      rejection_reason text,
      CHECK ((decision='Pending' AND decided_by IS NULL AND decided_at IS NULL)
        OR (decision<>'Pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
      CHECK ((decision='Approved') = review_confirmed),
      CHECK ((decision='Rejected' AND rejection_reason IS NOT NULL AND btrim(rejection_reason)<>'')
        OR (decision<>'Rejected' AND rejection_reason IS NULL))
    )`);
    await runner.query(`CREATE UNIQUE INDEX restoration_current ON restoration_submissions(outage_id)
      WHERE decision IN ('Pending','Approved')`);
    await runner.query('CREATE INDEX restoration_timeline ON restoration_submissions(outage_id, submission_id)');
  }

  async down(runner) {
    await runner.query('DROP TABLE restoration_submissions');
  }
}
