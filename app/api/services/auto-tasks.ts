import { AUTO_SUMMARY_DAYS, AUTO_SUMMARY_MODEL, COMPRESS_AFTER_DAYS } from "@contracts/constants";
import { users } from "../../db/schema";
import { getDb } from "../queries/connection";
import { apiKeyForModel, ensureSettings, patchSettings } from "../queries/settings";
import { getWindowRecords, runKbWeeklyReport, runSummary } from "./ai-tasks";
import { compressOldRecords } from "./principles";

/**
 * 7 天规则：
 * - 距上次总结（手动或自动）超过 7 天且窗口内有新记录 → 自动生成 draft 自动总结
 * - 自动总结存在期间，录入被锁定（由 record 路由检查 autoSummaryId）
 */
export async function maybeRunAutoSummary(userId: number): Promise<boolean> {
  const settings = await ensureSettings(userId);
  // 自动总结固定用 AUTO_SUMMARY_MODEL，检查对应平台的 key
  if (!apiKeyForModel(settings, AUTO_SUMMARY_MODEL)) return false;
  if (settings.autoSummaryId) return false; // 已有待处理的自动总结

  const anchor = settings.lastSummaryAt;
  if (!anchor) return false; // 首次使用，等用户手动发起第一次总结

  const days = (Date.now() - anchor.getTime()) / 86400000;
  if (days < AUTO_SUMMARY_DAYS) return false;

  const windowRecords = await getWindowRecords(userId);
  if (windowRecords.length === 0) return false;

  try {
    const { summaryId } = await runSummary({ userId, kind: "auto" });
    await patchSettings(userId, {
      autoSummaryId: summaryId,
      lastSummaryAt: new Date(),
    });
    console.log(`[auto-summary] user=${userId} summary=${summaryId}`);
    return true;
  } catch (err) {
    console.error(`[auto-summary] failed for user=${userId}:`, err);
    return false;
  }
}

/** 扫描所有用户执行自动总结（定时任务调用） */
export async function autoSummarySweep() {
  const db = getDb();
  const eligible = await db
    .select({ id: users.id })
    .from(users);
  let ran = 0;
  for (const u of eligible) {
    if (await maybeRunAutoSummary(u.id)) ran++;
  }
  return ran;
}

/** 每周五晚 21:00：知识库自动归纳（定时任务调用） */
export async function kbWeeklySweep() {
  const db = getDb();
  const allUsers = await db.select({ id: users.id }).from(users);
  let ran = 0;
  for (const u of allUsers) {
    const settings = await ensureSettings(u.id);
    if (!apiKeyForModel(settings, settings.defaultModel)) continue;
    try {
      const r = await runKbWeeklyReport(u.id, settings.defaultModel);
      if (r.reportId) ran++;
    } catch (err) {
      console.error(`[kb-weekly] failed for user=${u.id}:`, err);
    }
  }
  return ran;
}

/** 旧记录压缩：已被经验吸收且超期的原文 → 高密度摘要（定时任务调用） */
export async function compressionSweep() {
  const db = getDb();
  const allUsers = await db.select({ id: users.id }).from(users);
  let total = 0;
  for (const u of allUsers) {
    const settings = await ensureSettings(u.id);
    if (!apiKeyForModel(settings, settings.defaultModel)) continue;
    try {
      const r = await compressOldRecords({
        userId: u.id,
        model: settings.defaultModel,
        olderThanDays: COMPRESS_AFTER_DAYS,
        limit: 20,
      });
      total += r.compressed;
    } catch (err) {
      console.error(`[compression] failed for user=${u.id}:`, err);
    }
  }
  return total;
}

let timersStarted = false;
/** 服务启动时注册定时器 */
export function startSchedulers() {
  if (timersStarted) return;
  timersStarted = true;

  // 自动总结：每小时扫描一次
  setInterval(() => {
    autoSummarySweep().catch((e) => console.error("[auto-summary sweep]", e));
  }, 60 * 60 * 1000);

  // 周五 21:00 知识库归纳：每 30 分钟检查一次，命中当周窗口只跑一次
  let lastRunDay = "";
  setInterval(
    () => {
      const now = new Date();
      const dayKey = now.toISOString().slice(0, 10);
      if (now.getDay() === 5 && now.getHours() >= 21 && lastRunDay !== dayKey) {
        lastRunDay = dayKey;
        kbWeeklySweep().catch((e) => console.error("[kb-weekly sweep]", e));
      }
    },
    30 * 60 * 1000,
  );

  // 旧记录压缩：每天凌晨 4 点扫一次
  let lastCompressDay = "";
  setInterval(
    () => {
      const now = new Date();
      const dayKey = now.toISOString().slice(0, 10);
      if (now.getHours() >= 4 && lastCompressDay !== dayKey) {
        lastCompressDay = dayKey;
        compressionSweep().catch((e) => console.error("[compression sweep]", e));
      }
    },
    60 * 60 * 1000,
  );

  console.log(
    "[scheduler] auto-summary hourly + kb-weekly Fri 21:00 + compression daily started",
  );
}
