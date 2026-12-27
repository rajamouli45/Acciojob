import { NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/auth";
import { CommerceError, searchRestaurants } from "@/lib/commerce/service";

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const url = new URL(req.url);
    const sp = url.searchParams;
    const res = await searchRestaurants(user, {
      city: sp.get("city") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      query: sp.get("q") ?? undefined,
      veg_only: sp.get("veg_only") === "true",
      max_price: sp.get("max_price") ? Number(sp.get("max_price")) : undefined,
      min_rating: sp.get("min_rating") ? Number(sp.get("min_rating")) : undefined,
      max_eta_minutes: sp.get("max_eta") ? Number(sp.get("max_eta")) : undefined,
      open_only: sp.get("open_only") === "true",
      limit: sp.get("limit") ? Number(sp.get("limit")) : 10,
    });
    return NextResponse.json(res);
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: err.status }
      );
    }
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}
