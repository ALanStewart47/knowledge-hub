import { useEffect, useState } from "react";
import { trpc } from "@/providers/trpc";
import { AI_MODELS, type AiModelId } from "@contracts/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";

export default function SettingsPage() {
  const utils = trpc.useUtils();
  const settings = trpc.record.getSettings.useQuery();
  const [apiKey, setApiKey] = useState("");
  const [deepseekKey, setDeepseekKey] = useState("");
  const [mimoKey, setMimoKey] = useState("");
  const [model, setModel] = useState<AiModelId>("kimi-k2.6");

  useEffect(() => {
    if (settings.data) setModel(settings.data.defaultModel as AiModelId);
  }, [settings.data]);

  const save = trpc.record.saveSettings.useMutation({
    onSuccess: async () => {
      toast.success("设置已保存");
      setApiKey("");
      setDeepseekKey("");
      setMimoKey("");
      await utils.record.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const d = settings.data;

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          AI 能力的密钥与默认模型。支持 Kimi、DeepSeek、小米 MiMo 三家，可只配其中几家，调用时按所选模型自动路由。
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Kimi API Key</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            用于调用 Kimi 系列模型（K2.6 / K3 / K2.7 Code）。到
            <span className="mx-1 font-medium text-foreground">platform.moonshot.cn</span>
            创建 API Key。密钥只保存在服务端，不会出现在浏览器请求里。
          </p>
          <div className="space-y-2">
            <Label>
              当前状态：
              {d?.hasMoonshotKey ? (
                <span className="ml-1 text-emerald-500">已配置（{d.apiKeyPreview}）</span>
              ) : (
                <span className="ml-1 text-amber-500">未配置</span>
              )}
            </Label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={d?.hasMoonshotKey ? "输入新 Key 可覆盖" : "sk-..."}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">DeepSeek API Key</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            用于调用 DeepSeek 系列模型（Chat / Reasoner）。到
            <span className="mx-1 font-medium text-foreground">platform.deepseek.com</span>
            创建 API Key。同样只保存在服务端。
          </p>
          <div className="space-y-2">
            <Label>
              当前状态：
              {d?.hasDeepseekKey ? (
                <span className="ml-1 text-emerald-500">已配置（{d.deepseekKeyPreview}）</span>
              ) : (
                <span className="ml-1 text-amber-500">未配置</span>
              )}
            </Label>
            <Input
              type="password"
              value={deepseekKey}
              onChange={(e) => setDeepseekKey(e.target.value)}
              placeholder={d?.hasDeepseekKey ? "输入新 Key 可覆盖" : "sk-..."}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">小米 MiMo API Key</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            用于调用小米 MiMo 系列模型（V2.5 Pro / V2.5）。到
            <span className="mx-1 font-medium text-foreground">platform.xiaomimimo.com</span>
            创建 API Key。同样只保存在服务端。
          </p>
          <div className="space-y-2">
            <Label>
              当前状态：
              {d?.hasMimoKey ? (
                <span className="ml-1 text-emerald-500">已配置（{d.mimoKeyPreview}）</span>
              ) : (
                <span className="ml-1 text-amber-500">未配置</span>
              )}
            </Label>
            <Input
              type="password"
              value={mimoKey}
              onChange={(e) => setMimoKey(e.target.value)}
              placeholder={d?.hasMimoKey ? "输入新 Key 可覆盖" : "sk-..."}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">默认模型</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label>各页面未单独选择时使用的模型（也用于周五归纳、旧记录压缩等定时任务）</Label>
          <Select value={model} onValueChange={(v) => setModel(v as AiModelId)}>
            <SelectTrigger className="w-full">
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
          <p className="text-xs text-muted-foreground">
            {AI_MODELS.find((m) => m.id === model)?.desc}
          </p>
        </CardContent>
      </Card>

      <Button
        disabled={save.isPending || !d}
        onClick={() =>
          save.mutate({
            moonshotApiKey: apiKey.trim() || undefined,
            deepseekApiKey: deepseekKey.trim() || undefined,
            mimoApiKey: mimoKey.trim() || undefined,
            defaultModel: model,
          })
        }
      >
        {save.isPending ? "保存中……" : "保存设置"}
      </Button>
    </div>
  );
}
