export class EmployeeRegistration1798416000000 {
  name = 'EmployeeRegistration1798416000000';

  async up(runner) {
    await runner.query(`CREATE TABLE employee_registration_requests (
      request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      full_name varchar(120) NOT NULL,
      email varchar(254) NOT NULL,
      requested_role_id bigint NOT NULL REFERENCES roles(role_id),
      approved_role_id bigint REFERENCES roles(role_id),
      approved_by bigint REFERENCES users(user_id),
      status text NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending','Approved','Rejected','Revoked','Expired','Completed')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      approved_at timestamptz,
      token_hash bytea UNIQUE,
      expires_at timestamptz,
      used_at timestamptz,
      account_id bigint UNIQUE REFERENCES users(user_id),
      CHECK ((status='Approved') = (token_hash IS NOT NULL)),
      CHECK (octet_length(token_hash)=32),
      CHECK ((status='Completed') = (used_at IS NOT NULL)),
      CHECK ((status='Completed') = (account_id IS NOT NULL)),
      CHECK (status IN ('Pending','Rejected') OR (approved_role_id IS NOT NULL AND approved_by IS NOT NULL
        AND approved_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at>approved_at))
    );
    CREATE UNIQUE INDEX one_open_employee_request ON employee_registration_requests(email)
      WHERE status IN ('Pending','Approved')`);
  }

  async down(runner) {
    await runner.query('DROP TABLE employee_registration_requests');
  }
}
