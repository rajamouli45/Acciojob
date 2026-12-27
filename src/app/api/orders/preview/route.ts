import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserFromRequest } from "@/lib/auth";
import { CommerceError, previewOrder } from "@/lib/commerce/service";

const PreviewSchema = z.object({
  high_value_confirmed: z.boolean().optional(),
  max_budget: z.number().int().positive().optional(),
  max_eta_minutes: z.number().int().positive().optional(),
});

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const parsed = PreviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    const res = await previewOrder(user, parsed.data);
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: err.status }
      );
    }
    return NextResponse.json({ error: "Preview failed" }, { status: 500 });
  }
}
