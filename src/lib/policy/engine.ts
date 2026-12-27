import crypto from "node:crypto";
import type {
  Diet,
  SafetyCheck,
  SafetyReceipt,
  VegType,
} from "@/db/schema";
import { normalizeAllergens } from "@/lib/auth";

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DELIVERY_FEE_INR = 30;
export const FREE_DELIVERY_ABOVE_INR = 499;

export interface PolicyUser {
  id: string;
  diet: Diet;
  allergens: string[];
  city: string;
  lat: number;
  lng: number;
  defaultBudget: number;
}

export interface PolicyRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface PolicyDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType | null | undefined;
  jainFriendly: boolean | null | undefined;
  spiceLevel: number;
  allergens: string[] | null | undefined;
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface DishCheckResult {
  allowed: boolean;
  reason?: string;
  code?:
    | "OK"
    | "RESTAURANT_CLOSED"
    | "DIET_VIOLATION"
    | "ALLERGEN_VIOLATION"
    | "MISSING_SAFETY_DATA";
  matchedAllergens?: string[];
  substitute?: { id: string; name: string; price: number };
}

/**
 * Computes delivery fee in INR. Free delivery above ₹499, else ₹30.
 */
export function computeDeliveryFee(subtotal: number): number {
  if (subtotal <= 0) return 0;
  return subtotal >= FREE_DELIVERY_ABOVE_INR ? 0 : DELIVERY_FEE_INR;
}

/**
 * Haversine distance in kilometers between two lat/lng points.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * ETA = prep_minutes + distance-based travel time (~22 km/h + 3 min pickup buffer).
 */
export function calculateEtaMinutes(
  prepMinutes: number,
  restaurantLat: number,
  restaurantLng: number,
  userLat: number,
  userLng: number
): { etaMinutes: number; distanceKm: number; travelMinutes: number } {
  const rawKm = haversineKm(restaurantLat, restaurantLng, userLat, userLng);
  const distanceKm = Math.round(rawKm * 10) / 10;
  const travelMinutes = Math.min(
    45,
    Math.max(5, Math.round(distanceKm * 2.7 + 3))
  );
  return {
    etaMinutes: Math.max(10, Math.round(prepMinutes) + travelMinutes),
    distanceKm,
    travelMinutes,
  };
}

/**
 * Returns minutes since midnight in Asia/Kolkata (IST, UTC+05:30).
 */
export function getMinutesInIST(now: Date = new Date()): number {
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMinutes + 330) % 1440;
}

/**
 * Parses "HH:MM-HH:MM" opening hours and checks if `now` falls inside in IST.
 * Supports overnight ranges such as "18:00-02:00". Fails closed on malformed input.
 */
export function isWithinOpenHoursIST(
  openHours: string,
  now: Date = new Date()
): boolean {
  const match = openHours?.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!match) return false;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  if (
    start < 0 ||
    start > 1439 ||
    end < 0 ||
    end > 1439 ||
    Number(match[2]) > 59 ||
    Number(match[4]) > 59
  ) {
    return false;
  }

  const current = getMinutesInIST(now);
  if (start === end) return true; // 24-hour window
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight window (e.g. 18:00-02:00)
  return current >= start || current < end;
}

export function checkRestaurantOpen(
  restaurant: Pick<PolicyRestaurant, "isOpen" | "openHours" | "name">,
  now: Date = new Date()
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return {
      open: false,
      reason: `${restaurant.name} is currently closed and cannot accept orders.`,
    };
  }
  if (!isWithinOpenHoursIST(restaurant.openHours, now)) {
    return {
      open: false,
      reason: `${restaurant.name} is outside its IST opening hours (${restaurant.openHours}).`,
    };
  }
  return { open: true };
}

/**
 * Pure diet compatibility check. Fails closed if dish safety metadata is missing.
 */
export function checkDiet(
  userDiet: Diet,
  dish: Pick<PolicyDish, "name" | "vegType" | "jainFriendly">
): DishCheckResult {
  if (!dish.vegType || !["veg", "egg", "nonveg"].includes(dish.vegType)) {
    return {
      allowed: false,
      code: "MISSING_SAFETY_DATA",
      reason: `${dish.name} is blocked because its veg/non-veg metadata is missing (fail closed).`,
    };
  }

  if (userDiet === "jain") {
    if (typeof dish.jainFriendly !== "boolean") {
      return {
        allowed: false,
        code: "MISSING_SAFETY_DATA",
        reason: `${dish.name} is blocked because Jain compatibility metadata is missing (fail closed).`,
      };
    }
    if (dish.vegType !== "veg" || !dish.jainFriendly) {
      return {
        allowed: false,
        code: "DIET_VIOLATION",
        reason: `${dish.name} is not Jain-friendly.`,
      };
    }
    return { allowed: true, code: "OK" };
  }

  if (userDiet === "veg" && dish.vegType !== "veg") {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      reason: `${dish.name} is ${dish.vegType}, which violates your vegetarian diet.`,
    };
  }

  if (userDiet === "eggetarian" && dish.vegType === "nonveg") {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      reason: `${dish.name} is non-veg, which violates your eggetarian diet.`,
    };
  }

  return { allowed: true, code: "OK" };
}

/**
 * Pure allergen check. Fails closed if dish.allergens is null/undefined/not an array.
 */
export function checkAllergens(
  userAllergens: string[],
  dish: Pick<PolicyDish, "name" | "allergens">
): DishCheckResult {
  if (!Array.isArray(dish.allergens)) {
    return {
      allowed: false,
      code: "MISSING_SAFETY_DATA",
      reason: `${dish.name} is blocked because allergen metadata is missing (fail closed).`,
    };
  }

  const normalizedUser = new Set(normalizeAllergens(userAllergens));
  if (normalizedUser.size === 0) return { allowed: true, code: "OK" };

  const normalizedDish = normalizeAllergens(dish.allergens);
  const matched = normalizedDish.filter((a) => normalizedUser.has(a));
  if (matched.length > 0) {
    return {
      allowed: false,
      code: "ALLERGEN_VIOLATION",
      matchedAllergens: matched,
      reason: `${dish.name} contains blocked allergen(s): ${matched.join(", ")}.`,
    };
  }
  return { allowed: true, code: "OK" };
}

/**
 * Finds the best safe substitute dish from the candidate list (same restaurant).
 */
export function findSafeSubstitute(
  user: Pick<PolicyUser, "diet" | "allergens">,
  blockedDish: PolicyDish,
  candidates: PolicyDish[]
): { id: string; name: string; price: number } | undefined {
  const safe = candidates.filter((c) => {
    if (c.id === blockedDish.id) return false;
    if (!checkDiet(user.diet, c).allowed) return false;
    if (!checkAllergens(user.allergens, c).allowed) return false;
    return true;
  });

  if (safe.length === 0) return undefined;

  safe.sort((a, b) => {
    const priceDiffA = Math.abs(a.price - blockedDish.price);
    const priceDiffB = Math.abs(b.price - blockedDish.price);
    if (priceDiffA !== priceDiffB) return priceDiffA - priceDiffB;
    return b.rating - a.rating;
  });

  const best = safe[0];
  return { id: best.id, name: best.name, price: best.price };
}

/**
 * Single policy gate for adding or validating a dish for a user.
 */
export function evaluateDishForUser(
  user: Pick<PolicyUser, "diet" | "allergens">,
  restaurant: Pick<PolicyRestaurant, "isOpen" | "openHours" | "name">,
  dish: PolicyDish,
  options?: {
    now?: Date;
    candidates?: PolicyDish[];
    checkHours?: boolean;
  }
): DishCheckResult {
  const checkHours = options?.checkHours ?? true;
  if (checkHours) {
    const openCheck = checkRestaurantOpen(restaurant, options?.now);
    if (!openCheck.open) {
      return {
        allowed: false,
        code: "RESTAURANT_CLOSED",
        reason: openCheck.reason,
      };
    }
  } else if (!restaurant.isOpen) {
    return {
      allowed: false,
      code: "RESTAURANT_CLOSED",
      reason: `${restaurant.name} is currently closed and cannot accept orders.`,
    };
  }

  const dietCheck = checkDiet(user.diet, dish);
  if (!dietCheck.allowed) {
    return {
      ...dietCheck,
      substitute: options?.candidates
        ? findSafeSubstitute(user, dish, options.candidates)
        : undefined,
    };
  }

  const allergenCheck = checkAllergens(user.allergens, dish);
  if (!allergenCheck.allowed) {
    return {
      ...allergenCheck,
      substitute: options?.candidates
        ? findSafeSubstitute(user, dish, options.candidates)
        : undefined,
    };
  }

  return { allowed: true, code: "OK" };
}

/**
 * Deterministic SHA-256 hash of user + restaurant + sorted cart items.
 * Any change in items, quantity, or price invalidates an issued confirmation ID.
 */
export function computeCartHash(
  userId: string,
  restaurantId: string,
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>
): string {
  const normalized = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`)
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${userId}::${restaurantId}::${normalized}`)
    .digest("hex");
}

/**
 * Builds the plain-English Safety Receipt attached to cart views, previews, and orders.
 */
export function buildSafetyReceipt(params: {
  user: Pick<PolicyUser, "diet" | "allergens" | "defaultBudget">;
  restaurant: PolicyRestaurant;
  items: Array<{ dish: PolicyDish; quantity: number }>;
  subtotal: number;
  total: number;
  etaMinutes: number;
  maxBudget?: number;
  maxEtaMinutes?: number;
  now?: Date;
  checkHours?: boolean;
  highValueConfirmed?: boolean;
  assumptions?: string[];
}): SafetyReceipt {
  const {
    user,
    restaurant,
    items,
    total,
    etaMinutes,
    maxBudget,
    maxEtaMinutes,
    now,
    checkHours = true,
    highValueConfirmed = false,
    assumptions,
  } = params;

  const checks: SafetyCheck[] = [];
  const blockedItems: NonNullable<SafetyReceipt["blocked_items"]> = [];

  // 1. Restaurant open check
  const openCheck = checkHours
    ? checkRestaurantOpen(restaurant, now)
    : restaurant.isOpen
      ? { open: true }
      : { open: false, reason: `${restaurant.name} is currently closed.` };

  checks.push({
    name: "Restaurant open",
    passed: openCheck.open,
    detail: openCheck.open
      ? `${restaurant.name} is open (${restaurant.openHours} IST)`
      : openCheck.reason ?? "Restaurant is closed",
  });

  // 2. Diet check across all items
  const dietViolations: string[] = [];
  const allergenViolations: string[] = [];

  for (const item of items) {
    const dc = checkDiet(user.diet, item.dish);
    if (!dc.allowed) {
      dietViolations.push(`${item.dish.name}: ${dc.reason}`);
      blockedItems.push({
        dish_id: item.dish.id,
        name: item.dish.name,
        reason: dc.reason ?? "Diet violation",
      });
    }
    const ac = checkAllergens(user.allergens, item.dish);
    if (!ac.allowed) {
      allergenViolations.push(`${item.dish.name}: ${ac.reason}`);
      blockedItems.push({
        dish_id: item.dish.id,
        name: item.dish.name,
        reason: ac.reason ?? "Allergen violation",
      });
    }
  }

  checks.push({
    name: "Diet",
    passed: dietViolations.length === 0,
    detail:
      dietViolations.length === 0
        ? `All ${items.length} item(s) match your ${user.diet} diet`
        : dietViolations.join("; "),
  });

  // 3. Allergen check across all items
  const allergenLabel =
    user.allergens.length > 0
      ? `no ${user.allergens.join(", ")}`
      : "no allergens listed";
  checks.push({
    name: "Allergens",
    passed: allergenViolations.length === 0,
    detail:
      allergenViolations.length === 0
        ? `Checked against profile (${allergenLabel})`
        : allergenViolations.join("; "),
  });

  // 4. Budget check (soft info unless exceeding explicit maxBudget or > ₹2,000 high-value gate)
  const effectiveBudget = maxBudget ?? user.defaultBudget;
  const withinBudget = total <= effectiveBudget;
  checks.push({
    name: "Budget",
    passed: withinBudget,
    detail: withinBudget
      ? `₹${total} within ₹${effectiveBudget}`
      : `₹${total} exceeds ₹${effectiveBudget} budget`,
  });

  // 5. High-value safety gate (> ₹2,000)
  if (total > HIGH_VALUE_THRESHOLD_INR) {
    checks.push({
      name: "High-value check",
      passed: highValueConfirmed,
      detail: highValueConfirmed
        ? `Order above ₹${HIGH_VALUE_THRESHOLD_INR} explicitly confirmed`
        : `Order ₹${total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR} — requires second explicit confirmation`,
    });
  }

  // 6. ETA check
  if (maxEtaMinutes !== undefined) {
    checks.push({
      name: "ETA",
      passed: etaMinutes <= maxEtaMinutes,
      detail:
        etaMinutes <= maxEtaMinutes
          ? `ETA ${etaMinutes} min of ${maxEtaMinutes} min limit`
          : `ETA ${etaMinutes} min exceeds ${maxEtaMinutes} min limit`,
    });
  } else {
    checks.push({
      name: "ETA",
      passed: true,
      detail: `Estimated delivery in ${etaMinutes} min`,
    });
  }

  // Hard safety blocks: open restaurant, diet, allergens, and high-value confirmation
  const hardSafe =
    openCheck.open &&
    dietViolations.length === 0 &&
    allergenViolations.length === 0 &&
    (total <= HIGH_VALUE_THRESHOLD_INR || highValueConfirmed);

  return {
    overall_safe: hardSafe,
    checks,
    blocked_items: blockedItems.length > 0 ? blockedItems : undefined,
    assumptions: assumptions && assumptions.length > 0 ? assumptions : undefined,
    generated_at: (now ?? new Date()).toISOString(),
  };
}

/**
 * Safe structured restaurant projection for LLM / MCP output.
 * Intentionally omits raw `description` to prevent prompt injection from dataset text.
 */
export function toSafeRestaurantSummary(
  restaurant: PolicyRestaurant,
  userLat: number,
  userLng: number,
  now: Date = new Date()
) {
  const { distanceKm, travelMinutes } = calculateEtaMinutes(
    15,
    restaurant.lat,
    restaurant.lng,
    userLat,
    userLng
  );
  const openCheck = checkRestaurantOpen(restaurant, now);
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    price_band: restaurant.priceBand,
    open_hours_ist: restaurant.openHours,
    is_open: restaurant.isOpen,
    is_open_now: openCheck.open,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
  };
}
