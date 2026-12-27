import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserFromRequest } from "@/lib/auth";
import {
  CommerceError,
  addToCart,
  clearCart,
  updateCartItemQuantity,
  viewCart,
} from "@/lib/commerce/service";

function stripInternal<T extends Record<string, unknown>>(obj: T) {
  const { _rawRestaurant: _r, _joined: _j, ...clean } = obj;
  return clean;
}

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const cart = await viewCart(user);
  return NextResponse.json(stripInternal(cart as Record<string, unknown>));
}

const AddSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
  replace_cart: z.boolean().optional(),
});

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = AddSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  try {
    const cart = await addToCart(
      user,
      parsed.data.dish_id,
      parsed.data.quantity,
      { replaceCart: parsed.data.replace_cart }
    );
    return NextResponse.json(stripInternal(cart as Record<string, unknown>));
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: err.status }
      );
    }
    return NextResponse.json({ error: "Failed to add item" }, { status: 500 });
  }
}

const UpdateSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
});

export async function PATCH(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const parsed = UpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    const cart = await updateCartItemQuantity(
      user,
      parsed.data.dish_id,
      parsed.data.quantity
    );
    return NextResponse.json(stripInternal(cart as Record<string, unknown>));
  } catch (err) {
    if (err instanceof CommerceError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return NextResponse.json({ error: "Failed to update cart" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const cart = await clearCart(user);
  return NextResponse.json(stripInternal(cart as Record<string, unknown>));
}
