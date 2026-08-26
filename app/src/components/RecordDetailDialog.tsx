import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useDefaultModel } from "@/hooks/use-default-model";
import { AI_MODELS, MODEL_NAME_MAP, type AiModelId } from "@contracts/constants";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { FileText, MessageSquareText, Package, Sparkles } from "lucide-react";
import { toast } from "sonner";

function fmtFull(d: Date | string) {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("zh-CN");
}

/**
 * 记录详情对话框：提炼 + 原文对照查看，可反馈让 AI 修正提炼。
 * 供录入页、总览页共用。
 */
export default function RecordDetailDialog({
  recordId,
  onClose,
}: {
  recordId: number | null;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const detail = trpc.record.detail.useQuery(
    { id: recordId! },
    { enabled: recordId !== null },
  );
  const [model, setModel] = useDefaultModel();
  const [feedback, setFeedback] = useState("");
  const [showFeedback, setShowFeedback] = useState(false);

  const refine = trpc.record.refineGist.useMutation({
    onSuccess: async (r) => {
      toast.success("已按你的反馈重新提炼" + (r.relations.length > 0 ? "，经验库已同步对账" : ""));
      setFeedback("");
      setShowFeedback(false);
      await utils.record.invalidate();
      await utils.kb.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const r = detail.data;

  return (
    <Dialog open={recordId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
        {detail.isLoading && (
          <div className="py-14 text-center text-sm text-muted-foreground">加载中……</div>
        )}
        {r && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">
                <span className="min-w-0 flex-1">{r.title}</span>
                {r.summaryId ? (
                  <Badge variant="outline" className="shrink-0 font-normal">已归档</Badge>
                ) : (
                  <Badge variant="secondary" className="shrink-0 font-normal">窗口中</Badge>
                )}
              </DialogTitle>
              <p className="text-xs font-normal text-muted-foreground">
                {fmtFull(r.createdAt)}
                {r.gistModel && ` · 提炼模型 ${MODEL_NAME_MAP[r.gistModel] ?? r.gistModel}`}
                {r.compressedAt && (
                  <span className="ml-1 inline-flex items-center gap-1 text-amber-500">
                    <Package className="h-3 w-3" />
                    已压缩
                  </span>
                )}
              </p>
            </DialogHeader>

            {/* AI 提炼 */}
            <section className="mt-2">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <Sparkles className="h-4 w-4 text-primary" />
                  AI 提炼
                </h3>
                {r.gist && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => setShowFeedback(!showFeedback)}
                  >
                    <MessageSquareText className="h-3.5 w-3.5" />
                    {showFeedback ? "收起" : "提炼有问题？反馈修正"}
                  </Button>
                )}
              </div>
              {r.gist ? (
                <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-4 text-[13.5px] leading-[1.8]">
                  {r.gist}
                </pre>
              ) : (
                <p className="rounded-lg border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
                  尚未提炼。到录入页点「重新提炼」生成核心内容。
                </p>
              )}

              {/* 反馈修正区 */}
              {showFeedback && r.gist && (
                <div className="mt-3 space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
                  <p className="text-xs text-muted-foreground">
                    用大白话说说哪里不对，比如「漏掉了错误码 E1043」「第三条不是根因，根因是时序冲突」「把排查步骤再写细一点」。
                  </p>
                  <Textarea
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    rows={3}
                    placeholder="你的修改意见……"
                    className="text-sm"
                  />
                  <div className="flex items-center gap-3">
                    <Select value={model} onValueChange={(v) => setModel(v as AiModelId)}>
                      <SelectTrigger className="w-44">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {AI_MODELS.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      disabled={refine.isPending || !feedback.trim()}
                      onClick={() =>
                        refine.mutate({ id: r.id, feedback: feedback.trim(), model })
                      }
                    >
                      {refine.isPending ? "AI 修正中……" : "按反馈重新提炼"}
                    </Button>
                  </div>
                </div>
              )}
            </section>

            {/* 原文 */}
            <section className="mt-4">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                <FileText className="h-4 w-4 text-muted-foreground" />
                原始内容
                <span className="text-xs font-normal text-muted-foreground">
                  （{r.content.length} 字）
                </span>
              </h3>
              <pre className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-4 font-mono text-[12.5px] leading-[1.75] text-muted-foreground">
                {r.content}
              </pre>
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
