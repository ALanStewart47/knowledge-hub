import { useEffect, useRef, useState } from "react";
import { trpc } from "@/providers/trpc";
import type { AiModelId } from "@contracts/constants";

/**
 * 页面级模型选择：初始值跟随「设置」页的默认模型，
 * 用户在本页面手动切换后不再被覆盖（直到组件重新挂载）。
 */
export function useDefaultModel(): [AiModelId, (m: AiModelId) => void] {
  const settings = trpc.record.getSettings.useQuery();
  const [model, setModel] = useState<AiModelId>("kimi-k2.6");
  const touched = useRef(false);

  useEffect(() => {
    if (settings.data && !touched.current) {
      setModel(settings.data.defaultModel as AiModelId);
    }
  }, [settings.data]);

  return [
    model,
    (m: AiModelId) => {
      touched.current = true;
      setModel(m);
    },
  ];
}
