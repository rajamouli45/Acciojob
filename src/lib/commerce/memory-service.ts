import crypto from "node:crypto";
import type { OrderItemSnapshot, SafetyReceipt } from "@/db/schema";
import type { PublicUser } from "@/lib/auth";
import { getMemoryStore } from "@/lib/memory-store";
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
} from "@/lib/policy/engine";
import { computeOrderStatus, type OrderStatus } from "./lifecycle";
import type { GetMenuInput, SearchRestaurantsInput } from "./service";

type ErrCtor = new (
  message: string,
  code: string,
  status?: number,
  details?: Record<string, unknown>
) => Error;

export function memSearchRestaurants(
  user: PublicUser,
  input: SearchRestaurantsInput = {},
  now: Date = new Date()
) {
  const store = getMemoryStore();
  const city = (input.city?.trim() || user.city).trim().toLowerCase();
  const cuisine = input.cuisine?.trim().toLowerCase();
  const query = input.query?.trim().toLowerCase();

  const matches = store.restaurants
    .filter((r) => r.city.toLowerCase() === city)
    .filter((r) => (!cuisine ? true : r.cuisine.toLowerCase().includes(cuisine)))
    .filter((r) => (!query ? true : r.name.toLowerCase().includes(query)))
    .filter((r) =>
      input.min_rating !== undefined ? r.rating >= input.min_rating : true
    )
    .filter((r) => {
      if (!input.veg_only && input.max_price === undefined) return true;
      const list = store.dishesByRestaurant.get(r.id) ?? [];
      return list.some(
        (d) =>
          (!input.veg_only || d.vegType === "veg") &&
          (input.max_price === undefined || d.price <= input.max_price)
      );
    })
    .sort((a, b) => b.rating - a.rating)
    .map((r) => toSafeRestaurantSummary(r, user.lat, user.lng, now))
    .filter((r) => (input.open_only ? r.is_open_now : true))
    .filter((r) =>
      input.max_eta_minutes !== undefined
        ? r.travel_minutes + 10 <= input.max_eta_minutes
        : true
    );

  const limit = Math.min(Math.max(input.limit ?? 5, 1), 20);
  return {
    city: input.city?.trim() || user.city,
    total_matches: matches.length,
    restaurants: matches.slice(0, limit),
  };
}

export function memGetMenu(
  user: PublicUser,
  input: GetMenuInput,
  CommerceError: ErrCtor,
  now: Date = new Date()
) {
  const store = getMemoryStore();
  const restaurant = store.restaurantsById.get(input.restaurant_id);
  if (!restaurant) {
    throw new CommerceError(
      `Restaurant ${input.restaurant_id} not found.`,
      "NOT_FOUND",
      404
    );
  }

  const allDishes = [...(store.dishesByRestaurant.get(restaurant.id) ?? [])].sort(
    (a, b) => b.rating - a.rating
  );
  const safeSummary = toSafeRestaurantSummary(restaurant, user.lat, user.lng, now);
  const query = input.query?.trim().toLowerCase();

  let menuItems = allDishes.map((dish) => {
    const policy = evaluateDishForUser(user, restaurant, dish, {
      now,
      candidates: allDishes,
      checkHours: false,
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

  if (query) menuItems = menuItems.filter((d) => d.name.toLowerCase().includes(query));
  if (input.max_price !== undefined) {
    menuItems = menuItems.filter((d) => d.price <= input.max_price!);
  }
  if (input.spice_level_max !== undefined) {
    menuItems = menuItems.filter((d) => d.spice_level <= input.spice_level_max!);
  }
  if (input.spice_level_min !== undefined) {
    menuItems = menuItems.filter((d) => d.spice_level >= input.spice_level_min!);
  }
  if (input.safe_only) menuItems = menuItems.filter((d) => d.safe_for_user);

  const limit = Math.min(Math.max(input.limit ?? 10, 1), 30);
  return {
    restaurant: safeSummary,
    total_dishes: menuItems.length,
    dishes: menuItems.slice(0, limit),
  };
}

function getOrCreateMemCart(userId: string) {
  const store = getMemoryStore();
  let cart = store.cartsByUser.get(userId);
  if (!cart) {
    cart = {
      id: `cart_${crypto.randomUUID()}`,
      userId,
      restaurantId: null,
      items: [],
      updatedAt: new Date(),
    };
    store.cartsByUser.set(userId, cart);
  }
  return cart;
}

export function memViewCart(
  user: PublicUser,
  options?: { now?: Date; checkHours?: boolean; maxBudget?: number; maxEtaMinutes?: number }
) {
  const store = getMemoryStore();
  const cart = store.cartsByUser.get(user.id);
  if (!cart || !cart.restaurantId || cart.items.length === 0) {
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

  const restaurant = store.restaurantsById.get(cart.restaurantId);
  if (!restaurant) {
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

  const joined = cart.items
    .map((ci) => {
      const dish = store.dishesById.get(ci.dishId);
      return dish ? { dish, quantity: ci.quantity } : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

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

  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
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
    items.map((i) => ({ dishId: i.dish_id, quantity: i.quantity, unitPrice: i.unit_price }))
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
    restaurant: toSafeRestaurantSummary(restaurant, user.lat, user.lng, options?.now),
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

export function memAddToCart(
  user: PublicUser,
  dishId: string,
  quantity: number,
  CommerceError: ErrCtor,
  options?: { replaceCart?: boolean; now?: Date; checkHours?: boolean }
) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError(
      "Quantity must be an integer between 1 and 50.",
      "INVALID_QUANTITY",
      400
    );
  }
  const store = getMemoryStore();
  const dish = store.dishesById.get(dishId);
  if (!dish) throw new CommerceError(`Dish ${dishId} not found.`, "NOT_FOUND", 404);
  const restaurant = store.restaurantsById.get(dish.restaurantId);
  if (!restaurant) {
    throw new CommerceError(`Restaurant for dish ${dishId} not found.`, "NOT_FOUND", 404);
  }

  const candidates = store.dishesByRestaurant.get(restaurant.id) ?? [];
  const policy = evaluateDishForUser(user, restaurant, dish, {
    now: options?.now,
    candidates,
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

  const cart = getOrCreateMemCart(user.id);
  if (cart.restaurantId && cart.restaurantId !== restaurant.id) {
    if (!options?.replaceCart) {
      throw new CommerceError(
        `Your cart already contains items from another restaurant (${cart.restaurantId}). Clear your cart or pass replaceCart: true.`,
        "CART_RESTAURANT_CONFLICT",
        409
      );
    }
    cart.items = [];
  }

  const existing = cart.items.find((i) => i.dishId === dish.id);
  if (existing) existing.quantity += quantity;
  else cart.items.push({ dishId: dish.id, quantity });

  cart.restaurantId = restaurant.id;
  cart.updatedAt = new Date();
  return memViewCart(user, { now: options?.now, checkHours: options?.checkHours });
}

export function memUpdateCartItemQuantity(
  user: PublicUser,
  dishId: string,
  quantity: number,
  CommerceError: ErrCtor
) {
  const cart = getOrCreateMemCart(user.id);
  if (quantity <= 0) {
    cart.items = cart.items.filter((i) => i.dishId !== dishId);
  } else {
    const existing = cart.items.find((i) => i.dishId === dishId);
    if (!existing) {
      throw new CommerceError(`Dish ${dishId} is not in your cart.`, "NOT_FOUND", 404);
    }
    existing.quantity = Math.min(50, Math.floor(quantity));
  }
  if (cart.items.length === 0) cart.restaurantId = null;
  cart.updatedAt = new Date();
  return memViewCart(user);
}

export function memClearCart(user: PublicUser) {
  const cart = getOrCreateMemCart(user.id);
  cart.items = [];
  cart.restaurantId = null;
  cart.updatedAt = new Date();
  return memViewCart(user);
}

export function memPreviewOrder(
  user: PublicUser,
  CommerceError: ErrCtor,
  options?: {
    high_value_confirmed?: boolean;
    max_budget?: number;
    max_eta_minutes?: number;
    now?: Date;
    checkHours?: boolean;
  }
) {
  const now = options?.now ?? new Date();
  const cartView = memViewCart(user, {
    now,
    checkHours: options?.checkHours ?? true,
    maxBudget: options?.max_budget,
    maxEtaMinutes: options?.max_eta_minutes,
  });

  if (cartView.empty || !cartView._rawRestaurant || !cartView._joined) {
    throw new CommerceError("Your cart is empty.", "EMPTY_CART", 400);
  }

  const restaurant = cartView._rawRestaurant;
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
  getMemoryStore().confirmations.set(confirmationId, {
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
    usedAt: null,
    createdAt: now,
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

export function memPlaceOrder(
  user: PublicUser,
  confirmationId: string,
  CommerceError: ErrCtor,
  options?: { now?: Date; checkHours?: boolean }
) {
  const now = options?.now ?? new Date();
  const store = getMemoryStore();
  if (!confirmationId?.trim()) {
    throw new CommerceError(
      "A valid confirmation_id from preview_order is required before placing an order.",
      "MISSING_CONFIRMATION_ID",
      400
    );
  }
  const confirmation = store.confirmations.get(confirmationId.trim());
  if (!confirmation || confirmation.userId !== user.id) {
    throw new CommerceError("Invalid confirmation_id.", "INVALID_CONFIRMATION_ID", 400);
  }
  if (confirmation.usedAt) {
    throw new CommerceError("This confirmation_id has already been used.", "CONFIRMATION_ALREADY_USED", 409);
  }
  if (confirmation.expiresAt.getTime() <= now.getTime()) {
    throw new CommerceError("This confirmation_id has expired. Please run preview_order again.", "CONFIRMATION_EXPIRED", 400);
  }

  const cartView = memViewCart(user, { now, checkHours: options?.checkHours ?? true });
  if (cartView.empty || !cartView._rawRestaurant || !cartView._joined) {
    throw new CommerceError("Your cart is empty.", "EMPTY_CART", 400);
  }
  if (cartView.cart_hash !== confirmation.cartHash) {
    throw new CommerceError(
      "Your cart changed after preview_order. Please run preview_order again.",
      "CART_CHANGED_AFTER_PREVIEW",
      409
    );
  }

  for (const { dish } of cartView._joined) {
    const check = evaluateDishForUser(user, cartView._rawRestaurant, dish as PolicyDish, {
      now,
      checkHours: options?.checkHours ?? true,
    });
    if (!check.allowed) {
      throw new CommerceError(check.reason ?? "Cart violates policy.", check.code ?? "POLICY_BLOCKED", 400);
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

  confirmation.usedAt = now;
  const orderId = `ord_${crypto.randomBytes(6).toString("hex")}`;
  const itemsSnapshot: OrderItemSnapshot[] = cartView.items;
  store.orders.set(orderId, {
    id: orderId,
    userId: user.id,
    restaurantId: cartView._rawRestaurant.id,
    confirmationId: confirmation.id,
    statusOverride: null,
    subtotal: cartView.subtotal,
    deliveryFee: cartView.delivery_fee,
    total: cartView.total,
    etaMinutes: cartView.eta_minutes,
    address: user.address,
    itemsSnapshot,
    safetyReceipt: confirmation.safetyReceipt,
    placedAt: now,
    cancelledAt: null,
  });

  memClearCart(user);
  const lifecycle = computeOrderStatus(now, null, now);

  return {
    order_id: orderId,
    status: lifecycle.status,
    restaurant_id: cartView._rawRestaurant.id,
    restaurant_name: cartView._rawRestaurant.name,
    total: cartView.total,
    eta_minutes: cartView.eta_minutes,
    address: user.address,
    items: itemsSnapshot,
    safety_receipt: confirmation.safetyReceipt,
    placed_at: now.toISOString(),
  };
}

export function memTrackOrder(
  user: PublicUser,
  orderId: string,
  CommerceError: ErrCtor,
  now: Date = new Date()
) {
  const store = getMemoryStore();
  const order = store.orders.get(orderId);
  if (!order || order.userId !== user.id) {
    throw new CommerceError(`Order ${orderId} not found.`, "NOT_FOUND", 404);
  }
  const restaurant = store.restaurantsById.get(order.restaurantId);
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

export function memCancelOrder(
  user: PublicUser,
  orderId: string,
  CommerceError: ErrCtor,
  now: Date = new Date()
) {
  const store = getMemoryStore();
  const order = store.orders.get(orderId);
  if (!order || order.userId !== user.id) {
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
  order.statusOverride = "CANCELLED";
  order.cancelledAt = now;
  return {
    order_id: order.id,
    status: "CANCELLED" as OrderStatus,
    cancelled_at: now.toISOString(),
    message: `Order ${order.id} has been cancelled.`,
  };
}

export function memListOrders(user: PublicUser, now: Date = new Date()) {
  return [...getMemoryStore().orders.values()]
    .filter((o) => o.userId === user.id)
    .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime())
    .slice(0, 20)
    .map((o) => {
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
