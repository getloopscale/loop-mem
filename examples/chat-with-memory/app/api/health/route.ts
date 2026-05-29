import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({
    ok: true,
    name: "loopmem-demo-chat",
    sdk: "loopscale-sdk@1.3.0",
    memory: "loopmem (local workspace)",
    ui: "@getloopscale/ui@0.12.0",
  });
}
