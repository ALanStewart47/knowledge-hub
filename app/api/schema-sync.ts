import { sql } from "drizzle-orm";
import { getDb } from "./queries/connection";

/**
 * 幂等补齐线上库缺失的列。
 * 部署环境无法在此执行 drizzle-kit push，启动时自检信息表，
 * 只增不删，已有数据不受影响。
 */
export async function ensureSchemaColumns(): Promise<void> {
  const db = getDb();
  const [cols] = (await db.execute(sql`
    SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_settings'
  `)) as unknown as [Array<{ name: string }>];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has("mimoApiKey")) {
    await db.execute(sql`ALTER TABLE user_settings ADD COLUMN mimoApiKey text NULL`);
    console.log("[schema-sync] user_settings.mimoApiKey 已添加");
  }
}
