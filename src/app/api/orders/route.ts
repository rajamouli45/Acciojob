import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserFromRequest } from "@/lib/auth";
import { CommerceError, listOrders, placeOrder } from "@/lib/commerce/service";

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const items = await listOrders(user);
  return NextResponse.json({ orders: items });
}

const PlaceSchema = z.object({
  confirmation_id: z.string().min(1),
});

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = PlaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "confirmation_id is required" },
      { status: 400 }
    );
  }
  try {
    const order = await placeOrder(user, parsed.data.confirmation_id);
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: err.status }
      );
    }
    return NextResponse.json({ error: "Failed to place order" }, { status: 500 });
  }
}
