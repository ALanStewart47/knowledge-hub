import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { records } from "../db/schema";
import { authedQuery, createRouter } from "./middleware";
import { getDb } from "./queries/connection";
import { ensureSettings, patchSettings, apiKeyForModel } from "./queries/settings";
import { providerOf, providerLabel } from "./ai";
import { generateGist, getWindowRecords, refineGist } from "./services/ai-tasks";
import { maybeRunAutoSummary } from "./services/auto-tasks";
import { reconcileRecord, type ReconcileRelation } from "./services/principles";

const modelSchema = z.enum([
  "kimi-k2.6",
  "kimi-k3",
  "kimi-k2.7-code",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "mimo-v2.5-pro",
  "mimo-v2.5",
]);

export const recordRouter = createRouter({
  list: authedQuery.query(({ ctx }) => {
    const db = getDb();
    return db
      .select()
      .from(records)
      .where(eq(records.userId, ctx.user.id))
      .orderBy(desc(records.createdAt));
  }),

  /** 录入新内容。自动总结待处理期间锁定录入。 */
  create: authedQuery
    .input(
      z.object({
        title: z.string().min(1, "标题不能为空").max(500),
        content: z.string().min(1, "内容不能为空"),
        model: modelSchema,
        autoGist: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const settings = await ensureSettings(ctx.user.id);

      // 自动总结待处理 → 锁定新内容输入
      if (settings.autoSummaryId) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "已生成 7 天自动总结，请先在「总结」页处理（采纳 / 放弃 / 与手动总结保留）后才能继续录入",
        });
      }

      const db = getDb();
      const inserted = await db.insert(records).values({
        userId: ctx.user.id,
        title: input.title,
        content: input.content,
      });
      const recordId = Number(inserted[0].insertId);

      // AI 生成核心内容：失败不拖垮录入，原文已保存
      let gistError: string | null = null;
      let relations: ReconcileRelation[] = [];
      if (input.autoGist) {
        if (!apiKeyForModel(settings, input.model)) {
          gistError = `未配置 ${providerLabel(providerOf(input.model))} 的 API Key，仅保存了原文`;
        } else {
          try {
            await generateGist({ userId: ctx.user.id, recordId, model: input.model });
            // 提炼成功后与经验库交叉比对：失败同样不拖垮录入
            try {
              relations = await reconcileRecord({
                userId: ctx.user.id,
                recordId,
                model: input.model,
              });
            } catch (err) {
              console.error("[reconcile] failed:", err);
            }
          } catch (err) {
            gistError =
              err instanceof Error ? `原文已保存，但提炼失败：${err.message}` : "提炼失败";
            console.error("[gist] failed:", err);
          }
        }
      }

      return { recordId, gistError, relations };
    }),

  delete: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      await db
        .delete(records)
        .where(and(eq(records.id, input.id), eq(records.userId, ctx.user.id)));
    }),

  /** 单条记录详情（原文 + 提炼） */
  detail: authedQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = getDb();
      const rec = (
        await db
          .select()
          .from(records)
          .where(and(eq(records.id, input.id), eq(records.userId, ctx.user.id)))
          .limit(1)
      )[0];
      if (!rec) throw new TRPCError({ code: "NOT_FOUND" });
      return rec;
    }),

  /** 用户反馈修正提炼：AI 按反馈重新提炼，并重新与经验库对账 */
  refineGist: authedQuery
    .input(z.object({ id: z.number(), feedback: z.string().min(1).max(2000), model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      const settings = await ensureSettings(ctx.user.id);
      if (!apiKeyForModel(settings, input.model)) {
        const label = providerLabel(providerOf(input.model));
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `请先到「设置」页配置 ${label} API Key`,
        });
      }
      const db = getDb();
      const rec = (
        await db
          .select()
          .from(records)
          .where(and(eq(records.id, input.id), eq(records.userId, ctx.user.id)))
          .limit(1)
      )[0];
      if (!rec) throw new TRPCError({ code: "NOT_FOUND" });

      const gist = await refineGist({
        userId: ctx.user.id,
        recordId: rec.id,
        feedback: input.feedback,
        model: input.model,
      });

      // 提炼变了，重新与经验库对账（失败不影响主流程）
      let relations: ReconcileRelation[] = [];
      try {
        relations = await reconcileRecord({
          userId: ctx.user.id,
          recordId: rec.id,
          model: input.model,
        });
      } catch (err) {
        console.error("[reconcile] failed:", err);
      }
      return { gist, relations };
    }),

  /** 对未提炼的记录补跑 AI 提炼 */
  regenGist: authedQuery
    .input(z.object({ id: z.number(), model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      const settings = await ensureSettings(ctx.user.id);
      if (!apiKeyForModel(settings, input.model)) {
        const label = providerLabel(providerOf(input.model));
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `请先到「设置」页配置 ${label} API Key`,
        });
      }
      const db = getDb();
      const rec = (
        await db
          .select()
          .from(records)
          .where(and(eq(records.id, input.id), eq(records.userId, ctx.user.id)))
          .limit(1)
      )[0];
      if (!rec) throw new TRPCError({ code: "NOT_FOUND" });
      await generateGist({ userId: ctx.user.id, recordId: rec.id, model: input.model });
      // 补提炼成功后同样做一次经验对账
      try {
        return await reconcileRecord({
          userId: ctx.user.id,
          recordId: rec.id,
          model: input.model,
        });
      } catch (err) {
        console.error("[reconcile] failed:", err);
        return [];
      }
    }),

  /** 总结页状态：窗口记录数、上次总结时间、自动总结草稿 */
  summaryState: authedQuery.query(async ({ ctx }) => {
    const settings = await ensureSettings(ctx.user.id);
    const window = await getWindowRecords(ctx.user.id);

    // 顺手检查是否该触发自动总结（兜底定时任务之外的触发）
    await maybeRunAutoSummary(ctx.user.id);
    const fresh = (await ensureSettings(ctx.user.id)) ?? settings;

    let autoDraft = null;
    if (fresh.autoSummaryId) {
      const { summaries } = await import("../db/schema");
      const db = getDb();
      autoDraft =
        (
          await db
            .select()
            .from(summaries)
            .where(eq(summaries.id, fresh.autoSummaryId))
            .limit(1)
        )[0] ?? null;
    }

    return {
      windowCount: window.length,
      windowSince: window[0]?.createdAt ?? null,
      lastSummaryAt: fresh.lastSummaryAt,
      autoDraft,
      hasApiKey: !!(fresh.moonshotApiKey || fresh.deepseekApiKey || fresh.mimoApiKey),
      defaultModel: fresh.defaultModel,
    };
  }),

  /** 设置：读取（密钥脱敏） */
  getSettings: authedQuery.query(async ({ ctx }) => {
    const s = await ensureSettings(ctx.user.id);
    const mask = (k: string | null) =>
      k ? `${k.slice(0, 6)}••••${k.slice(-4)}` : null;
    return {
      hasApiKey: !!(s.moonshotApiKey || s.deepseekApiKey || s.mimoApiKey),
      hasMoonshotKey: !!s.moonshotApiKey,
      hasDeepseekKey: !!s.deepseekApiKey,
      hasMimoKey: !!s.mimoApiKey,
      apiKeyPreview: mask(s.moonshotApiKey),
      deepseekKeyPreview: mask(s.deepseekApiKey),
      mimoKeyPreview: mask(s.mimoApiKey),
      defaultModel: s.defaultModel,
      lastSummaryAt: s.lastSummaryAt,
    };
  }),

  saveSettings: authedQuery
    .input(
      z.object({
        moonshotApiKey: z.string().max(200).optional(),
        deepseekApiKey: z.string().max(200).optional(),
        mimoApiKey: z.string().max(200).optional(),
        defaultModel: modelSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const data: Record<string, string> = {};
      if (input.moonshotApiKey !== undefined && input.moonshotApiKey !== "") {
        data.moonshotApiKey = input.moonshotApiKey.trim();
      }
      if (input.deepseekApiKey !== undefined && input.deepseekApiKey !== "") {
        data.deepseekApiKey = input.deepseekApiKey.trim();
      }
      if (input.mimoApiKey !== undefined && input.mimoApiKey !== "") {
        data.mimoApiKey = input.mimoApiKey.trim();
      }
      if (input.defaultModel) data.defaultModel = input.defaultModel;
      await patchSettings(ctx.user.id, data);
    }),
});
