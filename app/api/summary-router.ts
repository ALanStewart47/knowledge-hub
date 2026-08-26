import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { kbItems, summaries } from "../db/schema";
import { authedQuery, createRouter } from "./middleware";
import { getDb } from "./queries/connection";
import { ensureSettings, patchSettings } from "./queries/settings";
import { runSummary } from "./services/ai-tasks";
import { reconcileContent } from "./services/principles";

const modelSchema = z.enum([
  "kimi-k2.6",
  "kimi-k3",
  "kimi-k2.7-code",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "mimo-v2.5-pro",
  "mimo-v2.5",
]);

/** 总结被采纳后，与经验库对账（失败不影响主流程） */
async function reconcileSummarySafe(userId: number, summaryId: number, model: string) {
  try {
    const db = getDb();
    const s = (
      await db.select().from(summaries).where(eq(summaries.id, summaryId)).limit(1)
    )[0];
    if (!s) return;
    await reconcileContent({
      userId,
      sourceType: "summary",
      sourceId: s.id,
      title: s.title,
      body: s.content,
      model,
    });
  } catch (err) {
    console.error("[reconcile-summary] failed:", err);
  }
}

export const summaryRouter = createRouter({
  list: authedQuery.query(({ ctx }) => {
    const db = getDb();
    return db
      .select()
      .from(summaries)
      .where(eq(summaries.userId, ctx.user.id))
      .orderBy(desc(summaries.createdAt));
  }),

  /**
   * 手动触发模式洞察总结。
   * 存在自动总结草稿时，resolution 决定其去向：
   *  - adopt    采纳自动总结（它转为 kept 入知识库，不再生成手动）
   *  - keep     两者都保留（自动转 kept + 生成手动）
   *  - discard  放弃自动总结（自动转 discarded + 生成手动）
   */
  runManual: authedQuery
    .input(
      z.object({
        model: modelSchema,
        resolution: z.enum(["adopt", "keep", "discard"]).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const settings = await ensureSettings(ctx.user.id);

      if (settings.autoSummaryId && !input.resolution) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "存在待处理的自动总结，请先选择处理方式",
        });
      }

      // 只采纳自动总结：转正并入知识库，不再生成手动
      if (settings.autoSummaryId && input.resolution === "adopt") {
        const autoId = settings.autoSummaryId;
        const auto = (
          await db.select().from(summaries).where(eq(summaries.id, autoId)).limit(1)
        )[0];
        if (!auto) throw new TRPCError({ code: "NOT_FOUND" });
        await db
          .update(summaries)
          .set({ status: "kept" })
          .where(eq(summaries.id, autoId));
        await db.insert(kbItems).values({
          userId: ctx.user.id,
          sourceType: "summary",
          sourceId: autoId,
          title: auto.title,
          body: auto.content,
        });
        await patchSettings(ctx.user.id, { autoSummaryId: null });
        await reconcileSummarySafe(ctx.user.id, autoId, input.model);
        return { mode: "adopted" as const, summaryId: autoId };
      }

      // keep / discard：先处理自动总结，再生成手动
      if (settings.autoSummaryId && input.resolution) {
        const autoId = settings.autoSummaryId;
        const auto = (
          await db.select().from(summaries).where(eq(summaries.id, autoId)).limit(1)
        )[0];
        if (input.resolution === "keep" && auto) {
          await db
            .update(summaries)
            .set({ status: "kept" })
            .where(eq(summaries.id, autoId));
          await db.insert(kbItems).values({
            userId: ctx.user.id,
            sourceType: "summary",
            sourceId: autoId,
            title: auto.title,
            body: auto.content,
          });
        } else if (input.resolution === "discard") {
          await db
            .update(summaries)
            .set({ status: "discarded" })
            .where(eq(summaries.id, autoId));
        }
        await patchSettings(ctx.user.id, { autoSummaryId: null });
        if (input.resolution === "keep" && auto) {
          await reconcileSummarySafe(ctx.user.id, autoId, input.model);
        }
      }

      const { summaryId, recordCount } = await runSummary({
        userId: ctx.user.id,
        kind: "manual",
        model: input.model,
      });
      await patchSettings(ctx.user.id, { lastSummaryAt: new Date() });
      await reconcileSummarySafe(ctx.user.id, summaryId, input.model);
      return { mode: "created" as const, summaryId, recordCount };
    }),

  /** 直接处理自动总结草稿（不生成手动总结） */
  resolveAuto: authedQuery
    .input(z.object({ resolution: z.enum(["adopt", "discard"]) }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const settings = await ensureSettings(ctx.user.id);
      if (!settings.autoSummaryId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "没有待处理的自动总结" });
      }
      const autoId = settings.autoSummaryId;
      const auto = (
        await db.select().from(summaries).where(eq(summaries.id, autoId)).limit(1)
      )[0];
      if (!auto) throw new TRPCError({ code: "NOT_FOUND" });

      if (input.resolution === "adopt") {
        await db
          .update(summaries)
          .set({ status: "kept" })
          .where(eq(summaries.id, autoId));
        await db.insert(kbItems).values({
          userId: ctx.user.id,
          sourceType: "summary",
          sourceId: autoId,
          title: auto.title,
          body: auto.content,
        });
        const settings2 = await ensureSettings(ctx.user.id);
        await reconcileSummarySafe(ctx.user.id, autoId, settings2.defaultModel);
      } else {
        await db
          .update(summaries)
          .set({ status: "discarded" })
          .where(eq(summaries.id, autoId));
      }
      await patchSettings(ctx.user.id, { autoSummaryId: null });
    }),

  delete: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      await db
        .delete(summaries)
        .where(and(eq(summaries.id, input.id), eq(summaries.userId, ctx.user.id)));
    }),
});
