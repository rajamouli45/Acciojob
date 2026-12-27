import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserFromRequest } from "@/lib/auth";
import { runAgentTurn } from "@/lib/agent/orchestrator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ChatRequestSchema = z.object({
  message: z.string().min(1).max(1500),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      })
    )
    .optional(),
  pendingConfirmationId: z.string().nullable().optional(),
  confirmOrder: z.boolean().optional(),
});

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = ChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid chat request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const result = await runAgentTurn({
      user,
      message: parsed.data.message,
      history: parsed.data.history,
      pendingConfirmationId: parsed.data.pendingConfirmationId,
      confirmOrder: parsed.data.confirmOrder,
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/agent/chat failed:", err);
    return NextResponse.json(
      { error: "Agent error. Please try again." },
      { status: 500 }
    );
  }
}
