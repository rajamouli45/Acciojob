import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { eq, and, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions, users, type Diet } from "@/db/schema";
import { getMemoryStore, isDbConfigured } from "@/lib/memory-store";

const SESSION_TTL_DAYS = 30;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  defaultBudget: number;
  isEvalUser: boolean;
}

export function normalizeAllergen(value: string): string {
  const s = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "peanuts") return "peanut";
  if (s === "tree_nuts" || s === "nuts") return "tree_nut";
  if (s === "eggs") return "egg";
  if (s === "milk" || s === "lactose") return "dairy";
  if (s === "soya" || s === "soybean") return "soy";
  if (s === "wheat") return "gluten";
  if (s === "prawns" || s === "shrimp" || s === "shellfishes") return "shellfish";
  return s;
}

export function normalizeAllergens(list: string[]): string[] {
  return [...new Set(list.map(normalizeAllergen).filter(Boolean))];
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateOpaqueToken(): string {
  return `twg_${crypto.randomBytes(32).toString("base64url")}`;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function sanitizeUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    diet: row.diet,
    allergens: row.allergens,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    defaultBudget: row.defaultBudget,
    isEvalUser: row.isEvalUser,
  };
}

export async function createSession(userId: string): Promise<{
  token: string;
  expiresAt: Date;
}> {
  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
  );

  if (!isDbConfigured()) {
    const store = getMemoryStore();
    store.sessionsByHash.set(tokenHash, {
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      expiresAt,
      createdAt: new Date(),
    });
    return { token, expiresAt };
  }

  const db = getDb();
  await db.insert(sessions).values({
    id: crypto.randomUUID(),
    userId,
    tokenHash,
    expiresAt,
  });

  return { token, expiresAt };
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  return match[1].trim() || null;
}

export async function getUserByToken(token: string): Promise<PublicUser | null> {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const now = new Date();

  if (!isDbConfigured()) {
    const store = getMemoryStore();
    const session = store.sessionsByHash.get(tokenHash);
    if (!session || session.expiresAt.getTime() <= now.getTime()) return null;
    const user = store.users.get(session.userId);
    if (!user) return null;
    return sanitizeUser(user);
  }

  const db = getDb();
  const rows = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  return sanitizeUser(rows[0].user);
}

export async function getUserFromRequest(
  req: Request
): Promise<PublicUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  return getUserByToken(token);
}
