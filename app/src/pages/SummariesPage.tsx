import { useState } from "react";
import Markdown from "react-markdown";
import { trpc } from "@/providers/trpc";
import { useDefaultModel } from "@/hooks/use-default-model";
import { AI_MODELS, MODEL_NAME_MAP, type AiModelId } from "@contracts/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronDown, ChevronUp, Sparkles, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

function fmt(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

type Resolution = "adopt" | "keep" | "discard";

export default function SummariesPage() {
  const utils = trpc.useUtils();
  const state = trpc.record.summaryState.useQuery();
  const list = trpc.summary.list.useQuery();

  const [model, setModel] = useDefaultModel();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  const runManual = trpc.summary.runManual.useMutation({
    onSuccess: async (r) => {
      toast.success(r.mode === "adopted" ? "已采纳自动总结" : "模式洞察已生成");
      setDialogOpen(false);
      await utils.summary.invalidate();
      await utils.record.invalidate();
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const resolveAuto = trpc.summary.resolveAuto.useMutation({
    onSuccess: async () => {
      toast.success("已处理，录入已解锁");
      await utils.summary.invalidate();
      await utils.record.invalidate();
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const s = state.data;
  const auto = s?.autoDraft;
  const busy = runManual.isPending || resolveAuto.isPending;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">总结</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            当前窗口 {s?.windowCount ?? "…"} 条记录
            {s?.windowSince ? `（${fmt(s.windowSince)} 至今）` : ""}
            · 上次总结 {fmt(s?.lastSummaryAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={model} onValueChange={(v) => setModel(v as AiModelId)}>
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
          <Button
            className="gap-2"
            disabled={busy || !s || s.windowCount === 0}
            onClick={() => (auto ? setDialogOpen(true) : runManual.mutate({ model }))}
          >
            <Sparkles className="h-4 w-4" />
            {busy ? "AI 分析中……" : "生成模式洞察"}
          </Button>
        </div>
      </div>

      {s && !s.hasApiKey && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex items-center gap-3 py-4 text-sm">
            <TriangleAlert className="h-5 w-5 shrink-0 text-amber-500" />
            未配置 API Key，无法生成总结。请先到「设置」页配置。
          </CardContent>
        </Card>
      )}

      {/* 自动总结草稿 */}
      {auto && (
        <Card className="border-sky-500/40">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">{auto.title}</CardTitle>
              <Badge className="bg-sky-500/15 text-sky-400 hover:bg-sky-500/15">待处理 · 自动</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              由 {MODEL_NAME_MAP[auto.model] ?? auto.model} 生成 · 覆盖 {auto.recordCount} 条记录 ·
              处理前新录入已锁定
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="prose prose-invert prose-reading max-w-none rounded-lg border border-border bg-muted/30 px-6 py-5">
              <Markdown>{auto.content}</Markdown>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => resolveAuto.mutate({ resolution: "adopt" })}
              >
                采纳自动总结
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => resolveAuto.mutate({ resolution: "discard" })}
              >
                放弃自动总结
              </Button>
              <Button disabled={busy} onClick={() => setDialogOpen(true)}>
                仍要手动总结…
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 手动总结时的三选一对话框 */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>如何处理已有的自动总结？</DialogTitle>
            <DialogDescription>
              生成手动模式洞察前，请选择自动总结的去向。手动总结将使用 {MODEL_NAME_MAP[model]}。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            {([
              ["adopt", "采纳自动总结", "内容够用，不再生成手动总结"],
              ["keep", "两者都保留", "自动总结入知识库，同时生成新的模式洞察"],
              ["discard", "放弃自动总结", "丢弃自动总结，以手动总结为准"],
            ] as [Resolution, string, string][]).map(([val, label, desc]) => (
              <button
                key={val}
                disabled={busy}
                className="w-full rounded-lg border border-border p-3 text-left transition-colors hover:border-primary/50 hover:bg-accent/50 disabled:opacity-50"
                onClick={() => runManual.mutate({ model, resolution: val })}
              >
                <div className="text-sm font-medium">{label}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">{desc}</div>
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogOpen(false)} disabled={busy}>
              取消
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 历史总结列表 */}
      <div>
        <h2 className="mb-3 text-base font-semibold">历史总结</h2>
        {list.isLoading && (
          <div className="space-y-2">{[1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
        )}
        {list.data?.length === 0 && (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              还没有总结。录入几条内容后，点右上角「生成模式洞察」。
            </CardContent>
          </Card>
        )}
        <div className="space-y-2">
          {list.data
            ?.filter((x) => x.id !== auto?.id)
            .map((x) => (
              <Card key={x.id} className={x.status === "discarded" ? "opacity-50" : ""}>
                <CardContent className="py-5">
                  <button
                    className="flex w-full items-center gap-3 text-left"
                    onClick={() => setExpanded(expanded === x.id ? null : x.id)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-medium leading-snug">{x.title}</div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant={x.kind === "manual" ? "default" : "secondary"} className="font-normal">
                          {x.kind === "manual" ? "模式洞察" : "自动"}
                        </Badge>
                        {x.status === "discarded" && (
                          <Badge variant="outline" className="font-normal">已放弃</Badge>
                        )}
                        <span>{MODEL_NAME_MAP[x.model] ?? x.model}</span>
                        <span>{x.recordCount} 条记录</span>
                        <span>{fmt(x.createdAt)}</span>
                      </div>
                    </div>
                    {expanded === x.id ? (
                      <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                  {expanded === x.id && (
                    <div className="prose prose-invert prose-reading mt-4 max-w-none rounded-lg border border-border bg-muted/30 px-6 py-5">
                      <Markdown>{x.content}</Markdown>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
        </div>
      </div>
    </div>
  );
}
