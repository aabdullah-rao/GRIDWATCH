export class CreateInfrastructureAndAssetTables1797429383986 {
  name = 'CreateInfrastructureAndAssetTables1797429383986';

  async up(queryRunner) {
    // EntitySchema emits BY DEFAULT. These identity keys require ALWAYS.
    await queryRunner.query(`CREATE TABLE "service_areas" (
        "service_area_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
        "area_code" character varying(30) NOT NULL,
        "area_name" character varying(120) NOT NULL,
        "description" text,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_e53dfc9826056bfcd80b25b9a0d" UNIQUE ("area_code"),
        CONSTRAINT "PK_c4e6088851a3cfab1cb81c03233" PRIMARY KEY ("service_area_id")
      )`);
    await queryRunner.query(`CREATE TABLE "zones" (
        "zone_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
        "service_area_id" bigint NOT NULL,
        "zone_code" character varying(30) NOT NULL,
        "zone_name" character varying(120) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_09777d316e1294351bb9467e844" UNIQUE ("service_area_id", "zone_code"),
        CONSTRAINT "PK_b536906901e675e2e30fe819542" PRIMARY KEY ("zone_id")
      )`);
    await queryRunner.query(`CREATE INDEX "IDX_0a38a3e1530fda06c1ec2ea92f" ON "zones" ("service_area_id", "is_active")`);
    await queryRunner.query(`ALTER TABLE "zones"
        ADD CONSTRAINT "FK_010c040e7b71a4a9318a60282e2" FOREIGN KEY ("service_area_id")
        REFERENCES "service_areas"("service_area_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    await queryRunner.query(`CREATE TABLE "feeders" (
        "feeder_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
        "zone_id" bigint NOT NULL,
        "feeder_code" character varying(40) NOT NULL,
        "feeder_name" character varying(120) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_df959919ae65b73732e0f660553" UNIQUE ("zone_id", "feeder_code"),
        CONSTRAINT "PK_751419428d863f2b2cef62435be" PRIMARY KEY ("feeder_id")
      )`);
    await queryRunner.query(`CREATE INDEX "IDX_4b35902e61df7d54a852d8ade1" ON "feeders" ("zone_id", "is_active")`);
    await queryRunner.query(`ALTER TABLE "feeders"
        ADD CONSTRAINT "FK_bae6ccf9fc9936307404f9242f3" FOREIGN KEY ("zone_id")
        REFERENCES "zones"("zone_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    await queryRunner.query(`CREATE TABLE "asset_types" (
        "asset_type_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
        "type_code" character varying(40) NOT NULL,
        "type_name" character varying(100) NOT NULL,
        "description" text,
        "default_maintenance_interval_days" integer,
        CONSTRAINT "UQ_d9eaa523d55a1cfd2162a5f1005" UNIQUE ("type_code"),
        CONSTRAINT "UQ_e65d95b02ba311da42859d78bbd" UNIQUE ("type_name"),
        CONSTRAINT "CHK_9e5a07cd6608849e8575c42c20" CHECK ("default_maintenance_interval_days" > 0),
        CONSTRAINT "PK_f201cc1c160363ea58f6e4427d6" PRIMARY KEY ("asset_type_id")
      )`);
    await queryRunner.query(`CREATE TABLE "assets" (
        "asset_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
        "asset_tag" character varying(60) NOT NULL,
        "asset_name" character varying(150) NOT NULL,
        "asset_type_id" bigint NOT NULL,
        "zone_id" bigint NOT NULL,
        "feeder_id" bigint,
        "location_description" character varying(250) NOT NULL,
        "installation_date" date,
        "rated_capacity" numeric(12,2),
        "rating_unit" character varying(20),
        "condition_score" numeric(5,2),
        "condition_label" character varying(30),
        "asset_status" character varying(20) NOT NULL DEFAULT 'active',
        "notes" text,
        "created_by" bigint,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "archived_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "UQ_490daec7711d8e8bedd6a5a7caa" UNIQUE ("asset_tag"),
        CONSTRAINT "CHK_c03070b02224dd181537c5f407" CHECK ("rated_capacity" >= 0),
        CONSTRAINT "CHK_127ae8891149fa4557acb1510a" CHECK ("condition_score" BETWEEN 0 AND 100),
        CONSTRAINT "CHK_aea5f64278d40160f22b2a0b88" CHECK ("asset_status" IN ('active', 'inactive', 'under_maintenance', 'archived')),
        CONSTRAINT "PK_ba1dca7766f77b6c475091f860c" PRIMARY KEY ("asset_id")
      )`);
    await queryRunner.query(`CREATE INDEX "IDX_da493e91ca18dfd838112175ae" ON "assets" ("zone_id", "asset_type_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_e4d25dea85ca59c3415cf6c30a" ON "assets" ("feeder_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_0e8e077ddb5aaba4f11cbd605e" ON "assets" ("asset_status")`);
    await queryRunner.query(`ALTER TABLE "assets"
        ADD CONSTRAINT "FK_d43ed9e838f74bcc07b1266a8d6" FOREIGN KEY ("asset_type_id")
        REFERENCES "asset_types"("asset_type_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "assets"
        ADD CONSTRAINT "FK_e6d144575b6594a14b86087acdd" FOREIGN KEY ("zone_id")
        REFERENCES "zones"("zone_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "assets"
        ADD CONSTRAINT "FK_e4d25dea85ca59c3415cf6c30a2" FOREIGN KEY ("feeder_id")
        REFERENCES "feeders"("feeder_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "assets"
        ADD CONSTRAINT "FK_dccd1dbe2c036b9ab80876466b7" FOREIGN KEY ("created_by")
        REFERENCES "users"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
  }

  async down(queryRunner) {
    await queryRunner.query(`DROP TABLE "assets"`);
    await queryRunner.query(`DROP TABLE "asset_types"`);
    await queryRunner.query(`DROP TABLE "feeders"`);
    await queryRunner.query(`DROP TABLE "zones"`);
    await queryRunner.query(`DROP TABLE "service_areas"`);
  }
}
