import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createSession, hashPassword, normalizeAllergens } from "@/lib/auth";
import { getCityCenter, normalizeCityName } from "@/lib/cities";
import { getMemoryStore, isDbConfigured } from "@/lib/memory-store";

const EvalTokenRequestSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1).default("Bengaluru"),
  budget: z.number().int().positive().max(100000).default(500),
});

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = EvalTokenRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid profile payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { diet, allergens, budget } = parsed.data;
    const city = normalizeCityName(parsed.data.city);
    const center = getCityCenter(city);
    const userId = `eval_${crypto.randomUUID()}`;
    const email = `${userId}@eval.twiggy.local`;
    const passwordHash = await hashPassword(
      crypto.randomBytes(24).toString("base64url")
    );

    const newUser = {
      id: userId,
      email,
      passwordHash,
      name: `Eval User (${diet})`,
      diet,
      allergens: normalizeAllergens(allergens),
      city,
      address: center.defaultAddress,
      lat: center.lat,
      lng: center.lng,
      defaultBudget: budget,
      isEvalUser: true,
      createdAt: new Date(),
    };

    if (!isDbConfigured()) {
      const store = getMemoryStore();
      store.users.set(newUser.id, newUser);
      store.usersByEmail.set(newUser.email, newUser);
    } else {
      const db = getDb();
      await db.insert(users).values(newUser);
    }

    const { token } = await createSession(userId);
    return NextResponse.json({ token }, { status: 201 });
  } catch (err) {
    console.error("POST /api/eval/token failed:", err);
    return NextResponse.json(
      { error: "Failed to create eval token" },
      { status: 500 }
    );
  }
}
