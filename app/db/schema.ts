import {
  mysqlTable,
  mysqlEnum,
  serial,
  varchar,
  text,
  timestamp,
  bigint,
  int,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: serial("id").primaryKey(),
  unionId: varchar("unionId", { length: 255 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 320 }),
  avatar: text("avatar"),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt")
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
  lastSignInAt: timestamp("lastSignInAt").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ── 原始输入记录 ─────────────────────────────────────────────
export const records = mysqlTable("records", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id),
  title: varchar("title", { length: 500 }).notNull(),
  content: text("content").notNull(),
  // AI 生成的核心内容摘要
  gist: text("gist"),
  gistModel: varchar("gistModel", { length: 100 }),
  // 所属周期总结（窗口关闭时回填）
  summaryId: bigint("summaryId", { mode: "number", unsigned: true }),
  // 超期压缩时间：非空表示 content 已替换为高密度摘要（原文已删）
  compressedAt: timestamp("compressedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Record = typeof records.$inferSelect;
export type InsertRecord = typeof records.$inferInsert;

// ── 周期总结（手动=模式洞察 / 自动=简单总结）─────────────────
export const summaries = mysqlTable("summaries", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id),
  kind: mysqlEnum("kind", ["manual", "auto"]).notNull(),
  status: mysqlEnum("status", ["draft", "kept", "discarded"])
    .default("kept")
    .notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  content: text("content").notNull(),
  model: varchar("model", { length: 100 }).notNull(),
  periodStart: timestamp("periodStart").notNull(),
  periodEnd: timestamp("periodEnd").notNull(),
  recordCount: int("recordCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Summary = typeof summaries.$inferSelect;
export type InsertSummary = typeof summaries.$inferInsert;

// ── 知识库分类（AI 设计，第一版冻结）─────────────────────────
export const kbCategories = mysqlTable("kb_categories", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id),
  name: varchar("name", { length: 200 }).notNull(),
  description: varchar("description", { length: 500 }).default("").notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  locked: mysqlEnum("locked", ["yes", "no"]).default("no").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type KbCategory = typeof kbCategories.$inferSelect;

// ── 知识库条目：核心内容 + 已采纳的总结 ─────────────────────
export const kbItems = mysqlTable("kb_items", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id),
  sourceType: mysqlEnum("sourceType", ["gist", "summary"]).notNull(),
  sourceId: bigint("sourceId", { mode: "number", unsigned: true }).notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  body: text("body").notNull(),
  categoryId: bigint("categoryId", { mode: "number", unsigned: true }),
  classifiedAt: timestamp("classifiedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type KbItem = typeof kbItems.$inferSelect;

// ── 知识库经验条目：活体文档，随新内容不断生长 ──────────────
export const kbPrinciples = mysqlTable("kb_principles", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id),
  categoryId: bigint("categoryId", { mode: "number", unsigned: true }),
  title: varchar("title", { length: 300 }).notNull(),
  content: text("content").notNull(),
  version: int("version").default(1).notNull(),
  // 被新内容验证/修正的次数（可信度指标）
  evidenceCount: int("evidenceCount").default(0).notNull(),
  status: mysqlEnum("status", ["active", "stale", "archived"])
    .default("active")
    .notNull(),
  lastEvidenceAt: timestamp("lastEvidenceAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt")
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export type KbPrinciple = typeof kbPrinciples.$inferSelect;

// ── 经验条目版本历史（每次 AI 更新都留档，可回溯）───────────
export const kbPrincipleVersions = mysqlTable("kb_principle_versions", {
  id: serial("id").primaryKey(),
  principleId: bigint("principleId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => kbPrinciples.id),
  version: int("version").notNull(),
  content: text("content").notNull(),
  changeNote: varchar("changeNote", { length: 500 }).default("").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// ── 经验条目证据：哪些记录/总结验证或修正了这条经验 ─────────
export const kbPrincipleEvidence = mysqlTable("kb_principle_evidence", {
  id: serial("id").primaryKey(),
  principleId: bigint("principleId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => kbPrinciples.id),
  sourceType: mysqlEnum("sourceType", ["record", "summary"]).notNull(),
  sourceId: bigint("sourceId", { mode: "number", unsigned: true }).notNull(),
  relation: mysqlEnum("relation", ["reinforce", "refine", "new"]).notNull(),
  note: varchar("note", { length: 500 }).default("").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// ── 知识库每周归纳报告（周五晚自动生成）─────────────────────
export const kbWeeklyReports = mysqlTable("kb_weekly_reports", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id),
  weekLabel: varchar("weekLabel", { length: 50 }).notNull(),
  content: text("content").notNull(),
  itemCount: int("itemCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type KbWeeklyReport = typeof kbWeeklyReports.$inferSelect;

// ── 用户设置（API 密钥、默认模型、总结周期状态）─────────────
export const userSettings = mysqlTable("user_settings", {
  id: serial("id").primaryKey(),
  userId: bigint("userId", { mode: "number", unsigned: true })
    .notNull()
    .references(() => users.id)
    .unique(),
  moonshotApiKey: text("moonshotApiKey"),
  deepseekApiKey: text("deepseekApiKey"),
  mimoApiKey: text("mimoApiKey"),
  defaultModel: varchar("defaultModel", { length: 100 })
    .default("kimi-k2.6")
    .notNull(),
  lastSummaryAt: timestamp("lastSummaryAt"),
  autoSummaryId: bigint("autoSummaryId", { mode: "number", unsigned: true }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt")
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export type UserSettings = typeof userSettings.$inferSelect;
