/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class CreateTechnicianAndCrewTables1797669487799 {
    name = 'CreateTechnicianAndCrewTables1797669487799'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`CREATE TABLE "crew_memberships" ("crew_membership_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "crew_id" bigint NOT NULL, "technician_id" bigint NOT NULL, "is_crew_leader" boolean NOT NULL DEFAULT false, "valid_from" date NOT NULL, "valid_to" date, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_71a432d39f74882d06d887945f" CHECK ("valid_to" >= "valid_from"), CONSTRAINT "PK_f568e980661fd2d576eb6d05308" PRIMARY KEY ("crew_membership_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_09a41f857dcef2f00192fa1c32" ON "crew_memberships"  ("crew_id", "valid_from", "valid_to") `);
        await queryRunner.query(`CREATE INDEX "IDX_133e9b373b773d6c682e5c15af" ON "crew_memberships"  ("technician_id", "valid_from", "valid_to") `);
        await queryRunner.query(`CREATE TABLE "crews" ("crew_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL, "crew_code" character varying(40) NOT NULL, "crew_name" character varying(100) NOT NULL, "home_service_area_id" bigint, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_e4600ed753c126d0b26a54c1286" UNIQUE ("crew_code"), CONSTRAINT "PK_3d60f1c04928a2c4c37c3d67f21" PRIMARY KEY ("crew_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_0fa3e85615472a797c4ef812d8" ON "crews"  ("home_service_area_id") `);
        await queryRunner.query(`CREATE TABLE "technician_profiles" ("technician_id" bigint NOT NULL, "employee_code" character varying(30), "employment_status" character varying(20) NOT NULL DEFAULT 'active', "notes" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_43c619c2dab5ba7e5a07a96cd0c" UNIQUE ("employee_code"), CONSTRAINT "CHK_c9ef5c0139cbf70324ccbd6860" CHECK ("employment_status" IN ('active', 'inactive', 'suspended')), CONSTRAINT "PK_f323626eb69a9029bd79fd8808e" PRIMARY KEY ("technician_id"))`);
        await queryRunner.query(`ALTER TABLE "crew_memberships" ADD CONSTRAINT "FK_e2579f20a68625c3003b801896c" FOREIGN KEY ("crew_id") REFERENCES "crews"("crew_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crew_memberships" ADD CONSTRAINT "FK_602ebe6297465ae580d41c98ce5" FOREIGN KEY ("technician_id") REFERENCES "technician_profiles"("technician_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "crews" ADD CONSTRAINT "FK_0fa3e85615472a797c4ef812d84" FOREIGN KEY ("home_service_area_id") REFERENCES "service_areas"("service_area_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "technician_profiles" ADD CONSTRAINT "FK_f323626eb69a9029bd79fd8808e" FOREIGN KEY ("technician_id") REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "technician_profiles" DROP CONSTRAINT "FK_f323626eb69a9029bd79fd8808e"`);
        await queryRunner.query(`ALTER TABLE "crews" DROP CONSTRAINT "FK_0fa3e85615472a797c4ef812d84"`);
        await queryRunner.query(`ALTER TABLE "crew_memberships" DROP CONSTRAINT "FK_602ebe6297465ae580d41c98ce5"`);
        await queryRunner.query(`ALTER TABLE "crew_memberships" DROP CONSTRAINT "FK_e2579f20a68625c3003b801896c"`);
        await queryRunner.query(`DROP TABLE "technician_profiles"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_0fa3e85615472a797c4ef812d8"`);
        await queryRunner.query(`DROP TABLE "crews"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_133e9b373b773d6c682e5c15af"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_09a41f857dcef2f00192fa1c32"`);
        await queryRunner.query(`DROP TABLE "crew_memberships"`);
    }
}
