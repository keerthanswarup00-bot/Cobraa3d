import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "site_settings"
      ALTER COLUMN "phone" SET DEFAULT '+91 70194 33035',
      ALTER COLUMN "vcard_phone" SET DEFAULT '+91 70194 33035';
    UPDATE "site_settings"
      SET "phone" = '+91 70194 33035',
          "vcard_phone" = '+91 70194 33035',
          "whatsapp_number" = '917019433035';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Keep the official contact numbers when rolling back the defaults.
  await db.execute(sql`
    ALTER TABLE "site_settings"
      ALTER COLUMN "phone" DROP DEFAULT,
      ALTER COLUMN "vcard_phone" DROP DEFAULT;
  `)
}
