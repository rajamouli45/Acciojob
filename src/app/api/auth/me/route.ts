import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  getUserFromRequest,
  normalizeAllergens,
  sanitizeUser,
} from "@/lib/auth";
import { getCityCenter, normalizeCityName } from "@/lib/cities";
import { getMemoryStore, isDbConfigured } from "@/lib/memory-store";

const UpdateProfileSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().min(1).optional(),
  address: z.string().min(1).max(250).optional(),
  defaultBudget: z.number().int().positive().max(100000).optional(),
});

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ user });
}

export async function PATCH(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile update", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updates: Partial<typeof users.$inferInsert> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name.trim();
  if (parsed.data.diet !== undefined) updates.diet = parsed.data.diet;
  if (parsed.data.allergens !== undefined) {
    updates.allergens = normalizeAllergens(parsed.data.allergens);
  }
  if (parsed.data.city !== undefined) {
    const city = normalizeCityName(parsed.data.city);
    const center = getCityCenter(city);
    updates.city = city;
    updates.lat = center.lat;
    updates.lng = center.lng;
  }
  if (parsed.data.address !== undefined) {
    updates.address = parsed.data.address.trim();
  }
  if (parsed.data.defaultBudget !== undefined) {
    updates.defaultBudget = parsed.data.defaultBudget;
  }

  if (!isDbConfigured()) {
    const store = getMemoryStore();
    const existing = store.users.get(user.id);
    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const updated = { ...existing, ...updates };
    store.users.set(user.id, updated);
    store.usersByEmail.set(updated.email, updated);
    return NextResponse.json({ user: sanitizeUser(updated) });
  }

  const db = getDb();
  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, user.id))
    .returning();

  return NextResponse.json({ user: sanitizeUser(updated) });
}
