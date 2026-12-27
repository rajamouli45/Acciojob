import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createSession, sanitizeUser, verifyPassword } from "@/lib/auth";
import { getMemoryStore, isDbConfigured } from "@/lib/memory-store";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    // Rate limit: 5 login attempts per minute per IP
    const ip = getClientIp(req);
    const isAllowed = rateLimit(`login:${ip}`, {
      intervalMs: 60 * 1000,
      maxRequests: 5,
    });

    if (!isAllowed) {
      return NextResponse.json(
        { error: "Too many login attempts. Please try again later." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 400 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();

    let user: typeof users.$inferSelect | undefined;
    if (!isDbConfigured()) {
      user = getMemoryStore().usersByEmail.get(email);
    } else {
      const db = getDb();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      user = rows[0];
    }

    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 }
      );
    }

    const ok = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!ok) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 }
      );
    }

    const { token, expiresAt } = await createSession(user.id);
    return NextResponse.json({ token, expiresAt, user: sanitizeUser(user) });
  } catch (err) {
    console.error("POST /api/auth/login failed:", err);
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}
