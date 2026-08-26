import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useDefaultModel } from "@/hooks/use-default-model";
import { AI_MODELS } from "@contracts/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FileText, GitBranch, Lightbulb, Lock, Paperclip, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import RecordDetailDialog from "@/components/RecordDetailDialog";
import type { AiModelId } from "@contracts/constants";

type Relation = {
  type: "reinforce" | "refine" | "create";
  principleId: number;
  principleTitle: string;
  note: string;
  version?: number;
};

const RELATION_STYLE: Record<Relation["type"], { icon: string; label: string; className: string }> = {
  reinforce: { icon: "✓", label: "验证经验", className: "text-emerald-400" },
  refine: { icon: "✎", label: "修正经验", className: "text-sky-400" },
  create: { icon: "✦", label: "沉淀新经验", className: "text-amber-400" },
};

function fmt(d: Date | string) {
  const date = typeof d === "string" ? new Date(d) : d;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getMonth() + 1}/${date.getDate()} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

// ── 文件上传 ─────────────────────────────────────────────
// 单文件上限（字符数），超出部分截断并在内容里注明
const FILE_CHAR_LIMIT = 50_000;
const FILE_ACCEPT =
  ".md,.txt,.c,.h,.hpp,.cc,.cpp,.cxx,.v,.sv,.vh,.py,.js,.ts,.jsx,.tsx,.json,.yaml,.yml,.toml,.ini,.cfg,.conf,.log,.sh,.bash,.zsh,.sql,.go,.rs,.java,.kt,.swift,.rb,.pl,.lua,.cs,.css,.scss,.less,.html,.xml,.vue,.svelte,.dart,.r,.m,.mm,.scala,.hs,.erl,.ex,.exs,.clj,.vim,.el,.org,.rst,.tex,.diff,.patch,.env,.dockerfile,.makefile,.cmake,.gradle";

type AttachedFile = { name: string; size: number; truncated: boolean };

async function readFileContent(file: File): Promise<{ text: string; truncated: boolean }> {
  const buf = await file.arrayBuffer();
  // 先按 UTF-8 解码，失败再退回 GBK（常见于国内编辑器存的 .c/.h/.txt）
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("gbk").decode(buf);
  }
  if (text.length > FILE_CHAR_LIMIT) {
    return {
      text: text.slice(0, FILE_CHAR_LIMIT) + `\n\n……（文件过大，已截断，仅保留前 ${FILE_CHAR_LIMIT} 字符）`,
      truncated: true,
    };
  }
  return { text, truncated: false };
}

export default function InputPage() {
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const state = trpc.record.summaryState.useQuery();
  const list = trpc.record.list.useQuery();

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [model, setModel] = useDefaultModel();
  const [autoGist, setAutoGist] = useState(true);
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [reading, setReading] = useState(false);
  const [lastRelations, setLastRelations] = useState<Relation[]>([]);
  const [detailId, setDetailId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setReading(true);
    try {
      const parts: string[] = [];
      const attached: AttachedFile[] = [...files];
      for (const file of Array.from(fileList)) {
        const { text, truncated } = await readFileContent(file);
        parts.push(`===== 文件：${file.name} =====\n${text}`);
        attached.push({ name: file.name, size: file.size, truncated });
        // 单文件时自动补标题（去掉扩展名）
        if (!title.trim()) {
          setTitle(file.name.replace(/\.[^.]+$/, ""));
        }
      }
      setContent((prev) => (prev.trim() ? prev + "\n\n" + parts.join("\n\n") : parts.join("\n\n")));
      setFiles(attached);
    } catch {
      toast.error("文件读取失败，请确认是文本类文件");
    } finally {
      setReading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const create = trpc.record.create.useMutation({
    onSuccess: async (r) => {
      if (r.gistError) {
        toast.warning(r.gistError, { duration: 6000 });
      } else {
        toast.success("已录入" + (autoGist ? "，核心内容已生成" : ""));
      }
      setLastRelations(r.relations ?? []);
      setTitle("");
      setContent("");
      setFiles([]);
      await utils.record.invalidate();
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const del = trpc.record.delete.useMutation({
    onSuccess: async () => {
      toast.success("已删除");
      await utils.record.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const regen = trpc.record.regenGist.useMutation({
    onSuccess: async (relations) => {
      toast.success("提炼完成");
      if (relations && relations.length > 0) setLastRelations(relations);
      await utils.record.invalidate();
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const locked = !!state.data?.autoDraft;
  const noKey = state.data && !state.data.hasApiKey;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">录入</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          调试过程、开发心得、值得收藏的 AI 对话——先记下来，AI 帮你提炼核心。
        </p>
      </div>

      {locked && (
        <Card className="border-sky-500/40 bg-sky-500/5">
          <CardContent className="flex items-center gap-3 py-4 text-sm">
            <Lock className="h-5 w-5 shrink-0 text-sky-400" />
            <span>
              7 天自动总结已生成，录入暂时锁定。到
              <button className="mx-1 text-primary underline" onClick={() => navigate("/summaries")}>
                总结页
              </button>
              处理（采纳 / 放弃 / 与手动总结保留）后解锁。
            </span>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-4 py-5">
          <div className="space-y-2">
            <Label>标题</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="一句话概括这条记录"
              disabled={locked}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>内容</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={locked || reading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Paperclip className="h-3.5 w-3.5" />
                {reading ? "读取中……" : "上传文件"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={FILE_ACCEPT}
                className="hidden"
                onChange={(e) => handleFiles(e.target.files)}
              />
            </div>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={10}
              className="font-mono text-sm leading-relaxed"
              placeholder={"随便写，不用管格式，或点右上角「上传文件」：\n\n· 报错信息和堆栈\n· 排查时试过的方法\n· 最后怎么解决的\n· 和 AI 的某段好对话\n· 灵光一现的想法\n\n支持 .md .txt .c .h .v .py .js .ts 等文本/代码文件，可多选"}
              disabled={locked}
            />
            {files.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {files.map((f, i) => (
                  <span
                    key={`${f.name}-${i}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs"
                  >
                    <FileText className="h-3 w-3 text-muted-foreground" />
                    {f.name}
                    <span className="text-muted-foreground">
                      {(f.size / 1024).toFixed(1)}KB{f.truncated ? " · 已截断" : ""}
                    </span>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => setFiles(files.filter((_, j) => j !== i))}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch checked={autoGist} onCheckedChange={setAutoGist} disabled={locked} />
              <Label className="text-sm font-normal">AI 提炼核心内容</Label>
            </div>
            {autoGist && (
              <Select value={model} onValueChange={(v) => setModel(v as AiModelId)} disabled={locked}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <div className="px-2 py-1 text-xs text-muted-foreground">Kimi</div>
                  {AI_MODELS.filter((m) => m.provider === "moonshot").map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                  <div className="px-2 py-1 text-xs text-muted-foreground">DeepSeek</div>
                  {AI_MODELS.filter((m) => m.provider === "deepseek").map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                  <div className="px-2 py-1 text-xs text-muted-foreground">小米 MiMo</div>
                  {AI_MODELS.filter((m) => m.provider === "mimo").map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              className="ml-auto"
              disabled={locked || create.isPending || !title.trim() || !content.trim()}
              onClick={() => create.mutate({ title: title.trim(), content: content.trim(), model, autoGist })}
            >
              {create.isPending ? "AI 提炼中……" : "录入"}
            </Button>
          </div>
          {noKey && autoGist && (
            <p className="text-xs text-amber-500">
              未配置 API Key，AI 提炼会失败。到「设置」页配置，或关闭上方开关仅保存原文。
            </p>
          )}
        </CardContent>
      </Card>

      {/* 经验库联动反馈：这条内容与已有经验的关系 */}
      {lastRelations.length > 0 && (
        <Card className="border-primary/30 bg-primary/5">
          <CardContent className="space-y-2 py-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <GitBranch className="h-4 w-4 text-primary" />
              经验库联动
              <button
                className="ml-auto text-muted-foreground hover:text-foreground"
                onClick={() => setLastRelations([])}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {lastRelations.map((rel, i) => {
              const s = RELATION_STYLE[rel.type];
              return (
                <div key={i} className="flex items-start gap-2 text-sm">
                  <span className={`shrink-0 font-medium ${s.className}`}>
                    {s.icon} {s.label}
                  </span>
                  <span className="min-w-0">
                    <span className="font-medium">「{rel.principleTitle}」</span>
                    {rel.version && rel.type !== "reinforce" && (
                      <span className="ml-1 text-xs text-muted-foreground">→ v{rel.version}</span>
                    )}
                    {rel.note && (
                      <span className="ml-2 text-xs text-muted-foreground">{rel.note}</span>
                    )}
                  </span>
                </div>
              );
            })}
            <p className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
              <Lightbulb className="h-3 w-3" />
              可在「知识库」页查看经验条目的完整内容和版本历史
            </p>
          </CardContent>
        </Card>
      )}

      <div>
        <h2 className="mb-3 text-base font-semibold">全部记录（{list.data?.length ?? 0}）</h2>
        <div className="space-y-2">
          {list.data?.map((r) => (
            <Card
              key={r.id}
              className="cursor-pointer transition-colors hover:border-primary/30"
              onClick={() => setDetailId(r.id)}
            >
              <CardContent className="py-4">
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{fmt(r.createdAt)}</span>
                  {r.summaryId ? (
                    <Badge variant="outline" className="shrink-0 font-normal">已归档</Badge>
                  ) : (
                    <Badge variant="secondary" className="shrink-0 font-normal">窗口中</Badge>
                  )}
                  {!r.gist && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 px-2 text-xs"
                      disabled={regen.isPending}
                      onClick={(e) => {
                        e.stopPropagation();
                        regen.mutate({ id: r.id, model });
                      }}
                    >
                      {regen.isPending ? "提炼中……" : "重新提炼"}
                    </Button>
                  )}
                  <button
                    className="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
                    onClick={(e) => {
                      e.stopPropagation();
                      del.mutate({ id: r.id });
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {r.gist && (
                  <pre className="mt-2 line-clamp-4 whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-[13px] leading-[1.7] text-muted-foreground">
                    {r.gist}
                  </pre>
                )}
                <p className="mt-2 text-xs text-muted-foreground/60">
                  点击查看提炼 + 原文对照，可反馈让 AI 修正提炼
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* 记录详情：提炼 + 原文对照 + 反馈修正 */}
      <RecordDetailDialog recordId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
