/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class CreateOutageCoreTables1797668630085 {
    name = 'CreateOutageCoreTables1797668630085'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`CREATE TABLE "outage_affected_assets" ("outage_id" bigint NOT NULL, "asset_id" bigint NOT NULL, "impact_notes" text, CONSTRAINT "PK_2121610c0fa61c7fe08a8d3f033" PRIMARY KEY ("outage_id", "asset_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_093c7867a31cba2e9e2faed377" ON "outage_affected_assets"  ("asset_id") `);
        await queryRunner.query(`CREATE TABLE "outage_affected_zones" ("outage_id" bigint NOT NULL, "zone_id" bigint NOT NULL, "impact_notes" text, CONSTRAINT "PK_cad1f9de2ba08b7a26616ef1f64" PRIMARY KEY ("outage_id", "zone_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_04076e971eb788ee27c285d1e1" ON "outage_affected_zones"  ("zone_id") `);
        await queryRunner.query(`CREATE TABLE "outage_status_history" ("outage_status_history_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "outage_id" bigint NOT NULL, "from_status" character varying(40), "to_status" character varying(40) NOT NULL, "changed_by" bigint, "change_reason" text, "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_d3077cfacfb5d6ae9c8de2a2d9" CHECK ("from_status" IN ('New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew',
  'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval',
  'Restored', 'Closed', 'Cancelled')), CONSTRAINT "CHK_9a345291ef75cb03023b757479" CHECK ("to_status" IN ('New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew',
  'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval',
  'Restored', 'Closed', 'Cancelled')), CONSTRAINT "PK_fbe1200cd5c490b444a8209cf4c" PRIMARY KEY ("outage_status_history_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_60511c6ce7aa66d72183946f00" ON "outage_status_history"  ("outage_id", "changed_at") `);
        await queryRunner.query(`CREATE TABLE "outages" ("outage_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "outage_reference" character varying(40) NOT NULL, "outage_type" character varying(20) NOT NULL, "reported_by" bigint NOT NULL, "customer_name" character varying(120), "customer_phone" character varying(30), "customer_email" character varying(254), "description" text NOT NULL, "priority" character varying(15) NOT NULL, "severity" character varying(15) NOT NULL, "current_status" character varying(40) NOT NULL DEFAULT 'New', "reported_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "planned_start_at" TIMESTAMP WITH TIME ZONE, "estimated_restoration_at" TIMESTAMP WITH TIME ZONE, "actual_restoration_at" TIMESTAMP WITH TIME ZONE, "restoration_type" character varying(20), "restoration_submitted_by" bigint, "restoration_approved_by" bigint, "closed_by" bigint, "restoration_approved_at" TIMESTAMP WITH TIME ZONE, "closed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "archived_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "UQ_23289406bf949408c81525c9054" UNIQUE ("outage_reference"), CONSTRAINT "CHK_e79ba5a6fd5d72497fb5fa14cb" CHECK ("outage_type" IN ('planned', 'unplanned')), CONSTRAINT "CHK_de6d9de53d9c8d7dc74f7ef8f3" CHECK ("priority" IN ('low', 'medium', 'high', 'critical')), CONSTRAINT "CHK_b7f9a6f75a208aafb68e5e2fc1" CHECK ("severity" IN ('minor', 'moderate', 'major', 'critical')), CONSTRAINT "CHK_5fd95b31f29b3b984c4ded6574" CHECK ("restoration_type" IN ('temporary', 'permanent')), CONSTRAINT "CHK_a89c0ae25a770c899919de6c3e" CHECK ("current_status" IN ('New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew',
  'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval',
  'Restored', 'Closed', 'Cancelled')), CONSTRAINT "PK_a9abfeae579be7251e5e71d54ac" PRIMARY KEY ("outage_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_04efa6d4a05a7ca27fe50068c3" ON "outages"  ("current_status", "priority") `);
        await queryRunner.query(`CREATE INDEX "IDX_0e6a9cbdedecfa5e85f88b45be" ON "outages"  ("reported_at") `);
        await queryRunner.query(`CREATE INDEX "IDX_5d88fa18b9456ba20f7dac76cd" ON "outages"  ("estimated_restoration_at") `);
        await queryRunner.query(`ALTER TABLE "outage_affected_assets" ADD CONSTRAINT "FK_5f1251971f2c6337896e47c3c84" FOREIGN KEY ("outage_id") REFERENCES "outages"("outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_affected_assets" ADD CONSTRAINT "FK_093c7867a31cba2e9e2faed3770" FOREIGN KEY ("asset_id") REFERENCES "assets"("asset_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_affected_zones" ADD CONSTRAINT "FK_959bc468988e7209364b7a180ec" FOREIGN KEY ("outage_id") REFERENCES "outages"("outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_affected_zones" ADD CONSTRAINT "FK_04076e971eb788ee27c285d1e1a" FOREIGN KEY ("zone_id") REFERENCES "zones"("zone_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_status_history" ADD CONSTRAINT "FK_b4dd3728df771140915226dc6fc" FOREIGN KEY ("outage_id") REFERENCES "outages"("outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outage_status_history" ADD CONSTRAINT "FK_e4fca0800a079e5ea9df1cc18b1" FOREIGN KEY ("changed_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outages" ADD CONSTRAINT "FK_e9f2dc600a8442e2ecc604cfb7c" FOREIGN KEY ("reported_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outages" ADD CONSTRAINT "FK_613c934272b0949e5a9e29bfb4d" FOREIGN KEY ("restoration_submitted_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outages" ADD CONSTRAINT "FK_bbafc5da3a73c9c1429c471ee83" FOREIGN KEY ("restoration_approved_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "outages" ADD CONSTRAINT "FK_01ae98779cb82eb1e529a3d69a3" FOREIGN KEY ("closed_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "outages" DROP CONSTRAINT "FK_01ae98779cb82eb1e529a3d69a3"`);
        await queryRunner.query(`ALTER TABLE "outages" DROP CONSTRAINT "FK_bbafc5da3a73c9c1429c471ee83"`);
        await queryRunner.query(`ALTER TABLE "outages" DROP CONSTRAINT "FK_613c934272b0949e5a9e29bfb4d"`);
        await queryRunner.query(`ALTER TABLE "outages" DROP CONSTRAINT "FK_e9f2dc600a8442e2ecc604cfb7c"`);
        await queryRunner.query(`ALTER TABLE "outage_status_history" DROP CONSTRAINT "FK_e4fca0800a079e5ea9df1cc18b1"`);
        await queryRunner.query(`ALTER TABLE "outage_status_history" DROP CONSTRAINT "FK_b4dd3728df771140915226dc6fc"`);
        await queryRunner.query(`ALTER TABLE "outage_affected_zones" DROP CONSTRAINT "FK_04076e971eb788ee27c285d1e1a"`);
        await queryRunner.query(`ALTER TABLE "outage_affected_zones" DROP CONSTRAINT "FK_959bc468988e7209364b7a180ec"`);
        await queryRunner.query(`ALTER TABLE "outage_affected_assets" DROP CONSTRAINT "FK_093c7867a31cba2e9e2faed3770"`);
        await queryRunner.query(`ALTER TABLE "outage_affected_assets" DROP CONSTRAINT "FK_5f1251971f2c6337896e47c3c84"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_5d88fa18b9456ba20f7dac76cd"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_0e6a9cbdedecfa5e85f88b45be"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_04efa6d4a05a7ca27fe50068c3"`);
        await queryRunner.query(`DROP TABLE "outages"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_60511c6ce7aa66d72183946f00"`);
        await queryRunner.query(`DROP TABLE "outage_status_history"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_04076e971eb788ee27c285d1e1"`);
        await queryRunner.query(`DROP TABLE "outage_affected_zones"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_093c7867a31cba2e9e2faed377"`);
        await queryRunner.query(`DROP TABLE "outage_affected_assets"`);
    }
}
