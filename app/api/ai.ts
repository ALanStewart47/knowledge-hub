import { TRPCError } from "@trpc/server";
import { MODEL_PROVIDER } from "@contracts/constants";

const PROVIDER_BASE: Record<string, string> = {
  moonshot: "https://api.moonshot.cn/v1",
  deepseek: "https://api.deepseek.com/v1",
  mimo: "https://api.xiaomimimo.com/v1",
};

const PROVIDER_LABEL: Record<string, string> = {
  moonshot: "Kimi",
  deepseek: "DeepSeek",
  mimo: "小米 MiMo",
};

export function providerLabel(provider: string): string {
  return PROVIDER_LABEL[provider] ?? "AI";
}

export function providerOf(model: string): string {
  return (
    MODEL_PROVIDER[model] ??
    (model.startsWith("deepseek") ? "deepseek" : model.startsWith("mimo") ? "mimo" : "moonshot")
  );
}

export class MissingApiKeyError extends Error {
  constructor() {
    super("NO_API_KEY");
  }
}

/**
 * 调用 AI 开放平台 chat completions（OpenAI 兼容协议）。
 * 按模型自动路由到对应服务商：Kimi（Moonshot）/ DeepSeek / 小米 MiMo。
 * 需要用户在设置页配置对应平台的 API Key。
 */
export async function callKimi(opts: {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
}): Promise<string> {
  if (!opts.apiKey) throw new MissingApiKeyError();

  // 采样参数各平台/型号限制不同，传错会 400（实测 2026-08）：
  //  - kimi-k2.6 / kimi-k3：仅允许 temperature=1（思考型模型的默认值）
  //  - kimi-k2.7-code：服务端固定（temp=1.0、top_p=0.95），完全不传
  //  - deepseek-chat / deepseek-reasoner：接受正常 temperature（0~2）
  //  - MiMo 系列：官方推荐 temperature=1.0、top_p=0.95，token 上限字段为 max_completion_tokens
  const provider = providerOf(opts.model);
  const base = PROVIDER_BASE[provider] ?? PROVIDER_BASE.moonshot;

  const body: Record<string, unknown> = {
    model: opts.model,
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: opts.user },
    ],
  };
  if (provider === "mimo") {
    body.max_completion_tokens = opts.maxTokens ?? 4000;
    body.temperature = 1.0;
    body.top_p = 0.95;
  } else {
    body.max_tokens = opts.maxTokens ?? 4000;
    if (opts.model.startsWith("kimi-k2.7-code")) {
      // 不传 temperature
    } else if (opts.model === "kimi-k2.6" || opts.model === "kimi-k3") {
      body.temperature = 1;
    } else {
      body.temperature = opts.temperature ?? 0.6;
    }
  }

  // MiMo 官方使用 api-key 头认证（亦兼容 Bearer），其余平台用 Bearer
  const headers: Record<string, string> =
    provider === "mimo"
      ? { "api-key": opts.apiKey, "Content-Type": "application/json" }
      : {
          Authorization: `Bearer ${opts.apiKey}`,
          "Content-Type": "application/json",
        };

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const label = PROVIDER_LABEL[provider] ?? "AI";
    if (res.status === 401) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `API Key 无效，请到「设置」页检查你的 ${label} API Key`,
      });
    }
    if (res.status === 429) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "模型调用频率超限，请稍后再试",
      });
    }
    throw new Error(`模型调用失败（HTTP ${res.status}）：${text.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("模型返回为空");
  return content;
}

/** 从模型输出中提取 JSON（容忍 ```json 包裹和前后杂文本） */
export function extractJson<T>(raw: string): T {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const start = cleaned.search(/[[{]/);
  const endObj = cleaned.lastIndexOf("}");
  const endArr = cleaned.lastIndexOf("]");
  const end = Math.max(endObj, endArr);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("模型未返回有效 JSON");
  }
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}
