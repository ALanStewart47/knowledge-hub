import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { AUTO_SUMMARY_MODEL } from "@contracts/constants";
import {
  kbCategories,
  kbItems,
  kbPrinciples,
  kbWeeklyReports,
  records,
  summaries,
} from "../../db/schema";
import { callKimi, extractJson } from "../ai";
import { getDb } from "../queries/connection";
import { apiKeyForModel, getSettings } from "../queries/settings";

type Ctx = { userId: number; apiKey: string };

/** 取该用户调用指定模型所需的 API Key（按模型自动选平台） */
async function ctxOf(userId: number, model: string): Promise<Ctx> {
  const settings = await getSettings(userId);
  return { userId, apiKey: apiKeyForModel(settings, model) };
}

// ════════════════════════════════════════════════════════════
// 1. 录入时：生成核心内容摘要
// ════════════════════════════════════════════════════════════
export async function generateGist(opts: {
  userId: number;
  recordId: number;
  model: string;
}) {
  const db = getDb();
  const rec = (
    await db.select().from(records).where(eq(records.id, opts.recordId)).limit(1)
  )[0];
  if (!rec) return;

  const { apiKey } = await ctxOf(opts.userId, opts.model);
  const gist = await callKimi({
    apiKey,
    model: opts.model,
    system:
      "你是一名严谨的知识管理助手。把用户输入的原始记录提炼成「核心内容」：3-6 个要点，每条一句话，保留关键技术细节（错误名、命令、参数、结论），去除情绪性描述和废话。直接输出要点列表（每行一条，以「- 」开头），不要标题、不要解释。",
    user: `标题：${rec.title}\n\n原始内容：\n${rec.content}`,
    temperature: 0.3,
    maxTokens: 1200,
  });

  await db
    .update(records)
    .set({ gist, gistModel: opts.model })
    .where(eq(records.id, rec.id));

  // 同步进知识库（未分类，等待整理）
  await db.insert(kbItems).values({
    userId: opts.userId,
    sourceType: "gist",
    sourceId: rec.id,
    title: rec.title,
    body: gist,
  });
}

// ════════════════════════════════════════════════════════════
// 1b. 用户反馈修正提炼：原文 + 当前提炼 + 反馈 → 新提炼
// ════════════════════════════════════════════════════════════
export async function refineGist(opts: {
  userId: number;
  recordId: number;
  feedback: string;
  model: string;
}): Promise<string> {
  const db = getDb();
  const rec = (
    await db.select().from(records).where(eq(records.id, opts.recordId)).limit(1)
  )[0];
  if (!rec) throw new Error("记录不存在");

  const { apiKey } = await ctxOf(opts.userId, opts.model);
  const gist = await callKimi({
    apiKey,
    model: opts.model,
    system: `你是一名严谨的知识管理助手。用户已经有一份 AI 生成的「核心内容」提炼，但不满意，给出了修改意见。
请根据【原始内容】+【当前提炼】+【用户反馈】输出修正后的新版提炼。

要求：
- 优先满足用户反馈中提出的修改（补充遗漏、删除错误、调整侧重、改写说法等）；
- 未涉及的部分保持原有质量：3-6 个要点，每条一句话，保留关键技术细节（错误名、命令、参数、结论），去除情绪性描述和废话；
- 直接输出要点列表（每行一条，以「- 」开头），不要标题、不要解释、不要回应用户的客套话。`,
    user: `标题：${rec.title}\n\n【原始内容】\n${rec.content.slice(0, 15000)}\n\n【当前提炼】\n${rec.gist ?? "（暂无）"}\n\n【用户反馈】\n${opts.feedback}`,
    temperature: 0.3,
    maxTokens: 1500,
  });

  await db
    .update(records)
    .set({ gist, gistModel: opts.model })
    .where(eq(records.id, rec.id));

  // 同步更新知识库中对应的条目（若已存在则改内容，否则补插）
  const existing = await db
    .select()
    .from(kbItems)
    .where(
      and(eq(kbItems.userId, opts.userId), eq(kbItems.sourceType, "gist"), eq(kbItems.sourceId, rec.id)),
    )
    .limit(1);
  if (existing.length > 0) {
    await db
      .update(kbItems)
      .set({ body: gist, categoryId: null, classifiedAt: null })
      .where(eq(kbItems.id, existing[0].id));
  } else {
    await db.insert(kbItems).values({
      userId: opts.userId,
      sourceType: "gist",
      sourceId: rec.id,
      title: rec.title,
      body: gist,
    });
  }

  return gist;
}

// ════════════════════════════════════════════════════════════
// 2. 周期总结
// ════════════════════════════════════════════════════════════
function fmtPeriod(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export async function getWindowRecords(userId: number) {
  const db = getDb();
  return db
    .select()
    .from(records)
    .where(and(eq(records.userId, userId), isNull(records.summaryId)))
    .orderBy(asc(records.createdAt));
}

const INSIGHT_SYSTEM = `你是一名资深的个人效能与技术复盘顾问。用户会给你一段时间内记录的多条原始笔记（调试经验、开发笔记、AI 对话等）。请输出一份「模式洞察」总结，用中文 Markdown，结构如下：

## 概述
2-3 句话概括这段时间的活动主线。

## 主题聚类
把记录归成 2-5 个主题，每个主题给出名称和一句话说明。

## 模式与洞察
这是最重要的部分。找出重复出现的问题类型、根因规律、行为模式（例如"同类报错反复出现说明缺少某层防御""多数问题集中在发布环节"）。每条洞察要引用具体记录作为证据。

## 值得保留的经验
从记录中提炼出 3-5 条可复用的经验法则，每条一句话。

## 建议
2-3 条具体的、可执行的改进建议。

要求：基于记录内容说话，不编造；记录太少时如实说明样本不足。`;

const SIMPLE_SYSTEM = `你是一名知识管理助手。把用户这段时间的记录做一份简明总结，用中文 Markdown：

## 本期概览
一段话概括主要内容与数量。

## 要点清单
按主题列出 5-10 条要点，每条一句话。

要求：只基于给定记录，不发挥。`;

export async function runSummary(opts: {
  userId: number;
  kind: "manual" | "auto";
  model?: string;
}): Promise<{ summaryId: number; recordCount: number }> {
  const db = getDb();
  const model =
    opts.kind === "auto" ? AUTO_SUMMARY_MODEL : (opts.model ?? "kimi-k2.6");
  const { apiKey } = await ctxOf(opts.userId, model);

  const windowRecords = await getWindowRecords(opts.userId);
  if (windowRecords.length === 0) {
    throw new Error("当前窗口内没有新的记录，无法生成总结");
  }

  const material = windowRecords
    .map((r, i) => {
      const base = `【记录 ${i + 1}】${r.title}\n${r.content}`;
      return r.gist ? `${base}\n（核心内容：${r.gist}）` : base;
    })
    .join("\n\n---\n\n");

  const periodStart = windowRecords[0].createdAt;
  const periodEnd = new Date();
  const days = Math.max(
    1,
    Math.round((periodEnd.getTime() - periodStart.getTime()) / 86400000),
  );

  const content = await callKimi({
    apiKey,
    model,
    system: opts.kind === "manual" ? INSIGHT_SYSTEM : SIMPLE_SYSTEM,
    user: `时间范围：${fmtPeriod(periodStart)} 至 ${fmtPeriod(periodEnd)}（约 ${days} 天），共 ${windowRecords.length} 条记录。\n\n${material}`,
    temperature: opts.kind === "manual" ? 0.5 : 0.3,
    maxTokens: 6000,
  });

  const title = `${opts.kind === "manual" ? "模式洞察" : "自动总结"} · ${fmtPeriod(periodStart)} ~ ${fmtPeriod(periodEnd)}`;

  const inserted = await db.insert(summaries).values({
    userId: opts.userId,
    kind: opts.kind,
    status: opts.kind === "auto" ? "draft" : "kept",
    title,
    content,
    model,
    periodStart,
    periodEnd,
    recordCount: windowRecords.length,
  });
  const summaryId = Number(inserted[0].insertId);

  // 窗口关闭：记录归属此总结
  for (const r of windowRecords) {
    await db
      .update(records)
      .set({ summaryId })
      .where(eq(records.id, r.id));
  }

  // 手动总结（默认采纳）→ 立即入知识库
  if (opts.kind === "manual") {
    await db.insert(kbItems).values({
      userId: opts.userId,
      sourceType: "summary",
      sourceId: summaryId,
      title,
      body: content,
    });
  }

  return { summaryId, recordCount: windowRecords.length };
}

// ════════════════════════════════════════════════════════════
// 3. 知识库
// ════════════════════════════════════════════════════════════
export async function ensureKbCategories(userId: number, model: string) {
  const db = getDb();
  const existing = await db
    .select()
    .from(kbCategories)
    .where(eq(kbCategories.userId, userId));
  if (existing.length > 0) return existing;

  const { apiKey } = await ctxOf(userId, model);
  const result = await callKimi({
    apiKey,
    model,
    system: `你是一名知识管理专家，精通 PARA 方法与程序员的知识结构。为一个「个人效率 + 调试经验 + 开发笔记 + AI 对话收藏」的知识库设计一套分类体系。要求：
1. 5-8 个分类，覆盖：待解决的调试问题、已解决的调试方案、可复用代码模式、工具与配置、方法论与流程、AI 使用技巧、周期总结档案；
2. 分类之间边界清晰，一条内容只属于一个分类；
3. 输出严格的 JSON 数组，每项含 name（8 字以内）和 description（30 字以内，说明放什么）。
只输出 JSON，不要任何其他文字。`,
    user: "请设计分类体系。",
    temperature: 0.4,
    maxTokens: 1500,
  });

  const cats = extractJson<{ name: string; description: string }[]>(result);
  const created = [];
  for (let i = 0; i < cats.length; i++) {
    const r = await db.insert(kbCategories).values({
      userId,
      name: cats[i].name,
      description: cats[i].description,
      sortOrder: i,
      locked: "yes", // 第一版冻结
    });
    created.push({ id: Number(r[0].insertId), ...cats[i] });
  }
  return created;
}

export async function classifyKbItems(userId: number, model: string) {
  const db = getDb();
  const cats = await ensureKbCategories(userId, model);
  const unclassified = await db
    .select()
    .from(kbItems)
    .where(and(eq(kbItems.userId, userId), isNull(kbItems.categoryId)))
    .orderBy(asc(kbItems.createdAt))
    .limit(50);
  if (unclassified.length === 0) return { classified: 0 };

  const { apiKey } = await ctxOf(userId, model);
  const catList = cats
    .map((c) => `${c.id}: ${c.name}（${c.description}）`)
    .join("\n");
  const itemList = unclassified
    .map((it) => `ID=${it.id} 「${it.title}」\n${it.body.slice(0, 600)}`)
    .join("\n\n---\n\n");

  const result = await callKimi({
    apiKey,
    model,
    system: `你是知识库分类器。给定分类列表和一批条目，为每个条目选择最合适的一个分类。输出严格 JSON 对象：{ "条目ID": 分类ID, ... }。只输出 JSON。`,
    user: `分类列表：\n${catList}\n\n条目：\n${itemList}`,
    temperature: 0.1,
    maxTokens: 2000,
  });

  const mapping = extractJson<Record<string, number>>(result);
  let count = 0;
  for (const it of unclassified) {
    const catId = mapping[String(it.id)];
    if (catId && cats.some((c) => c.id === catId)) {
      await db
        .update(kbItems)
        .set({ categoryId: catId, classifiedAt: new Date() })
        .where(eq(kbItems.id, it.id));
      count++;
    }
  }
  return { classified: count };
}

export async function runKbWeeklyReport(userId: number, model: string) {
  const db = getDb();
  const { apiKey } = await ctxOf(userId, model);

  const cats = await ensureKbCategories(userId, model);
  await classifyKbItems(userId, model);

  const weekAgo = new Date(Date.now() - 7 * 86400000);
  const allItems = await db
    .select()
    .from(kbItems)
    .where(eq(kbItems.userId, userId))
    .orderBy(asc(kbItems.createdAt));
  const newItems = allItems.filter((it) => it.createdAt >= weekAgo);

  const now = new Date();
  const weekLabel = `${now.getFullYear()}-W${String(
    Math.ceil(
      ((now.getTime() - new Date(now.getFullYear(), 0, 1).getTime()) / 86400000 +
        1) /
        7,
    ),
  ).padStart(2, "0")}`;

  if (newItems.length === 0) {
    return { reportId: null, itemCount: 0 };
  }

  // ── 经验盘点：把经验条目的活跃情况也纳入周报 ──
  const principles = await db
    .select()
    .from(kbPrinciples)
    .where(and(eq(kbPrinciples.userId, userId), ne(kbPrinciples.status, "archived")))
    .orderBy(asc(kbPrinciples.lastEvidenceAt));
  const staleThreshold = new Date(Date.now() - 45 * 86400000);
  const hotPrinciples = principles.filter((p) => p.lastEvidenceAt >= weekAgo);
  const stalePrinciples = principles.filter((p) => p.lastEvidenceAt < staleThreshold);

  // 自动标记长期未被验证的经验为「陈旧」（仍可见，提示用户审视）
  for (const p of stalePrinciples.filter((x) => x.status === "active")) {
    await db
      .update(kbPrinciples)
      .set({ status: "stale" })
      .where(eq(kbPrinciples.id, p.id));
  }

  const catMap = new Map(cats.map((c) => [c.id, c.name]));
  const material = newItems
    .map(
      (it) =>
        `「${it.title}」[${it.categoryId ? (catMap.get(it.categoryId) ?? "未分类") : "未分类"}]\n${it.body.slice(0, 500)}`,
    )
    .join("\n\n---\n\n");

  const principleMaterial =
    principles.length > 0
      ? principles
          .map((p) => {
            const state =
              p.lastEvidenceAt >= weekAgo
                ? "本周活跃"
                : p.lastEvidenceAt < staleThreshold
                  ? "超45天未验证"
                  : "正常";
            return `经验ID=${p.id} 「${p.title}」v${p.version}（证据${p.evidenceCount}条，${state}）\n${p.content.slice(0, 400)}`;
          })
          .join("\n\n---\n\n")
      : "（经验库为空）";

  const content = await callKimi({
    apiKey,
    model,
    system: `你是知识库管理员。对本周新增的知识库条目和经验条目做归纳整理，输出中文 Markdown：
## 本周入库概览
数量、分布到各分类的情况。
## 主题归纳
把本周内容归成 2-4 个主题，说明知识版图的变化。
## 经验盘点
- 哪些经验本周被反复验证（热经验），说明其普适性在增强；
- 哪些经验长期未被触碰（可能已过时），建议用户审视或归档；
- 经验之间是否存在矛盾或可合并的条目，给出具体 ID 和理由。
## 值得重点关注
挑出最有长期价值的 1-3 条内容或经验，说明原因。
## 知识库健康度建议
指出空缺领域或重复内容，给 1-2 条建议。
只基于给定条目。经验盘点部分若经验库为空则如实说明。`,
    user: `本周新增 ${newItems.length} 条（知识库累计 ${allItems.length} 条）：\n\n${material}\n\n═══════════════\n\n【经验条目现状】共 ${principles.length} 条（本周活跃 ${hotPrinciples.length}，超45天未验证 ${stalePrinciples.length}）：\n\n${principleMaterial}`,
    temperature: 0.4,
    maxTokens: 5000,
  });

  const inserted = await db.insert(kbWeeklyReports).values({
    userId,
    weekLabel,
    content,
    itemCount: newItems.length,
  });
  return { reportId: Number(inserted[0].insertId), itemCount: newItems.length };
}
