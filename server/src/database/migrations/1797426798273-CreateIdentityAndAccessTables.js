/**
 * @typedef {import('typeorm').MigrationInterface} MigrationInterface
 * @typedef {import('typeorm').QueryRunner} QueryRunner
 */

/**
 * @class
 * @implements {MigrationInterface}
 */
export class CreateIdentityAndAccessTables1797426798273 {
    name = 'CreateIdentityAndAccessTables1797426798273'

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        // TypeORM 1.1.4 emits BY DEFAULT for EntitySchema identities. Keep all three as ALWAYS.
        await queryRunner.query(`CREATE TABLE "permissions" (
            "permission_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
            "permission_key" character varying(100) NOT NULL,
            "module" character varying(50) NOT NULL,
            "description" character varying(250) NOT NULL,
            CONSTRAINT "UQ_3e3b7dd3ed2cf02975cd963bcd3" UNIQUE ("permission_key"),
            CONSTRAINT "PK_1717db2235a5b169822e7f753b1" PRIMARY KEY ("permission_id")
        )`);
        await queryRunner.query(`CREATE TABLE "role_permissions" (
            "role_id" bigint NOT NULL,
            "permission_id" bigint NOT NULL,
            "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            CONSTRAINT "PK_25d24010f53bb80b78e412c9656" PRIMARY KEY ("role_id", "permission_id")
        )`);
        await queryRunner.query(`CREATE INDEX "IDX_17022daf3f885f7d35423e9971" ON "role_permissions" ("permission_id")`);
        await queryRunner.query(`CREATE TABLE "roles" (
            "role_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
            "role_name" character varying(60) NOT NULL,
            "description" character varying(250),
            "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            CONSTRAINT "UQ_ac35f51a0f17e3e1fe121126039" UNIQUE ("role_name"),
            CONSTRAINT "PK_09f4c8130b54f35925588a37b6a" PRIMARY KEY ("role_id")
        )`);
        await queryRunner.query(`CREATE TABLE "users" (
            "user_id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
            "role_id" bigint NOT NULL,
            "employee_no" character varying(30),
            "full_name" character varying(120) NOT NULL,
            "email" character varying(254) NOT NULL,
            "phone" character varying(30),
            "password_hash" character varying(255) NOT NULL,
            "account_status" character varying(20) NOT NULL DEFAULT 'active',
            "is_active" boolean NOT NULL DEFAULT true,
            "last_login_at" TIMESTAMP WITH TIME ZONE,
            "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
            "archived_at" TIMESTAMP WITH TIME ZONE,
            CONSTRAINT "UQ_4e236b4462230b373462400f4ed" UNIQUE ("employee_no"),
            CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"),
            CONSTRAINT "CHK_38b204a9d65482c5282a89ef0b" CHECK ("account_status" IN ('active', 'inactive', 'locked')),
            CONSTRAINT "PK_96aac72f1574b88752e9fb00089" PRIMARY KEY ("user_id")
        )`);
        await queryRunner.query(`CREATE INDEX "IDX_de1eb2f081cd58473549bbaabe" ON "users" ("role_id", "is_active")`);
        await queryRunner.query(`ALTER TABLE "role_permissions" ADD CONSTRAINT "FK_178199805b901ccd220ab7740ec" FOREIGN KEY ("role_id") REFERENCES "roles"("role_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "role_permissions" ADD CONSTRAINT "FK_17022daf3f885f7d35423e9971e" FOREIGN KEY ("permission_id") REFERENCES "permissions"("permission_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "users" ADD CONSTRAINT "FK_a2cecd1a3531c0b041e29ba46e1" FOREIGN KEY ("role_id") REFERENCES "roles"("role_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "users" DROP CONSTRAINT "FK_a2cecd1a3531c0b041e29ba46e1"`);
        await queryRunner.query(`ALTER TABLE "role_permissions" DROP CONSTRAINT "FK_17022daf3f885f7d35423e9971e"`);
        await queryRunner.query(`ALTER TABLE "role_permissions" DROP CONSTRAINT "FK_178199805b901ccd220ab7740ec"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_de1eb2f081cd58473549bbaabe"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TABLE "roles"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_17022daf3f885f7d35423e9971"`);
        await queryRunner.query(`DROP TABLE "role_permissions"`);
        await queryRunner.query(`DROP TABLE "permissions"`);
    }
}
