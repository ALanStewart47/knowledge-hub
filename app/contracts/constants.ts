export const Session = {
  cookieName: "kimi_sid",
  maxAgeMs: 365 * 24 * 60 * 60 * 1000,
} as const;

export const Paths = {
  login: "/login",
  oauthCallback: "/api/oauth/callback",
} as const;

export const ErrorMessages = {
  unauthenticated: "请先登录",
  insufficientRole: "权限不足",
} as const;

// ── 可选 AI 模型（Kimi 开放平台 + DeepSeek + 小米 MiMo）──────
// 注：kimi-k2.5 已停止向新用户开放（2026-08-31 全线下线），故不在列表中
export const AI_MODELS = [
  {
    id: "kimi-k2.6",
    name: "Kimi K2.6",
    desc: "通用旗舰，分析与写作最均衡，推荐",
    provider: "moonshot",
  },
  {
    id: "kimi-k3",
    name: "Kimi K3",
    desc: "最强旗舰，1M 上下文，洞察最深但价格较高",
    provider: "moonshot",
  },
  {
    id: "kimi-k2.7-code",
    name: "Kimi K2.7 Code",
    desc: "代码专项模型，适合技术内容较多的记录",
    provider: "moonshot",
  },
  {
    id: "deepseek-v4-flash",
    name: "DeepSeek V4 Flash",
    desc: "轻量主力，1M 上下文，便宜快速，性价比高",
    provider: "deepseek",
  },
  {
    id: "deepseek-v4-pro",
    name: "DeepSeek V4 Pro",
    desc: "旗舰推理，1.6T MoE，复杂分析与代码任务最强",
    provider: "deepseek",
  },
  {
    id: "mimo-v2.5-pro",
    name: "MiMo V2.5 Pro",
    desc: "小米旗舰，1M 上下文，长程推理与智能体任务最强",
    provider: "mimo",
  },
  {
    id: "mimo-v2.5",
    name: "MiMo V2.5",
    desc: "小米全模态主力，1M 上下文，效果好且价格便宜",
    provider: "mimo",
  },
] as const;

export type AiModelId = (typeof AI_MODELS)[number]["id"];
export type AiProvider = (typeof AI_MODELS)[number]["provider"];

export const MODEL_PROVIDER: Record<string, AiProvider> = Object.fromEntries(
  AI_MODELS.map((m) => [m.id, m.provider]),
);

// 自动总结固定使用的模型（简单总结，成本与质量平衡）
export const AUTO_SUMMARY_MODEL: AiModelId = "kimi-k2.7-code";

// 自动总结触发周期（天）
export const AUTO_SUMMARY_DAYS = 7;

// 已被经验条目吸收且超过该天数的记录，原文自动压缩为高密度摘要
export const COMPRESS_AFTER_DAYS = 90;

export const MODEL_NAME_MAP: Record<string, string> = Object.fromEntries(
  AI_MODELS.map((m) => [m.id, m.name]),
);
