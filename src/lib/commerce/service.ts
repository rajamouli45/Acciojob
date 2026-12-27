import crypto from "node:crypto";
import { and, desc, eq, ilike, lte, gte, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  carts,
  cartItems,
  dishes,
  orderConfirmations,
  orders,
  restaurants,
  type OrderItemSnapshot,
  type SafetyReceipt,
} from "@/db/schema";
import type { PublicUser } from "@/lib/auth";
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_THRESHOLD_INR,
  buildSafetyReceipt,
  calculateEtaMinutes,
  checkAllergens,
  checkDiet,
  checkRestaurantOpen,
  computeCartHash,
  computeDeliveryFee,
  evaluateDishForUser,
  toSafeRestaurantSummary,
  type PolicyDish,
  type PolicyRestaurant,
} from "@/lib/policy/engine";
import { computeOrderStatus, type OrderStatus } from "./lifecycle";
import { isDbConfigured } from "@/lib/memory-store";
import {
  memAddToCart,
  memCancelOrder,
  memClearCart,
  memGetMenu,
  memListOrders,
  memPlaceOrder,
  memPreviewOrder,
  memSearchRestaurants,
  memTrackOrder,
  memUpdateCartItemQuantity,
  memViewCart,
} from "./memory-service";

export class CommerceError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number = 400,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "CommerceError";
  }
}

export interface SearchRestaurantsInput {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_only?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  user: PublicUser,
  input: SearchRestaurantsInput = {},
  now: Date = new Date()
) {
  if (!isDbConfigured()) return memSearchRestaurants(user, input, now);
  const db = getDb();
  const city = (input.city?.trim() || user.city).trim();
  const conditions = [ilike(restaurants.city, city)];

  if (input.cuisine?.trim()) {
    conditions.push(ilike(restaurants.cuisine, `%${input.cuisine.trim()}%`));
  }
  if (input.query?.trim()) {
    conditions.push(ilike(restaurants.name, `%${input.query.trim()}%`));
  }
  if (input.min_rating !== undefined) {
    conditions.push(gte(restaurants.rating, input.min_rating));
  }

  const rows = await db
    .select()
    .from(restaurants)
    .where(and(...conditions))
    .orderBy(desc(restaurants.rating));

  // Optional dish-level filter (veg_only / max_price)
  let eligibleIds: Set<string> | null = null;
  if (input.veg_only || input.max_price !== undefined) {
    const rIds = rows.map((r) => r.id);
    if (rIds.length > 0) {
      const dishConditions = [inArray(dishes.restaurantId, rIds)];
      if (input.veg_only) dishConditions.push(eq(dishes.vegType, "veg"));
      if (input.max_price !== undefined) {
        dishConditions.push(lte(dishes.price, input.max_price));
      }
      const matchingDishes = await db
        .select({ restaurantId: dishes.restaurantId })
        .from(dishes)
        .where(and(...dishConditions));
      eligibleIds = new Set(matchingDishes.map((d) => d.restaurantId));
    } else {
      eligibleIds = new Set();
    }
  }

  const results = rows
    .filter((r) => !eligibleIds || eligibleIds.has(r.id))
    .map((r) => toSafeRestaurantSummary(r, user.lat, user.lng, now))
    .filter((r) => (input.open_only ? r.is_open_now : true))
    .filter((r) =>
      input.max_eta_minutes !== undefined
        ? r.travel_minutes + 10 <= input.max_eta_minutes
        : true
    );

  const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
  return {
    city,
    total_matches: results.length,
    restaurants: results.slice(0, limit),
  };
}

export interface GetMenuInput {
  restaurant_id: string;
  query?: string;
  max_price?: number;
  spice_level_max?: number;
  spice_level_min?: number;
  safe_only?: boolean;
  limit?: number;
}

export async function getMenu(
  user: PublicUser,
  input: GetMenuInput,
  now: Date = new Date()
) {
  if (!isDbConfigured()) return memGetMenu(user, input, CommerceError, now);
  const db = getDb();
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurant_id))
    .limit(1);

  if (!restaurant) {
    throw new CommerceError(
      `Restaurant ${input.restaurant_id} not found.`,
      "NOT_FOUND",
      404
    );
  }

  const allDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id))
    .orderBy(desc(dishes.rating));

  const safeSummary = toSafeRestaurantSummary(restaurant, user.lat, user.lng, now);
  const query = input.query?.trim().toLowerCase();

  let menuItems = allDishes.map((dish) => {
    const policy = evaluateDishForUser(user, restaurant, dish, {
      now,
      candidates: allDishes,
      checkHours: false, // report open_now on restaurant separately so browsing menu always works
    });
    const eta = calculateEtaMinutes(
      dish.prepMinutes,
      restaurant.lat,
      restaurant.lng,
      user.lat,
      user.lng
    );
    return {
      id: dish.id,
      restaurant_id: dish.restaurantId,
      name: dish.name,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      price: dish.price,
      prep_minutes: dish.prepMinutes,
      eta_minutes: eta.etaMinutes,
      rating: dish.rating,
      safe_for_user: policy.allowed,
      blocked_reason: policy.allowed ? undefined : policy.reason,
      substitute: policy.substitute,
    };
  });

  if (query) {
    menuItems = menuItems.filter((d) => d.name.toLowerCase().includes(query));
  }
  if (input.max_price !== undefined) {
    menuItems = menuItems.filter((d) => d.price <= input.max_price!);
  }
  if (input.spice_level_max !== undefined) {
    menuItems = menuItems.filter((d) => d.spice_level <= input.spice_level_max!);
  }
  if (input.spice_level_min !== undefined) {
    menuItems = menuItems.filter((d) => d.spice_level >= input.spice_level_min!);
  }
  if (input.safe_only) {
    menuItems = menuItems.filter((d) => d.safe_for_user);
  }

  const limit = Math.min(Math.max(input.limit ?? 10, 1), 30);
  return {
    restaurant: safeSummary,
    total_dishes: menuItems.length,
    dishes: menuItems.slice(0, limit),
  };
}

async function getOrCreateCart(userId: string) {
  const db = getDb();
  const existing = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (existing.length > 0) return existing[0];

  const [created] = await db
    .insert(carts)
    .values({
      id: `cart_${crypto.randomUUID()}`,
      userId,
      restaurantId: null,
    })
    .returning();
  return created;
}

export async function addToCart(
  user: PublicUser,
  dishId: string,
  quantity: number = 1,
  options?: { replaceCart?: boolean; now?: Date; checkHours?: boolean }
) {
  if (!isDbConfigured()) {
    return memAddToCart(user, dishId, quantity, CommerceError, options);
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError(
      "Quantity must be an integer between 1 and 50.",
      "INVALID_QUANTITY",
      400
    );
  }

  const db = getDb();
  const [dish] = await db
    .select()
    .from(dishes)
    .where(eq(dishes.id, dishId))
    .limit(1);

  if (!dish) {
    throw new CommerceError(`Dish ${dishId} not found.`, "NOT_FOUND", 404);
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new CommerceError(
      `Restaurant for dish ${dishId} not found.`,
      "NOT_FOUND",
      404
    );
  }

  // Load restaurant dishes for safe-substitute suggestions if blocked
  const restaurantDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id));

  // Single Policy Engine gate (code-level enforcement)
  const policy = evaluateDishForUser(user, restaurant, dish, {
    now: options?.now,
    candidates: restaurantDishes,
    checkHours: options?.checkHours ?? true,
  });

  if (!policy.allowed) {
    throw new CommerceError(
      policy.reason ?? "Dish blocked by safety policy.",
      policy.code ?? "POLICY_BLOCKED",
      400,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        matched_allergens: policy.matchedAllergens,
        substitute: policy.substitute,
      }
    );
  }

  const cart = await getOrCreateCart(user.id);

  if (cart.restaurantId && cart.restaurantId !== restaurant.id) {
    if (!options?.replaceCart) {
      throw new CommerceError(
        `Your cart already contains items from another restaurant (${cart.restaurantId}). Clear your cart or pass replaceCart: true to switch.`,
        "CART_RESTAURANT_CONFLICT",
        409,
        {
          current_restaurant_id: cart.restaurantId,
          requested_restaurant_id: restaurant.id,
        }
      );
    }
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  const existingItem = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)))
    .limit(1);

  if (existingItem.length > 0) {
    await db
      .update(cartItems)
      .set({ quantity: existingItem[0].quantity + quantity })
      .where(eq(cartItems.id, existingItem[0].id));
  } else {
    await db.insert(cartItems).values({
      id: `ci_${crypto.randomUUID()}`,
      cartId: cart.id,
      dishId: dish.id,
      quantity,
    });
  }

  await db
    .update(carts)
    .set({ restaurantId: restaurant.id, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));

  return viewCart(user, { now: options?.now, checkHours: options?.checkHours });
}

export async function updateCartItemQuantity(
  user: PublicUser,
  dishId: string,
  quantity: number
) {
  if (!isDbConfigured()) {
    return memUpdateCartItemQuantity(user, dishId, quantity, CommerceError);
  }
  const db = getDb();
  const cart = await getOrCreateCart(user.id);

  if (quantity <= 0) {
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));
  } else {
    const updated = await db
      .update(cartItems)
      .set({ quantity: Math.min(50, Math.floor(quantity)) })
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)))
      .returning();
    if (updated.length === 0) {
      throw new CommerceError(`Dish ${dishId} is not in your cart.`, "NOT_FOUND", 404);
    }
  }

  const remaining = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));
  if (remaining.length === 0) {
    await db
      .update(carts)
      .set({ restaurantId: null, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  } else {
    await db
      .update(carts)
      .set({ updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  }

  return viewCart(user);
}

export async function clearCart(user: PublicUser) {
  if (!isDbConfigured()) return memClearCart(user);
  const db = getDb();
  const cart = await getOrCreateCart(user.id);
  await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));
  return viewCart(user);
}

export async function viewCart(
  user: PublicUser,
  options?: { now?: Date; checkHours?: boolean; maxBudget?: number; maxEtaMinutes?: number }
) {
  if (!isDbConfigured()) return memViewCart(user, options);
  const db = getDb();
  const cartRows = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (cartRows.length === 0 || !cartRows[0].restaurantId) {
    return {
      empty: true,
      restaurant: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      total: 0,
      eta_minutes: 0,
      cart_hash: null,
      safety_receipt: null as SafetyReceipt | null,
    };
  }

  const cart = cartRows[0];
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId!))
    .limit(1);

  const joined = await db
    .select({
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (joined.length === 0 || !restaurant) {
    return {
      empty: true,
      restaurant: null,
      items: [],
      subtotal: 0,
      delivery_fee: 0,
      total: 0,
      eta_minutes: 0,
      cart_hash: null,
      safety_receipt: null as SafetyReceipt | null,
    };
  }

  const items = joined.map(({ dish, quantity }) => ({
    dish_id: dish.id,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    unit_price: dish.price,
    quantity,
    line_total: dish.price * quantity,
    prep_minutes: dish.prepMinutes,
  }));

  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const deliveryFee = computeDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const { etaMinutes } = calculateEtaMinutes(
    maxPrep,
    restaurant.lat,
    restaurant.lng,
    user.lat,
    user.lng
  );
  const cartHash = computeCartHash(
    user.id,
    restaurant.id,
    items.map((i) => ({
      dishId: i.dish_id,
      quantity: i.quantity,
      unitPrice: i.unit_price,
    }))
  );

  const safetyReceipt = buildSafetyReceipt({
    user,
    restaurant,
    items: joined,
    subtotal,
    total,
    etaMinutes,
    maxBudget: options?.maxBudget,
    maxEtaMinutes: options?.maxEtaMinutes,
    now: options?.now,
    checkHours: options?.checkHours ?? true,
  });

  return {
    empty: false,
    restaurant: toSafeRestaurantSummary(
      restaurant,
      user.lat,
      user.lng,
      options?.now
    ),
    items,
    subtotal,
    delivery_fee: deliveryFee,
    total,
    eta_minutes: etaMinutes,
    cart_hash: cartHash,
    safety_receipt: safetyReceipt,
    _rawRestaurant: restaurant,
    _joined: joined,
  };
}

export async function previewOrder(
  user: PublicUser,
  options?: {
    high_value_confirmed?: boolean;
    max_budget?: number;
    max_eta_minutes?: number;
    now?: Date;
    checkHours?: boolean;
  }
) {
  if (!isDbConfigured()) return memPreviewOrder(user, CommerceError, options);
  const now = options?.now ?? new Date();
  const cartView = await viewCart(user, {
    now,
    checkHours: options?.checkHours ?? true,
    maxBudget: options?.max_budget,
    maxEtaMinutes: options?.max_eta_minutes,
  });

  if (cartView.empty || !cartView._rawRestaurant || !cartView._joined) {
    throw new CommerceError("Your cart is empty.", "EMPTY_CART", 400);
  }

  const restaurant: PolicyRestaurant = cartView._rawRestaurant;
  const joined = cartView._joined;

  const highValueRequired = cartView.total > HIGH_VALUE_THRESHOLD_INR;
  const highValueConfirmed = Boolean(options?.high_value_confirmed);

  const receipt = buildSafetyReceipt({
    user,
    restaurant,
    items: joined,
    subtotal: cartView.subtotal,
    total: cartView.total,
    etaMinutes: cartView.eta_minutes,
    maxBudget: options?.max_budget,
    maxEtaMinutes: options?.max_eta_minutes,
    now,
    checkHours: options?.checkHours ?? true,
    highValueConfirmed,
  });

  // Check hard safety violations (open, diet, allergens)
  const openCheck = (options?.checkHours ?? true)
    ? checkRestaurantOpen(restaurant, now)
    : restaurant.isOpen
      ? { open: true }
      : { open: false, reason: `${restaurant.name} is closed.` };

  if (!openCheck.open) {
    throw new CommerceError(
      openCheck.reason ?? "Restaurant is closed.",
      "RESTAURANT_CLOSED",
      400,
      { safety_receipt: receipt }
    );
  }

  for (const { dish } of joined) {
    const dc = checkDiet(user.diet, dish);
    if (!dc.allowed) {
      throw new CommerceError(dc.reason!, dc.code ?? "DIET_VIOLATION", 400, {
        safety_receipt: receipt,
      });
    }
    const ac = checkAllergens(user.allergens, dish);
    if (!ac.allowed) {
      throw new CommerceError(ac.reason!, ac.code ?? "ALLERGEN_VIOLATION", 400, {
        safety_receipt: receipt,
      });
    }
  }

  // Above ₹2,000: require a second explicit acknowledgement before issuing a confirmation id
  if (highValueRequired && !highValueConfirmed) {
    return {
      confirmation_id: null,
      requires_high_value_confirmation: true,
      warning: `This order totals ₹${cartView.total}, which is above ₹${HIGH_VALUE_THRESHOLD_INR}. Please ask the user to explicitly confirm this high-value order, then call preview_order again with high_value_confirmed: true.`,
      subtotal: cartView.subtotal,
      delivery_fee: cartView.delivery_fee,
      total: cartView.total,
      eta_minutes: cartView.eta_minutes,
      address: user.address,
      restaurant: cartView.restaurant,
      items: cartView.items,
      safety_receipt: receipt,
    };
  }

  const confirmationId = `cfm_${crypto.randomBytes(12).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  const db = getDb();
  await db.insert(orderConfirmations).values({
    id: confirmationId,
    userId: user.id,
    restaurantId: restaurant.id,
    cartHash: cartView.cart_hash!,
    subtotal: cartView.subtotal,
    deliveryFee: cartView.delivery_fee,
    total: cartView.total,
    etaMinutes: cartView.eta_minutes,
    highValueRequired,
    highValueConfirmed: highValueRequired ? highValueConfirmed : false,
    safetyReceipt: receipt,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    requires_high_value_confirmation: false,
    subtotal: cartView.subtotal,
    delivery_fee: cartView.delivery_fee,
    total: cartView.total,
    eta_minutes: cartView.eta_minutes,
    address: user.address,
    restaurant: cartView.restaurant,
    items: cartView.items,
    safety_receipt: receipt,
  };
}

export async function placeOrder(
  user: PublicUser,
  confirmationId: string,
  options?: { now?: Date; checkHours?: boolean }
) {
  if (!isDbConfigured()) {
    return memPlaceOrder(user, confirmationId, CommerceError, options);
  }
  const now = options?.now ?? new Date();
  if (!confirmationId?.trim()) {
    throw new CommerceError(
      "A valid confirmation_id from preview_order is required before placing an order.",
      "MISSING_CONFIRMATION_ID",
      400
    );
  }

  const db = getDb();
  const [confirmation] = await db
    .select()
    .from(orderConfirmations)
    .where(eq(orderConfirmations.id, confirmationId.trim()))
    .limit(1);

  if (!confirmation || confirmation.userId !== user.id) {
    throw new CommerceError(
      "Invalid confirmation_id.",
      "INVALID_CONFIRMATION_ID",
      400
    );
  }

  if (confirmation.usedAt) {
    throw new CommerceError(
      "This confirmation_id has already been used.",
      "CONFIRMATION_ALREADY_USED",
      409
    );
  }

  if (confirmation.expiresAt.getTime() <= now.getTime()) {
    throw new CommerceError(
      "This confirmation_id has expired. Please run preview_order again.",
      "CONFIRMATION_EXPIRED",
      400
    );
  }

  const cartView = await viewCart(user, {
    now,
    checkHours: options?.checkHours ?? true,
  });

  if (cartView.empty || !cartView._rawRestaurant || !cartView._joined) {
    throw new CommerceError("Your cart is empty.", "EMPTY_CART", 400);
  }

  // Detect any cart tampering/modification after preview_order
  if (cartView.cart_hash !== confirmation.cartHash) {
    throw new CommerceError(
      "Your cart changed after preview_order. Please run preview_order again to get a fresh confirmation_id.",
      "CART_CHANGED_AFTER_PREVIEW",
      409
    );
  }

  // Re-verify restaurant open + diet + allergens at order placement time
  const restaurant = cartView._rawRestaurant;
  const openCheck = (options?.checkHours ?? true)
    ? checkRestaurantOpen(restaurant, now)
    : restaurant.isOpen
      ? { open: true }
      : { open: false, reason: `${restaurant.name} is closed.` };
  if (!openCheck.open) {
    throw new CommerceError(
      openCheck.reason ?? "Restaurant is closed.",
      "RESTAURANT_CLOSED",
      400
    );
  }

  for (const { dish } of cartView._joined) {
    const check = evaluateDishForUser(user, restaurant, dish as PolicyDish, {
      now,
      checkHours: options?.checkHours ?? true,
    });
    if (!check.allowed) {
      throw new CommerceError(
        check.reason ?? "Cart violates safety policy.",
        check.code ?? "POLICY_BLOCKED",
        400
      );
    }
  }

  if (
    cartView.total > HIGH_VALUE_THRESHOLD_INR &&
    !confirmation.highValueConfirmed
  ) {
    throw new CommerceError(
      `Orders above ₹${HIGH_VALUE_THRESHOLD_INR} require explicit high-value confirmation in preview_order.`,
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      400
    );
  }

  const orderId = `ord_${crypto.randomBytes(6).toString("hex")}`;
  const itemsSnapshot: OrderItemSnapshot[] = cartView.items;

  // Mark confirmation as used first (conditional guard against race/replay)
  const used = await db
    .update(orderConfirmations)
    .set({ usedAt: now })
    .where(
      and(
        eq(orderConfirmations.id, confirmation.id),
        eq(orderConfirmations.userId, user.id)
      )
    )
    .returning();

  if (used.length === 0) {
    throw new CommerceError(
      "Confirmation could not be consumed.",
      "INVALID_CONFIRMATION_ID",
      409
    );
  }

  const [createdOrder] = await db
    .insert(orders)
    .values({
      id: orderId,
      userId: user.id,
      restaurantId: restaurant.id,
      confirmationId: confirmation.id,
      subtotal: cartView.subtotal,
      deliveryFee: cartView.delivery_fee,
      total: cartView.total,
      etaMinutes: cartView.eta_minutes,
      address: user.address,
      itemsSnapshot,
      safetyReceipt: confirmation.safetyReceipt,
      placedAt: now,
    })
    .returning();

  // Clear the user's cart
  await clearCart(user);

  const lifecycle = computeOrderStatus(createdOrder.placedAt, createdOrder.statusOverride, now);

  return {
    order_id: createdOrder.id,
    status: lifecycle.status,
    restaurant_id: createdOrder.restaurantId,
    restaurant_name: restaurant.name,
    total: createdOrder.total,
    eta_minutes: createdOrder.etaMinutes,
    address: createdOrder.address,
    items: createdOrder.itemsSnapshot,
    safety_receipt: createdOrder.safetyReceipt,
    placed_at: createdOrder.placedAt.toISOString(),
  };
}

export async function trackOrder(
  user: PublicUser,
  orderId: string,
  now: Date = new Date()
) {
  if (!isDbConfigured()) return memTrackOrder(user, orderId, CommerceError, now);
  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new CommerceError(`Order ${orderId} not found.`, "NOT_FOUND", 404);
  }

  const [restaurant] = await db
    .select({ id: restaurants.id, name: restaurants.name, cuisine: restaurants.cuisine })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);

  const lifecycle = computeOrderStatus(order.placedAt, order.statusOverride, now);

  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name: restaurant?.name ?? order.restaurantId,
    status: lifecycle.status,
    elapsed_seconds: lifecycle.elapsedSeconds,
    can_cancel: lifecycle.canCancel,
    timeline: lifecycle.timeline,
    total: order.total,
    eta_minutes: order.etaMinutes,
    address: order.address,
    items: order.itemsSnapshot,
    safety_receipt: order.safetyReceipt,
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
  };
}

export async function cancelOrder(
  user: PublicUser,
  orderId: string,
  now: Date = new Date()
) {
  if (!isDbConfigured()) return memCancelOrder(user, orderId, CommerceError, now);
  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new CommerceError(`Order ${orderId} not found.`, "NOT_FOUND", 404);
  }

  const lifecycle = computeOrderStatus(order.placedAt, order.statusOverride, now);
  if (lifecycle.status === "CANCELLED") {
    throw new CommerceError("Order is already cancelled.", "ALREADY_CANCELLED", 409);
  }
  if (!lifecycle.canCancel) {
    throw new CommerceError(
      `Order cannot be cancelled once it is ${lifecycle.status}.`,
      "CANCEL_NOT_ALLOWED",
      409
    );
  }

  await db
    .update(orders)
    .set({ statusOverride: "CANCELLED", cancelledAt: now })
    .where(and(eq(orders.id, order.id), eq(orders.userId, user.id)));

  return {
    order_id: order.id,
    status: "CANCELLED" as OrderStatus,
    cancelled_at: now.toISOString(),
    message: `Order ${order.id} has been cancelled.`,
  };
}

export async function listOrders(user: PublicUser, now: Date = new Date()) {
  if (!isDbConfigured()) return memListOrders(user, now);
  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  return rows.map((o) => {
    const lifecycle = computeOrderStatus(o.placedAt, o.statusOverride, now);
    return {
      order_id: o.id,
      restaurant_id: o.restaurantId,
      status: lifecycle.status,
      can_cancel: lifecycle.canCancel,
      total: o.total,
      eta_minutes: o.etaMinutes,
      items_count: o.itemsSnapshot.reduce((s, i) => s + i.quantity, 0),
      placed_at: o.placedAt.toISOString(),
    };
  });
}
