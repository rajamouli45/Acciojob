import { NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/auth";
import { CommerceError, getMenu } from "@/lib/commerce/service";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    const sp = url.searchParams;
    const res = await getMenu(user, {
      restaurant_id: id,
      query: sp.get("q") ?? undefined,
      max_price: sp.get("max_price") ? Number(sp.get("max_price")) : undefined,
      spice_level_min: sp.get("spice_min") ? Number(sp.get("spice_min")) : undefined,
      spice_level_max: sp.get("spice_max") ? Number(sp.get("spice_max")) : undefined,
      safe_only: sp.get("safe_only") === "true",
      limit: sp.get("limit") ? Number(sp.get("limit")) : 25,
    });
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: err.status }
      );
    }
    return NextResponse.json({ error: "Failed to load menu" }, { status: 500 });
  }
}
