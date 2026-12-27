import { NextResponse } from "next/server";
import { isDbConfigured } from "@/lib/memory-store";

export async function GET() {
  const dbConfigured = isDbConfigured();
  return NextResponse.json({
    ok: true,
    service: "twiggy-genie",
    dbConfigured,
    storageMode: dbConfigured ? "neon-postgres" : "local-dataset",
    timestamp: new Date().toISOString(),
  });
}
