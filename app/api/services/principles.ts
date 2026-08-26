import { and, asc, desc, eq, isNull, lt } from "drizzle-orm";
import {
  kbCategories,
  kbPrincipleEvidence,
  kbPrinciples,
  kbPrincipleVersions,
  records,
} from "../../db/schema";
import { callKimi, extractJson } from "../ai";
import { getDb } from "../queries/connection";
import { apiKeyForModel, getSettings } from "../queries/settings";

// ════════════════════════════════════════════════════════════
// 经验对账：新内容 vs 已有经验条目
// reinforce = 验证已有经验 / refine = 补充修正 / create = 沉淀新经验 / none = 仅归档
// ════════════════════════════════════════════════════════════

export type ReconcileRelation = {
  type: "reinforce" | "refine" | "create";
  principleId: number;
  principleTitle: string;
  note: string;
  version?: number;
};

type ReconcileAction = {
  type: "reinforce" | "refine" | "create" | "none";
  principleId?: number | null;
  title?: string;
  content?: string;
  categoryId?: number | null;
  note?: string;
};

const RECONCILE_SYSTEM = `你是一名资深技术知识管理员，负责养护一个「会成长的经验库」。
经验库中的每条「经验条目」都是跨多次记录沉淀下来的方法论（例如某类 Bug 的排查套路、代码编写要点、流程优化经验），会随着新内容不断更新。

给你一条新内容和现有经验条目列表，判断它们的关系，输出严格 JSON：
{
  "actions": [
    {
      "type": "reinforce" | "refine" | "create" | "none",
      "principleId": number | null,
      "title": "string，仅 create 时必填，20 字以内，点明方法论主题",
      "content": "string，refine/create 时必填。Markdown 格式，包含：## 结论（一句话核心经验）、## 适用场景、## 要点（3-6 条）、## 注意事项。refine 时输出融合新旧内容后的完整新版",
      "categoryId": number | null,
      "note": "string，50 字以内，说明新内容与该经验的关系"
    }
  ]
}

裁决规则：
1. 新内容验证了已有经验（同类问题、相同结论、又一例证）→ reinforce，principleId 指向该条目
2. 新内容补充或修正了已有经验的细节、边界、步骤 → refine，content 输出融合后的完整新版
3. 新内容含有可复用的方法论/经验/教训，且没有对应条目 → create，categoryId 从给定分类中选最合适的
4. 纯流水账、一次性事件、没有沉淀价值 → actions 返回空数组
5. 最多输出 2 个 actions；只输出 JSON，不要任何其他文字`;

async function loadPrinciples(userId: number) {
  const db = getDb();
  return db
    .select()
    .from(kbPrinciples)
    .where(and(eq(kbPrinciples.userId, userId), eq(kbPrinciples.status, "active")))
    .orderBy(desc(kbPrinciples.lastEvidenceAt))
    .limit(40);
}

async function applyNewVersion(opts: {
  principleId: number;
  content: string;
  changeNote: string;
}) {
  const db = getDb();
  const p = (
    await db
      .select()
      .from(kbPrinciples)
      .where(eq(kbPrinciples.id, opts.principleId))
      .limit(1)
  )[0];
  if (!p) return null;
  const nextVersion = p.version + 1;
  await db
    .update(kbPrinciples)
    .set({
      content: opts.content,
      version: nextVersion,
      evidenceCount: p.evidenceCount + 1,
      lastEvidenceAt: new Date(),
    })
    .where(eq(kbPrinciples.id, p.id));
  await db.insert(kbPrincipleVersions).values({
    principleId: p.id,
    version: nextVersion,
    content: opts.content,
    changeNote: opts.changeNote,
  });
  return nextVersion;
}

async function addEvidence(opts: {
  principleId: number;
  sourceType: "record" | "summary";
  sourceId: number;
  relation: "reinforce" | "refine" | "new";
  note: string;
}) {
  const db = getDb();
  await db.insert(kbPrincipleEvidence).values({
    principleId: opts.principleId,
    sourceType: opts.sourceType,
    sourceId: opts.sourceId,
    relation: opts.relation,
    note: opts.note.slice(0, 490),
  });
}

/**
 * 核心入口：拿一条新内容（记录 gist 或总结）与经验库对账。
 * 返回发生的关联（供前端反馈），失败抛错由调用方兜底。
 */
export async function reconcileContent(opts: {
  userId: number;
  sourceType: "record" | "summary";
  sourceId: number;
  title: string;
  body: string;
  model: string;
}): Promise<ReconcileRelation[]> {
  const db = getDb();
  const settings = await getSettings(opts.userId);
  const apiKey = apiKeyForModel(settings, opts.model);
  if (!apiKey) return [];

  const principles = await loadPrinciples(opts.userId);
  const cats = await db
    .select()
    .from(kbCategories)
    .where(eq(kbCategories.userId, opts.userId));

  const principleList =
    principles.length > 0
      ? principles
          .map(
            (p) =>
              `经验ID=${p.id} 「${p.title}」(v${p.version}，证据${p.evidenceCount}条)\n${p.content.slice(0, 800)}`,
          )
          .join("\n\n---\n\n")
      : "（经验库为空）";
  const catList =
    cats.length > 0
      ? cats.map((c) => `${c.id}: ${c.name}（${c.description}）`).join("\n")
      : "（无分类，categoryId 填 null）";

  const result = await callKimi({
    apiKey,
    model: opts.model,
    system: RECONCILE_SYSTEM,
    user: `【新内容】「${opts.title}」\n${opts.body.slice(0, 3000)}\n\n【现有经验条目】\n${principleList}\n\n【分类列表】\n${catList}`,
    maxTokens: 4000,
  });

  const parsed = extractJson<{ actions?: ReconcileAction[] }>(result);
  const actions = (parsed.actions ?? []).slice(0, 2);
  const relations: ReconcileRelation[] = [];

  for (const a of actions) {
    const note = (a.note ?? "").slice(0, 490);
    if (a.type === "reinforce" && a.principleId) {
      const p = principles.find((x) => x.id === a.principleId);
      if (!p) continue;
      await db
        .update(kbPrinciples)
        .set({
          evidenceCount: p.evidenceCount + 1,
          lastEvidenceAt: new Date(),
          // 被重新验证的经验从 stale 复活
          status: "active",
        })
        .where(eq(kbPrinciples.id, p.id));
      await addEvidence({
        principleId: p.id,
        sourceType: opts.sourceType,
        sourceId: opts.sourceId,
        relation: "reinforce",
        note,
      });
      relations.push({ type: "reinforce", principleId: p.id, principleTitle: p.title, note });
    } else if (a.type === "refine" && a.principleId && a.content) {
      const p = principles.find((x) => x.id === a.principleId);
      if (!p) continue;
      const nextVersion = await applyNewVersion({
        principleId: p.id,
        content: a.content,
        changeNote: note || `由「${opts.title}」修正`,
      });
      if (!nextVersion) continue;
      await addEvidence({
        principleId: p.id,
        sourceType: opts.sourceType,
        sourceId: opts.sourceId,
        relation: "refine",
        note,
      });
      relations.push({
        type: "refine",
        principleId: p.id,
        principleTitle: p.title,
        note,
        version: nextVersion,
      });
    } else if (a.type === "create" && a.title && a.content) {
      const categoryId =
        a.categoryId && cats.some((c) => c.id === a.categoryId) ? a.categoryId : null;
      const inserted = await db.insert(kbPrinciples).values({
        userId: opts.userId,
        categoryId,
        title: a.title.slice(0, 290),
        content: a.content,
        version: 1,
        evidenceCount: 1,
      });
      const pid = Number(inserted[0].insertId);
      await db.insert(kbPrincipleVersions).values({
        principleId: pid,
        version: 1,
        content: a.content,
        changeNote: `由「${opts.title}」沉淀`,
      });
      await addEvidence({
        principleId: pid,
        sourceType: opts.sourceType,
        sourceId: opts.sourceId,
        relation: "new",
        note,
      });
      relations.push({ type: "create", principleId: pid, principleTitle: a.title, note, version: 1 });
    }
  }
  return relations;
}

/** 记录提炼后自动对账（供 record 路由调用，带记录上下文） */
export async function reconcileRecord(opts: {
  userId: number;
  recordId: number;
  model: string;
}): Promise<ReconcileRelation[]> {
  const db = getDb();
  const rec = (
    await db.select().from(records).where(eq(records.id, opts.recordId)).limit(1)
  )[0];
  if (!rec?.gist) return [];
  return reconcileContent({
    userId: opts.userId,
    sourceType: "record",
    sourceId: rec.id,
    title: rec.title,
    body: rec.gist,
    model: opts.model,
  });
}

/** 从存量内容批量沉淀经验（初始化/补跑用） */
export async function seedPrinciplesFromExisting(opts: {
  userId: number;
  model: string;
  limit?: number;
}): Promise<{ processed: number; relations: number }> {
  const db = getDb();
  const recs = await db
    .select()
    .from(records)
    .where(eq(records.userId, opts.userId))
    .orderBy(asc(records.createdAt))
    .limit(opts.limit ?? 30);

  let processed = 0;
  let relations = 0;
  for (const r of recs) {
    if (!r.gist) continue;
    // 已作为证据对账过的记录跳过
    const ev = await db
      .select({ id: kbPrincipleEvidence.id })
      .from(kbPrincipleEvidence)
      .where(
        and(
          eq(kbPrincipleEvidence.sourceType, "record"),
          eq(kbPrincipleEvidence.sourceId, r.id),
        ),
      )
      .limit(1);
    if (ev.length > 0) continue;
    try {
      const rel = await reconcileRecord({
        userId: opts.userId,
        recordId: r.id,
        model: opts.model,
      });
      relations += rel.length;
      processed++;
    } catch (err) {
      console.error(`[reconcile-seed] record=${r.id} failed:`, err);
    }
  }
  return { processed, relations };
}

// ════════════════════════════════════════════════════════════
// 旧记录压缩：已被经验吸收且超期的原文 → 高密度摘要
// ════════════════════════════════════════════════════════════
export async function compressOldRecords(opts: {
  userId: number;
  model: string;
  olderThanDays: number;
  limit?: number;
}): Promise<{ compressed: number }> {
  const db = getDb();
  const settings = await getSettings(opts.userId);
  const apiKey = apiKeyForModel(settings, opts.model);
  if (!apiKey) return { compressed: 0 };

  const cutoff = new Date(Date.now() - opts.olderThanDays * 86400000);
  const candidates = await db
    .select()
    .from(records)
    .where(
      and(
        eq(records.userId, opts.userId),
        isNull(records.compressedAt),
        lt(records.createdAt, cutoff),
      ),
    )
    .orderBy(asc(records.createdAt))
    .limit(opts.limit ?? 10);

  let compressed = 0;
  for (const r of candidates) {
    // 只压缩已被经验库吸收的记录（知识已沉淀，原文才可瘦身）
    const ev = await db
      .select({ id: kbPrincipleEvidence.id })
      .from(kbPrincipleEvidence)
      .where(
        and(
          eq(kbPrincipleEvidence.sourceType, "record"),
          eq(kbPrincipleEvidence.sourceId, r.id),
        ),
      )
      .limit(1);
    if (ev.length === 0) continue;

    try {
      const digest = await callKimi({
        apiKey,
        model: opts.model,
        system:
          "你是知识压缩器。把一条旧记录压缩成 200 字以内的高密度摘要：只保留关键事实（问题、根因、解决方案、参数、结论），去掉一切过程性描述。直接输出摘要正文，不要标题。",
        user: `标题：${r.title}\n\n原文：\n${r.content.slice(0, 20000)}`,
        maxTokens: 600,
      });
      const header = `> 📦 本记录已于 ${new Date().toISOString().slice(0, 10)} 自动压缩（原文 ${r.content.length} 字，知识已沉淀至经验条目）\n\n`;
      await db
        .update(records)
        .set({ content: header + digest, compressedAt: new Date() })
        .where(eq(records.id, r.id));
      compressed++;
    } catch (err) {
      console.error(`[compress] record=${r.id} failed:`, err);
    }
  }
  return { compressed };
}
