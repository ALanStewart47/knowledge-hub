import { eq } from "drizzle-orm";
import { providerOf } from "../ai";
import { userSettings } from "../../db/schema";
import { getDb } from "./connection";

/** 按模型取对应平台的 API Key（Kimi / DeepSeek / 小米 MiMo） */
export function apiKeyForModel(
  settings: {
    moonshotApiKey: string | null;
    deepseekApiKey: string | null;
    mimoApiKey: string | null;
  } | null,
  model: string,
): string {
  if (!settings) return "";
  const provider = providerOf(model);
  if (provider === "deepseek") return settings.deepseekApiKey ?? "";
  if (provider === "mimo") return settings.mimoApiKey ?? "";
  return settings.moonshotApiKey ?? "";
}

export async function getSettings(userId: number) {
  const db = getDb();
  const rows = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function ensureSettings(userId: number) {
  const existing = await getSettings(userId);
  if (existing) return existing;
  const db = getDb();
  await db.insert(userSettings).values({ userId });
  return (await getSettings(userId))!;
}

export async function patchSettings(
  userId: number,
  data: Partial<
    Pick<
      typeof userSettings.$inferInsert,
      | "moonshotApiKey"
      | "deepseekApiKey"
      | "mimoApiKey"
      | "defaultModel"
      | "lastSummaryAt"
      | "autoSummaryId"
    >
  >,
) {
  await ensureSettings(userId);
  const db = getDb();
  await db
    .update(userSettings)
    .set(data)
    .where(eq(userSettings.userId, userId));
}
