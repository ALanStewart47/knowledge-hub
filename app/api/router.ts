import { authRouter } from "./auth-router";
import { kbRouter } from "./kb-router";
import { recordRouter } from "./record-router";
import { summaryRouter } from "./summary-router";
import { createRouter, publicQuery } from "./middleware";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  record: recordRouter,
  summary: summaryRouter,
  kb: kbRouter,
});

export type AppRouter = typeof appRouter;
