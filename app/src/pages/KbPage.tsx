import { useState } from "react";
import Markdown from "react-markdown";
import { trpc } from "@/providers/trpc";
import { useDefaultModel } from "@/hooks/use-default-model";
import { AI_MODELS, type AiModelId } from "@contracts/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Archive,
  BookOpen,
  FolderOpen,
  History,
  Lightbulb,
  Link2,
  RefreshCcw,
  Shrink,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";

const RELATION_LABEL: Record<string, string> = {
  reinforce: "验证",
  refine: "修正",
  new: "创立",
};

type KbItem = {
  id: number;
  sourceType: "gist" | "summary";
  title: string;
  body: string;
  createdAt: Date | string;
};

/** 知识库条目卡片：默认折叠成两行，点击展开全文（阅读友好排版） */
function KbItemCard({ item: it }: { item: KbItem }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardContent className="py-4">
        <button className="w-full text-left" onClick={() => setOpen(!open)}>
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{it.title}</span>
            <Badge
              variant={it.sourceType === "summary" ? "default" : "secondary"}
              className="shrink-0 font-normal"
            >
              {it.sourceType === "summary" ? "总结" : "核心内容"}
            </Badge>
            <span className="shrink-0 text-xs text-muted-foreground">
              {open ? "收起" : "展开"}
            </span>
          </div>
          {open ? (
            <div className="prose prose-sm prose-invert prose-reading mt-3 max-w-none border-t pt-4">
              <Markdown>{it.body}</Markdown>
            </div>
          ) : (
            <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
              {it.body.replace(/^[-*#>\s]+/gm, "").slice(0, 200)}
            </p>
          )}
        </button>
      </CardContent>
    </Card>
  );
}

export default function KbPage() {
  const utils = trpc.useUtils();
  const overview = trpc.kb.overview.useQuery();
  const reports = trpc.kb.weeklyReports.useQuery();
  const principles = trpc.kb.principles.useQuery();
  const [model, setModel] = useDefaultModel();
  const [activeCat, setActiveCat] = useState<number | null>(null);
  const [showUnclassified, setShowUnclassified] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);

  const detail = trpc.kb.principleDetail.useQuery(
    { id: detailId! },
    { enabled: detailId !== null },
  );

  const init = trpc.kb.initCategories.useMutation({
    onSuccess: async () => {
      toast.success("AI 分类体系已生成（第一版已冻结）");
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const organize = trpc.kb.organize.useMutation({
    onSuccess: async (r) => {
      toast.success(`已整理 ${r.classified} 条`);
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const weekly = trpc.kb.runWeekly.useMutation({
    onSuccess: async (r) => {
      toast.success(r.reportId ? "本周归纳已生成" : "本周没有新条目，无需归纳");
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const seed = trpc.kb.seedPrinciples.useMutation({
    onSuccess: async (r) => {
      toast.success(
        r.processed === 0
          ? "没有可沉淀的新内容（都已对账过）"
          : `已对账 ${r.processed} 条存量内容，产生 ${r.relations} 条经验关联`,
      );
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const compress = trpc.kb.runCompression.useMutation({
    onSuccess: async (r) => {
      toast.success(
        r.compressed === 0
          ? "没有符合压缩条件的旧记录（需超90天且已被经验吸收）"
          : `已压缩 ${r.compressed} 条旧记录`,
      );
      await utils.record.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const archive = trpc.kb.archivePrinciple.useMutation({
    onSuccess: async () => {
      toast.success("已归档");
      setDetailId(null);
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const revive = trpc.kb.revivePrinciple.useMutation({
    onSuccess: async () => {
      toast.success("已恢复正常");
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const data = overview.data;
  const busy =
    init.isPending || organize.isPending || weekly.isPending || seed.isPending || compress.isPending;

  const visibleItems = (data?.items ?? []).filter((it) =>
    showUnclassified ? !it.categoryId : activeCat === null ? true : it.categoryId === activeCat,
  );

  const principleList = principles.data ?? [];
  const activePrinciples = principleList.filter((p) => p.status === "active");
  const stalePrinciples = principleList.filter((p) => p.status === "stale");

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">知识库</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            经验条目随录入持续生长；原始记录超期后自动压缩，知识不流失。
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
          {data?.initialized && (
            <>
              <Button
                variant="outline"
                disabled={busy || data.unclassifiedCount === 0}
                onClick={() => organize.mutate({ model })}
              >
                {organize.isPending ? "整理中……" : `整理（${data.unclassifiedCount} 条待分类）`}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                className="gap-2"
                onClick={() => weekly.mutate({ model })}
              >
                <Sparkles className="h-4 w-4" />
                {weekly.isPending ? "归纳中……" : "立即归纳本周"}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ═══ 经验条目：活体知识层 ═══ */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Lightbulb className="h-4 w-4 text-amber-400" />
              经验条目
              <span className="text-sm font-normal text-muted-foreground">
                {principleList.length} 条
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              跨记录沉淀的方法论，新内容会不断验证和修正它们（保留全部版本历史）。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={busy}
              onClick={() => seed.mutate({ model })}
            >
              <RefreshCcw className="h-3.5 w-3.5" />
              {seed.isPending ? "对账中……" : "从存量内容沉淀"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={busy}
              onClick={() => compress.mutate({ model })}
            >
              <Shrink className="h-3.5 w-3.5" />
              {compress.isPending ? "压缩中……" : "压缩旧记录"}
            </Button>
          </div>
        </div>

        {principles.isLoading && (
          <div className="grid gap-3 sm:grid-cols-2">{[1, 2].map((i) => <Skeleton key={i} className="h-28 w-full" />)}</div>
        )}

        {!principles.isLoading && principleList.length === 0 && (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              还没有经验条目。录入内容后 AI 会自动比对沉淀；也可以点「从存量内容沉淀」把已有记录对账一遍。
            </CardContent>
          </Card>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {activePrinciples.map((p) => (
            <Card
              key={p.id}
              className="cursor-pointer transition-colors hover:border-primary/30"
              onClick={() => setDetailId(p.id)}
            >
              <CardContent className="py-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{p.title}</div>
                    <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {p.content.replace(/^#+\s*/gm, "").slice(0, 120)}
                    </div>
                  </div>
                  <Badge variant="secondary" className="shrink-0 font-normal">v{p.version}</Badge>
                </div>
                <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <TrendingUp className="h-3 w-3" />
                    证据 {p.evidenceCount}
                  </span>
                  {p.categoryName && <span>· {p.categoryName}</span>}
                  <span className="ml-auto">
                    更新于 {new Date(p.updatedAt).toLocaleDateString("zh-CN")}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {stalePrinciples.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs text-amber-500/80">
              以下 {stalePrinciples.length} 条经验超过 45 天未被新内容验证，可能已过时：
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {stalePrinciples.map((p) => (
                <Card
                  key={p.id}
                  className="cursor-pointer border-amber-500/20 opacity-75 transition-colors hover:border-amber-500/40"
                  onClick={() => setDetailId(p.id)}
                >
                  <CardContent className="py-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{p.title}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          最后验证：{new Date(p.lastEvidenceAt).toLocaleDateString("zh-CN")}
                        </div>
                      </div>
                      <Badge variant="outline" className="shrink-0 border-amber-500/40 font-normal text-amber-500">
                        陈旧
                      </Badge>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ═══ 经验详情对话框 ═══ */}
      <Dialog open={detailId !== null} onOpenChange={(o) => !o && setDetailId(null)}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          {detail.data && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 pr-8">
                  <span className="min-w-0 flex-1 truncate">{detail.data.principle.title}</span>
                  <Badge variant="secondary" className="shrink-0 font-normal">
                    v{detail.data.principle.version}
                  </Badge>
                  {detail.data.principle.status === "stale" && (
                    <Badge variant="outline" className="shrink-0 border-amber-500/40 font-normal text-amber-500">
                      陈旧
                    </Badge>
                  )}
                </DialogTitle>
              </DialogHeader>
              <Tabs defaultValue="current">
                <TabsList>
                  <TabsTrigger value="current">当前版本</TabsTrigger>
                  <TabsTrigger value="history">
                    <History className="mr-1 h-3.5 w-3.5" />
                    版本历史（{detail.data.versions.length}）
                  </TabsTrigger>
                  <TabsTrigger value="evidence">
                    <Link2 className="mr-1 h-3.5 w-3.5" />
                    证据（{detail.data.evidence.length}）
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="current" className="mt-4">
                  <div className="prose prose-sm prose-invert prose-reading max-w-none">
                    <Markdown>{detail.data.principle.content}</Markdown>
                  </div>
                  <div className="mt-6 flex items-center justify-between border-t pt-4">
                    <span className="text-xs text-muted-foreground">
                      创建于 {new Date(detail.data.principle.createdAt).toLocaleDateString("zh-CN")}
                      · 被验证/修正 {detail.data.principle.evidenceCount} 次
                    </span>
                    <div className="flex gap-2">
                      {detail.data.principle.status === "stale" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={revive.isPending}
                          onClick={() => revive.mutate({ id: detail.data!.principle.id })}
                        >
                          恢复正常
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1.5 text-destructive hover:text-destructive"
                        disabled={archive.isPending}
                        onClick={() => archive.mutate({ id: detail.data!.principle.id })}
                      >
                        <Archive className="h-3.5 w-3.5" />
                        归档
                      </Button>
                    </div>
                  </div>
                </TabsContent>
                <TabsContent value="history" className="mt-4 space-y-3">
                  {[...detail.data.versions].reverse().map((v) => (
                    <Card key={v.id} className={v.version === detail.data!.principle.version ? "border-primary/40" : ""}>
                      <CardHeader className="pb-2">
                        <CardTitle className="flex items-center justify-between text-sm">
                          <span>v{v.version}{v.version === detail.data!.principle.version && "（当前）"}</span>
                          <span className="text-xs font-normal text-muted-foreground">
                            {new Date(v.createdAt).toLocaleString("zh-CN")}
                          </span>
                        </CardTitle>
                        {v.changeNote && (
                          <p className="text-xs font-normal text-muted-foreground">{v.changeNote}</p>
                        )}
                      </CardHeader>
                      <CardContent>
                        <details>
                          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                            查看该版本全文
                          </summary>
                          <div className="prose prose-sm prose-invert prose-reading mt-3 max-w-none">
                            <Markdown>{v.content}</Markdown>
                          </div>
                        </details>
                      </CardContent>
                    </Card>
                  ))}
                </TabsContent>
                <TabsContent value="evidence" className="mt-4 space-y-2">
                  {detail.data.evidence.length === 0 && (
                    <p className="py-6 text-center text-sm text-muted-foreground">暂无证据记录</p>
                  )}
                  {detail.data.evidence.map((ev) => (
                    <Card key={ev.id}>
                      <CardContent className="flex items-center gap-3 py-3">
                        <Badge variant="secondary" className="shrink-0 font-normal">
                          {RELATION_LABEL[ev.relation] ?? ev.relation}
                        </Badge>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm">{ev.sourceTitle}</div>
                          {ev.note && <div className="mt-0.5 text-xs text-muted-foreground">{ev.note}</div>}
                        </div>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {new Date(ev.createdAt).toLocaleDateString("zh-CN")}
                        </span>
                      </CardContent>
                    </Card>
                  ))}
                </TabsContent>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ═══ 分类与条目 ═══ */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold">条目存档</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            每条录入的核心内容与已采纳的总结，每周五晚自动归纳整理。
          </p>
        </div>

        {overview.isLoading && (
          <div className="grid gap-4 sm:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full" />)}</div>
        )}

        {/* 未初始化 */}
        {data && !data.initialized && (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
              <BookOpen className="h-8 w-8 text-muted-foreground" />
              <p className="max-w-md text-sm text-muted-foreground">
                知识库还没有分类体系。点击右上角「让 AI 设计分类体系」，AI 会基于知识管理方法论
                （结合调试经验、开发笔记、AI 对话的内容特点）生成一套科学分类，第一版生成后冻结。
              </p>
              <Button disabled={busy} className="gap-2" onClick={() => init.mutate({ model })}>
                <Sparkles className="h-4 w-4" />
                {init.isPending ? "AI 设计中……" : "让 AI 设计分类体系"}
              </Button>
            </CardContent>
          </Card>
        )}

        {/* 分类卡片 */}
        {data?.initialized && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Card
              className={`cursor-pointer transition-colors ${activeCat === null && !showUnclassified ? "border-primary/50" : "hover:border-primary/30"}`}
              onClick={() => { setActiveCat(null); setShowUnclassified(false); }}
            >
              <CardContent className="flex items-center gap-3 py-4">
                <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">全部</div>
                </div>
                <span className="text-lg font-semibold tabular-nums">{data.items.length}</span>
              </CardContent>
            </Card>
            {data.categories.map((c) => (
              <Card
                key={c.id}
                className={`cursor-pointer transition-colors ${activeCat === c.id ? "border-primary/50" : "hover:border-primary/30"}`}
                onClick={() => { setActiveCat(c.id); setShowUnclassified(false); }}
              >
                <CardContent className="flex items-center gap-3 py-4">
                  <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{c.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{c.description}</div>
                  </div>
                  <span className="text-lg font-semibold tabular-nums">{c.count}</span>
                </CardContent>
              </Card>
            ))}
            {data.unclassifiedCount > 0 && (
              <Card
                className={`cursor-pointer border-amber-500/30 transition-colors ${showUnclassified ? "border-amber-500/60" : ""}`}
                onClick={() => setShowUnclassified(true)}
              >
                <CardContent className="flex items-center gap-3 py-4">
                  <FolderOpen className="h-4 w-4 shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-amber-500">待分类</div>
                    <div className="text-xs text-muted-foreground">点「整理」交给 AI 归类</div>
                  </div>
                  <span className="text-lg font-semibold tabular-nums">{data.unclassifiedCount}</span>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* 条目列表 */}
        {data?.initialized && (
          <div className="space-y-2">
            {visibleItems.length === 0 && (
              <Card>
                <CardContent className="py-10 text-center text-sm text-muted-foreground">
                  这里还空着。录入内容后核心内容会自动进入知识库。
                </CardContent>
              </Card>
            )}
            {visibleItems.map((it) => (
              <KbItemCard key={it.id} item={it} />
            ))}
          </div>
        )}
      </section>

      {/* 周归纳报告 */}
      {reports.data && reports.data.length > 0 && (
        <div>
          <h2 className="mb-3 text-base font-semibold">每周归纳报告</h2>
          <div className="space-y-3">
            {reports.data.map((r) => (
              <Card key={r.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm">
                    <span>{r.weekLabel} · 覆盖 {r.itemCount} 条新内容</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {new Date(r.createdAt).toLocaleDateString("zh-CN")}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="prose prose-sm prose-invert prose-reading max-w-none">
                    <Markdown>{r.content}</Markdown>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
