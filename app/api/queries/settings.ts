import { eq } from "drizzle-orm";
import { providerOf } from "../ai";
import { userSettings } from "../../db/schema";
import { getDb } from "./connection";

/** 按模型取对应平台的 API Key（Kimi / DeepSeek） */
export function apiKeyForModel(
  settings: { moonshotApiKey: string | null; deepseekApiKey: string | null } | null,
  model: string,
): string {
  if (!settings) return "";
  return providerOf(model) === "deepseek"
    ? (settings.deepseekApiKey ?? "")
    : (settings.moonshotApiKey ?? "");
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
