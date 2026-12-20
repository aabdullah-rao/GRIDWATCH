/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class CreateOutageDiagnosisTables1797670969187 {
    name = 'CreateOutageDiagnosisTables1797670969187'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`CREATE TABLE "outage_diagnoses" ("diagnosis_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "outage_id" bigint NOT NULL, "crew_assignment_id" bigint, "recorded_by" bigint NOT NULL, "fault_category" character varying(100), "root_cause_category_id" bigint, "diagnosis_details" text NOT NULL, "repair_activity" text, "arrived_at" TIMESTAMP WITH TIME ZONE, "diagnosed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "repair_started_at" TIMESTAMP WITH TIME ZONE, "repair_completed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_11b96437e3ee1301ef00098318" CHECK ("repair_completed_at" >= "repair_started_at"), CONSTRAINT "PK_46403b43021912a0b978878f267" PRIMARY KEY ("diagnosis_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_fb6eb13cc1c64b5c1953bdcaa2" ON "outage_diagnoses"  ("outage_id", "diagnosed_at") `);
        await queryRunner.query(`CREATE INDEX "IDX_6db94bc40307ed388cf70efabd" ON "outage_diagnoses"  ("crew_assignment_id") `);
        await queryRunner.query(`CREATE INDEX "IDX_af58e154e4bc4c22e1807e965f" ON "outage_diagnoses"  ("root_cause_category_id") `);
        await queryRunner.query(`CREATE TABLE "root_cause_categories" ("root_cause_category_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "category_name" character varying(100) NOT NULL, "description" text, "is_active" boolean NOT NULL DEFAULT true, CONSTRAINT "UQ_462c5e2d019280f196f7fef457c" UNIQUE ("category_name"), CONSTRAINT "PK_cef5abe9c16e7e5cb73554b0a80" PRIMARY KEY ("root_cause_category_id"))`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "FK_8447d391ce78a84f620b677d23a" FOREIGN KEY ("outage_id") REFERENCES "outages"("outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "FK_6db94bc40307ed388cf70efabde" FOREIGN KEY ("crew_assignment_id") REFERENCES "crew_assignments"("crew_assignment_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "FK_61af041948f6bfa503d6705d45e" FOREIGN KEY ("recorded_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "FK_af58e154e4bc4c22e1807e965f7" FOREIGN KEY ("root_cause_category_id") REFERENCES "root_cause_categories"("root_cause_category_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "FK_af58e154e4bc4c22e1807e965f7"`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "FK_61af041948f6bfa503d6705d45e"`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "FK_6db94bc40307ed388cf70efabde"`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "FK_8447d391ce78a84f620b677d23a"`);
        await queryRunner.query(`DROP TABLE "root_cause_categories"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_af58e154e4bc4c22e1807e965f"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6db94bc40307ed388cf70efabd"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_fb6eb13cc1c64b5c1953bdcaa2"`);
        await queryRunner.query(`DROP TABLE "outage_diagnoses"`);
    }
}
