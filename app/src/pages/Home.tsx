import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { MODEL_NAME_MAP } from "@contracts/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import RecordDetailDialog from "@/components/RecordDetailDialog";
import { ArrowRight, BookOpen, PenLine, Sparkles, TriangleAlert } from "lucide-react";

function fmt(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export default function Home() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const state = trpc.record.summaryState.useQuery();
  const records = trpc.record.list.useQuery();
  const kb = trpc.kb.overview.useQuery();
  const [detailId, setDetailId] = useState<number | null>(null);

  const s = state.data;

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          你好，{user?.name ?? "朋友"}
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          记录、总结、沉淀——你的经验都在这里流转。
        </p>
      </div>

      {/* API Key 未配置提醒 */}
      {s && !s.hasApiKey && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex items-center gap-3 py-4 text-sm">
            <TriangleAlert className="h-5 w-5 shrink-0 text-amber-500" />
            <span>
              AI 功能需要 Kimi API Key。到<Link to="/settings" className="mx-1 text-primary underline">设置</Link>页配置后，录入摘要、周期总结、知识库整理才会启用。
            </span>
          </CardContent>
        </Card>
      )}

      {/* 自动总结待处理提醒 */}
      {s?.autoDraft && (
        <Card className="border-sky-500/40 bg-sky-500/5">
          <CardContent className="flex items-center gap-3 py-4 text-sm">
            <Sparkles className="h-5 w-5 shrink-0 text-sky-400" />
            <span>
              已为你生成 7 天自动总结「{s.autoDraft.title}」，录入已暂停。
              去<Link to="/summaries" className="mx-1 text-primary underline">总结页</Link>处理后可继续录入。
            </span>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="cursor-pointer transition-all hover:border-primary/40 hover:bg-accent/30" onClick={() => navigate("/input")}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">当前窗口</CardTitle>
            <PenLine className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tabular-nums">
              {s ? s.windowCount : <Skeleton className="h-9 w-12" />}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              条记录等待总结{s?.windowSince ? ` · 始于 ${fmt(s.windowSince)}` : ""}
            </p>
          </CardContent>
        </Card>

        <Card className="cursor-pointer transition-all hover:border-primary/40 hover:bg-accent/30" onClick={() => navigate("/summaries")}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">上次总结</CardTitle>
            <Sparkles className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tabular-nums">
              {s ? fmt(s.lastSummaryAt) : <Skeleton className="h-9 w-16" />}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">超过 7 天未总结将自动生成</p>
          </CardContent>
        </Card>

        <Card className="cursor-pointer transition-all hover:border-primary/40 hover:bg-accent/30" onClick={() => navigate("/kb")}>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">知识库</CardTitle>
            <BookOpen className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold tabular-nums">
              {kb.data ? kb.data.items.length : <Skeleton className="h-9 w-12" />}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {kb.data?.initialized
                ? `${kb.data.categories.length} 个分类 · ${kb.data.unclassifiedCount} 条待整理`
                : "分类体系尚未初始化"}
            </p>
          </CardContent>
        </Card>
      </div>

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">最近记录</h2>
          <Button variant="outline" size="sm" onClick={() => navigate("/input")}>
            录入新内容
          </Button>
        </div>
        {records.isLoading && (
          <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
        )}
        {records.data?.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
              <PenLine className="h-8 w-8 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">
                还没有记录。从「录入」页写下第一条吧。
              </p>
              <Button variant="outline" size="sm" onClick={() => navigate("/input")}>
                去录入
              </Button>
            </CardContent>
          </Card>
        )}
        <div className="space-y-2">
          {records.data?.slice(0, 5).map((r) => (
            <Card
              key={r.id}
              className="cursor-pointer transition-all hover:border-primary/40 hover:bg-accent/30"
              onClick={() => setDetailId(r.id)}
            >
              <CardContent className="flex items-center gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{r.title}</div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{fmt(r.createdAt)}</span>
                    {r.gist ? (
                      <Badge variant="secondary" className="font-normal">
                        已提炼 · {MODEL_NAME_MAP[r.gistModel ?? ""] ?? r.gistModel}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="font-normal">未提炼</Badge>
                    )}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      <RecordDetailDialog recordId={detailId} onClose={() => setDetailId(null)} />
    </div>
  );
}
