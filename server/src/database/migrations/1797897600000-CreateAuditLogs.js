/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

export class CreateAuditLogs1797897600000 {
    name = 'CreateAuditLogs1797897600000'

    async up(queryRunner) {
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "audit_logs" (
            "audit_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
            "actor_id" bigint NOT NULL,
            "action" character varying(100) NOT NULL,
            "target_id" bigint NOT NULL,
            "occurred_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(),
            CONSTRAINT "CHK_audit_target_positive" CHECK ("target_id" > 0),
            CONSTRAINT "PK_audit_logs" PRIMARY KEY ("audit_id"),
            CONSTRAINT "FK_audit_logs_actor" FOREIGN KEY ("actor_id") REFERENCES "users"("user_id")
        )`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "audit_actor_time" ON "audit_logs" ("actor_id", "occurred_at")`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "audit_action_target_time" ON "audit_logs" ("action", "target_id", "occurred_at")`);
    }

    async down(queryRunner) {
        await queryRunner.query(`DROP TABLE "audit_logs"`);
    }
}
