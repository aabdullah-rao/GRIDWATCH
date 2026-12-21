/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class CorrectOutageWorkflowSchema1797776587441 {
    name = 'CorrectOutageWorkflowSchema1797776587441'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "FK_6db94bc40307ed388cf70efabde"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD "previous_assignment_id" bigint`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD "version" integer NOT NULL DEFAULT '1'`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD "version" integer NOT NULL DEFAULT '1'`);
        await queryRunner.query(`ALTER TABLE "outages" ADD "version" integer NOT NULL DEFAULT '1'`);
        await queryRunner.query(`CREATE INDEX "IDX_b4e432f0e344de07a4e9e229a3" ON "crew_assignments"  ("previous_assignment_id") `);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "CHK_6ea1c8d9f3650f9525ed03f901" CHECK ("previous_assignment_id" <> "crew_assignment_id")`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "CHK_c6671f43c82b33b38a8ffa2304" CHECK ("version" >= 1)`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "CHK_3dab51f1726c3339ed93b2b002" CHECK ("version" >= 1)`);
        await queryRunner.query(`ALTER TABLE "outages" ADD CONSTRAINT "CHK_96f5539c6fa9bdc451449f5387" CHECK ("version" >= 1)`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "UQ_180ab8d843214274fe342e0d821" UNIQUE ("crew_assignment_id", "outage_id")`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "FK_7fd152509ec24c7df241b4c5813" FOREIGN KEY ("previous_assignment_id", "outage_id") REFERENCES "crew_assignments"("crew_assignment_id","outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "FK_fdb522dfe9b260790a9f441c4c6" FOREIGN KEY ("crew_assignment_id", "outage_id") REFERENCES "crew_assignments"("crew_assignment_id","outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "FK_fdb522dfe9b260790a9f441c4c6"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "FK_7fd152509ec24c7df241b4c5813"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "UQ_180ab8d843214274fe342e0d821"`);
        await queryRunner.query(`ALTER TABLE "outages" DROP CONSTRAINT "CHK_96f5539c6fa9bdc451449f5387"`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP CONSTRAINT "CHK_3dab51f1726c3339ed93b2b002"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "CHK_c6671f43c82b33b38a8ffa2304"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "CHK_6ea1c8d9f3650f9525ed03f901"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b4e432f0e344de07a4e9e229a3"`);
        await queryRunner.query(`ALTER TABLE "outages" DROP COLUMN "version"`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" DROP COLUMN "version"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP COLUMN "version"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP COLUMN "previous_assignment_id"`);
        await queryRunner.query(`ALTER TABLE "outage_diagnoses" ADD CONSTRAINT "FK_6db94bc40307ed388cf70efabde" FOREIGN KEY ("crew_assignment_id") REFERENCES "crew_assignments"("crew_assignment_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }
}
