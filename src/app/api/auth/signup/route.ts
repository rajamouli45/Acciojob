import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  createSession,
  hashPassword,
  normalizeAllergens,
  sanitizeUser,
} from "@/lib/auth";
import { getCityCenter, normalizeCityName } from "@/lib/cities";
import { getMemoryStore, isDbConfigured } from "@/lib/memory-store";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
  name: z.string().min(1).max(100),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1).default("Bengaluru"),
  address: z.string().min(1).max(250).optional(),
  defaultBudget: z.number().int().positive().max(100000).default(500),
});

export async function POST(req: Request) {
  try {
    // Rate limit: 3 signup attempts per minute per IP
    const ip = getClientIp(req);
    const isAllowed = rateLimit(`signup:${ip}`, {
      intervalMs: 60 * 1000,
      maxRequests: 3,
    });

    if (!isAllowed) {
      return NextResponse.json(
        { error: "Too many signup attempts. Please try again later." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = SignupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid signup payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const city = normalizeCityName(parsed.data.city);
    const center = getCityCenter(city);
    const passwordHash = await hashPassword(parsed.data.password);
    const userId = `usr_${crypto.randomUUID()}`;

    const newUser = {
      id: userId,
      email,
      passwordHash,
      name: parsed.data.name.trim(),
      diet: parsed.data.diet,
      allergens: normalizeAllergens(parsed.data.allergens),
      city,
      address: parsed.data.address?.trim() || center.defaultAddress,
      lat: center.lat,
      lng: center.lng,
      defaultBudget: parsed.data.defaultBudget,
      isEvalUser: false,
      createdAt: new Date(),
    };

    if (!isDbConfigured()) {
      const store = getMemoryStore();
      if (store.usersByEmail.has(email)) {
        return NextResponse.json(
          { error: "An account with this email already exists" },
          { status: 409 }
        );
      }
      store.users.set(newUser.id, newUser);
      store.usersByEmail.set(newUser.email, newUser);
      const { token, expiresAt } = await createSession(newUser.id);
      return NextResponse.json(
        { token, expiresAt, user: sanitizeUser(newUser) },
        { status: 201 }
      );
    }

    const db = getDb();
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      );
    }

    const [created] = await db.insert(users).values(newUser).returning();

    const { token, expiresAt } = await createSession(created.id);
    return NextResponse.json(
      { token, expiresAt, user: sanitizeUser(created) },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/auth/signup failed:", err);
    return NextResponse.json(
      { error: "Failed to create account" },
      { status: 500 }
    );
  }
}
