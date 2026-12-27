import {
  pgTable,
  text,
  integer,
  boolean,
  doublePrecision,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";

export interface SafetyCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface SafetyReceipt {
  overall_safe: boolean;
  checks: SafetyCheck[];
  blocked_items?: Array<{
    dish_id: string;
    name: string;
    reason: string;
    substitute?: { id: string; name: string; price: number };
  }>;
  assumptions?: string[];
  generated_at: string;
}

export interface OrderItemSnapshot {
  dish_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    diet: text("diet").$type<Diet>().notNull().default("veg"),
    allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
    city: text("city").notNull().default("Bengaluru"),
    address: text("address").notNull().default("Indiranagar, Bengaluru"),
    lat: doublePrecision("lat").notNull().default(12.9716),
    lng: doublePrecision("lng").notNull().default(77.5946),
    defaultBudget: integer("default_budget").notNull().default(500),
    isEvalUser: boolean("is_eval_user").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("users_email_idx").on(t.email)]
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)]
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // R001..R120
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(), // Raw dataset text; never pass verbatim to LLM
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(), // e.g. "10:00-23:00" or "18:00-02:00" (IST)
    isOpen: boolean("is_open").notNull().default(true),
    priceBand: integer("price_band").notNull().default(2),
  },
  (t) => [
    index("restaurants_city_idx").on(t.city),
    index("restaurants_cuisine_idx").on(t.cuisine),
  ]
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // D0001..D3000
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: text("veg_type").$type<VegType>().notNull(),
    jainFriendly: boolean("jain_friendly").notNull().default(false),
    spiceLevel: integer("spice_level").notNull().default(2),
    allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_idx").on(t.restaurantId),
    index("dishes_veg_type_idx").on(t.vegType),
    index("dishes_price_idx").on(t.price),
  ]
);

export const carts = pgTable("carts", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    id: text("id").primaryKey(),
    cartId: text("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(1),
  },
  (t) => [uniqueIndex("cart_items_cart_dish_uidx").on(t.cartId, t.dishId)]
);

export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: text("id").primaryKey(), // confirmation_id returned by preview_order
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    cartHash: text("cart_hash").notNull(),
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull().default(0),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    highValueRequired: boolean("high_value_required").notNull().default(false),
    highValueConfirmed: boolean("high_value_confirmed").notNull().default(false),
    safetyReceipt: jsonb("safety_receipt").$type<SafetyReceipt>().notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("confirmations_user_idx").on(t.userId)]
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    confirmationId: text("confirmation_id")
      .notNull()
      .unique()
      .references(() => orderConfirmations.id),
    statusOverride: text("status_override"), // "CANCELLED" when cancelled; else computed from placedAt
    subtotal: integer("subtotal").notNull(),
    deliveryFee: integer("delivery_fee").notNull().default(0),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    address: text("address").notNull(),
    itemsSnapshot: jsonb("items_snapshot")
      .$type<OrderItemSnapshot[]>()
      .notNull(),
    safetyReceipt: jsonb("safety_receipt").$type<SafetyReceipt>().notNull(),
    placedAt: timestamp("placed_at").defaultNow().notNull(),
    cancelledAt: timestamp("cancelled_at"),
  },
  (t) => [index("orders_user_idx").on(t.userId)]
);
