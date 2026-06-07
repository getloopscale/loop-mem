/**
 * GET /api/health — readiness probe.
 *
 * Migrated from app/api/health/route.ts (T2.1 of examples-loopzero-chat-migration).
 * LoopZero URL convention: server/routes/health.ts → /api/health.
 */
import { defineRoute } from "loopzero/server";

export const GET = defineRoute({
  handler: () =>
    Response.json({
      ok: true,
      name: "themory-demo-chat",
      sdk: "loopzero-sdk@^1.5.0",
      memory: "loopmem (local workspace)",
      ui: "@getloopscale/ui@0.12.0",
    }),
});
