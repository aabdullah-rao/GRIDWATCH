/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class CreateCrewAssignmentTables1797670200183 {
    name = 'CreateCrewAssignmentTables1797670200183'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`CREATE TABLE "assignment_history" ("assignment_history_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "crew_assignment_id" bigint NOT NULL, "from_status" character varying(20), "to_status" character varying(20) NOT NULL, "acted_by" bigint, "reason" text, "acted_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_5a93e862d445a86a44aad224c4" CHECK ("from_status" IN ('Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed')), CONSTRAINT "CHK_d4e44eea490dab62d965126e00" CHECK ("to_status" IN ('Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed')), CONSTRAINT "PK_82af0bb53f5825b8f42aaa79c4b" PRIMARY KEY ("assignment_history_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_875c9f8faec0fb88ff282619dc" ON "assignment_history"  ("crew_assignment_id", "acted_at") `);
        await queryRunner.query(`CREATE TABLE "crew_assignments" ("crew_assignment_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "outage_id" bigint NOT NULL, "crew_id" bigint NOT NULL, "assigned_by" bigint NOT NULL, "acting_user_id" bigint, "assignment_status" character varying(20) NOT NULL DEFAULT 'Pending', "assigned_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "responded_at" TIMESTAMP WITH TIME ZONE, "rejection_reason" text, "withdrawn_at" TIMESTAMP WITH TIME ZONE, "completed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_022d1ef99b149ae0abbd8709b8" CHECK ("assignment_status" IN ('Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed')), CONSTRAINT "CHK_0790ff09950e97074edb0822c6" CHECK ("assignment_status" <> 'Rejected' OR ("rejection_reason" IS NOT NULL AND btrim("rejection_reason") <> '')), CONSTRAINT "PK_df797b8f23a6884639bb62f3b5b" PRIMARY KEY ("crew_assignment_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_fbfa2ca9cc8795a87facc0001d" ON "crew_assignments"  ("outage_id", "assigned_at") `);
        await queryRunner.query(`CREATE INDEX "IDX_ac8b67ed067e2f78f9a54d67f9" ON "crew_assignments"  ("crew_id", "assignment_status") `);
        await queryRunner.query(`ALTER TABLE "assignment_history" ADD CONSTRAINT "FK_600ebfe12fe8e66a6d0db7e1026" FOREIGN KEY ("crew_assignment_id") REFERENCES "crew_assignments"("crew_assignment_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "assignment_history" ADD CONSTRAINT "FK_57f9c00c11fb38adfa7749b13db" FOREIGN KEY ("acted_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "FK_8af56d10ad5ff670955300383d3" FOREIGN KEY ("outage_id") REFERENCES "outages"("outage_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "FK_95cb67bc5ee9b6c9ea9305f7507" FOREIGN KEY ("crew_id") REFERENCES "crews"("crew_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "FK_fc2ab55d01d782bdbdd584e4e79" FOREIGN KEY ("assigned_by") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" ADD CONSTRAINT "FK_76485bd9c6229a820b4142a4c2a" FOREIGN KEY ("acting_user_id") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "FK_76485bd9c6229a820b4142a4c2a"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "FK_fc2ab55d01d782bdbdd584e4e79"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "FK_95cb67bc5ee9b6c9ea9305f7507"`);
        await queryRunner.query(`ALTER TABLE "crew_assignments" DROP CONSTRAINT "FK_8af56d10ad5ff670955300383d3"`);
        await queryRunner.query(`ALTER TABLE "assignment_history" DROP CONSTRAINT "FK_57f9c00c11fb38adfa7749b13db"`);
        await queryRunner.query(`ALTER TABLE "assignment_history" DROP CONSTRAINT "FK_600ebfe12fe8e66a6d0db7e1026"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_ac8b67ed067e2f78f9a54d67f9"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_fbfa2ca9cc8795a87facc0001d"`);
        await queryRunner.query(`DROP TABLE "crew_assignments"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_875c9f8faec0fb88ff282619dc"`);
        await queryRunner.query(`DROP TABLE "assignment_history"`);
    }
}
