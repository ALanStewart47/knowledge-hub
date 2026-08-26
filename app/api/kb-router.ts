import { and, asc, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import {
  kbCategories,
  kbItems,
  kbPrincipleEvidence,
  kbPrinciples,
  kbPrincipleVersions,
  kbWeeklyReports,
  records,
  summaries,
} from "../db/schema";
import { authedQuery, createRouter } from "./middleware";
import { getDb } from "./queries/connection";
import {
  classifyKbItems,
  ensureKbCategories,
  runKbWeeklyReport,
} from "./services/ai-tasks";
import {
  compressOldRecords,
  seedPrinciplesFromExisting,
} from "./services/principles";
import { COMPRESS_AFTER_DAYS } from "@contracts/constants";
import { TRPCError } from "@trpc/server";

const modelSchema = z.enum([
  "kimi-k2.6",
  "kimi-k3",
  "kimi-k2.7-code",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "mimo-v2.5-pro",
  "mimo-v2.5",
]);

export const kbRouter = createRouter({
  /** 分类 + 各分类条目数 */
  overview: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const cats = await db
      .select()
      .from(kbCategories)
      .where(eq(kbCategories.userId, ctx.user.id))
      .orderBy(asc(kbCategories.sortOrder));
    const items = await db
      .select()
      .from(kbItems)
      .where(eq(kbItems.userId, ctx.user.id))
      .orderBy(desc(kbItems.createdAt));
    const counts = new Map<number | null, number>();
    for (const it of items) {
      counts.set(it.categoryId, (counts.get(it.categoryId) ?? 0) + 1);
    }
    return {
      initialized: cats.length > 0,
      categories: cats.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 })),
      unclassifiedCount: counts.get(null) ?? 0,
      items: items.slice(0, 200),
    };
  }),

  /** 初始化 AI 分类体系（第一版生成后冻结） */
  initCategories: authedQuery
    .input(z.object({ model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      await ensureKbCategories(ctx.user.id, input.model);
    }),

  /** 整理：给未分类条目标注分类 */
  organize: authedQuery
    .input(z.object({ model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      return classifyKbItems(ctx.user.id, input.model);
    }),

  /** 手动触发本周归纳（定时任务之外也可随时跑） */
  runWeekly: authedQuery
    .input(z.object({ model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      return runKbWeeklyReport(ctx.user.id, input.model);
    }),

  weeklyReports: authedQuery.query(({ ctx }) => {
    const db = getDb();
    return db
      .select()
      .from(kbWeeklyReports)
      .where(eq(kbWeeklyReports.userId, ctx.user.id))
      .orderBy(desc(kbWeeklyReports.createdAt));
  }),

  // ── 经验条目（活体知识层）──────────────────────────────

  /** 经验条目列表（含分类名，陈旧置底，已归档不返回） */
  principles: authedQuery.query(async ({ ctx }) => {
    const db = getDb();
    const list = await db
      .select()
      .from(kbPrinciples)
      .where(
        and(eq(kbPrinciples.userId, ctx.user.id), ne(kbPrinciples.status, "archived")),
      )
      .orderBy(desc(kbPrinciples.lastEvidenceAt));
    const cats = await db
      .select()
      .from(kbCategories)
      .where(eq(kbCategories.userId, ctx.user.id));
    const catMap = new Map(cats.map((c) => [c.id, c.name]));
    return list.map((p) => ({ ...p, categoryName: p.categoryId ? (catMap.get(p.categoryId) ?? null) : null }));
  }),

  /** 单条经验详情：当前内容 + 版本历史 + 证据列表 */
  principleDetail: authedQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const db = getDb();
      const p = (
        await db
          .select()
          .from(kbPrinciples)
          .where(
            and(eq(kbPrinciples.id, input.id), eq(kbPrinciples.userId, ctx.user.id)),
          )
          .limit(1)
      )[0];
      if (!p) throw new TRPCError({ code: "NOT_FOUND" });

      const versions = await db
        .select()
        .from(kbPrincipleVersions)
        .where(eq(kbPrincipleVersions.principleId, p.id))
        .orderBy(desc(kbPrincipleVersions.version));

      const evidence = await db
        .select()
        .from(kbPrincipleEvidence)
        .where(eq(kbPrincipleEvidence.principleId, p.id))
        .orderBy(desc(kbPrincipleEvidence.createdAt))
        .limit(50);

      // 补证据来源标题
      const evidenceWithTitle = await Promise.all(
        evidence.map(async (ev) => {
          let sourceTitle = `#${ev.sourceId}`;
          if (ev.sourceType === "record") {
            const r = (
              await db
                .select({ title: records.title })
                .from(records)
                .where(eq(records.id, ev.sourceId))
                .limit(1)
            )[0];
            if (r) sourceTitle = r.title;
          } else {
            const s = (
              await db
                .select({ title: summaries.title })
                .from(summaries)
                .where(eq(summaries.id, ev.sourceId))
                .limit(1)
            )[0];
            if (s) sourceTitle = s.title;
          }
          return { ...ev, sourceTitle };
        }),
      );

      return { principle: p, versions, evidence: evidenceWithTitle };
    }),

  /** 归档经验（从列表隐藏，不再参与对账） */
  archivePrinciple: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      await db
        .update(kbPrinciples)
        .set({ status: "archived" })
        .where(
          and(eq(kbPrinciples.id, input.id), eq(kbPrinciples.userId, ctx.user.id)),
        );
    }),

  /** 把「陈旧」经验恢复正常 */
  revivePrinciple: authedQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      await db
        .update(kbPrinciples)
        .set({ status: "active" })
        .where(
          and(eq(kbPrinciples.id, input.id), eq(kbPrinciples.userId, ctx.user.id)),
        );
    }),

  /** 从存量记录/总结批量沉淀经验（初始化或补跑） */
  seedPrinciples: authedQuery
    .input(z.object({ model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      return seedPrinciplesFromExisting({ userId: ctx.user.id, model: input.model });
    }),

  /** 手动触发旧记录压缩（定时任务之外也可随时跑） */
  runCompression: authedQuery
    .input(z.object({ model: modelSchema }))
    .mutation(async ({ ctx, input }) => {
      return compressOldRecords({
        userId: ctx.user.id,
        model: input.model,
        olderThanDays: COMPRESS_AFTER_DAYS,
        limit: 20,
      });
    }),
});
