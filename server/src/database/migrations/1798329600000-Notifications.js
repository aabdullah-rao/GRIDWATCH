export class Notifications1798329600000 {
  name = 'Notifications1798329600000';

  async up(runner) {
    await runner.query(`CREATE TABLE notifications (
      notification_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      recipient_user_id bigint NOT NULL REFERENCES users(user_id),
      event_type varchar(64) NOT NULL,
      event_key varchar(96) NOT NULL,
      title varchar(120) NOT NULL,
      message varchar(400) NOT NULL,
      related_entity_type text NOT NULL CHECK (related_entity_type IN ('outage','work_order','inspection')),
      related_entity_id bigint NOT NULL CHECK (related_entity_id > 0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      read_at timestamptz,
      UNIQUE(recipient_user_id,event_type,event_key)
    );
    CREATE INDEX notifications_inbox ON notifications(recipient_user_id,notification_id DESC);
    CREATE INDEX notifications_unread ON notifications(recipient_user_id) WHERE read_at IS NULL`);
  }

  async down(runner) {
    await runner.query('DROP TABLE notifications');
  }
}
