import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "site_settings"
      ALTER COLUMN "email" SET DEFAULT 'hello@cobraa3d.com',
      ALTER COLUMN "vcard_email" SET DEFAULT 'hello@cobraa3d.com',
      ADD COLUMN "support_email" varchar DEFAULT 'support@cobraa3d.com';
    UPDATE "site_settings"
      SET "email" = 'hello@cobraa3d.com', "vcard_email" = 'hello@cobraa3d.com';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // The new business contact values remain valid after rolling back the schema.
  await db.execute(sql`
    ALTER TABLE "site_settings"
      ALTER COLUMN "email" DROP DEFAULT,
      ALTER COLUMN "vcard_email" DROP DEFAULT,
      DROP COLUMN "support_email";
  `)
}
