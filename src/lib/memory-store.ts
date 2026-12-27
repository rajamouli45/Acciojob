import fs from "node:fs";
import path from "node:path";
import type {
  Diet,
  OrderItemSnapshot,
  SafetyReceipt,
  VegType,
} from "@/db/schema";

export interface MemoryUser {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  defaultBudget: number;
  isEvalUser: boolean;
  createdAt: Date;
}

export interface MemorySession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface MemoryRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface MemoryDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface MemoryCart {
  id: string;
  userId: string;
  restaurantId: string | null;
  items: Array<{ dishId: string; quantity: number }>;
  updatedAt: Date;
}

export interface MemoryConfirmation {
  id: string;
  userId: string;
  restaurantId: string;
  cartHash: string;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  highValueRequired: boolean;
  highValueConfirmed: boolean;
  safetyReceipt: SafetyReceipt;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface MemoryOrder {
  id: string;
  userId: string;
  restaurantId: string;
  confirmationId: string;
  statusOverride: string | null;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  address: string;
  itemsSnapshot: OrderItemSnapshot[];
  safetyReceipt: SafetyReceipt;
  placedAt: Date;
  cancelledAt: Date | null;
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

interface StoreState {
  restaurants: MemoryRestaurant[];
  dishes: MemoryDish[];
  restaurantsById: Map<string, MemoryRestaurant>;
  dishesById: Map<string, MemoryDish>;
  dishesByRestaurant: Map<string, MemoryDish[]>;
  users: Map<string, MemoryUser>;
  usersByEmail: Map<string, MemoryUser>;
  sessionsByHash: Map<string, MemorySession>;
  cartsByUser: Map<string, MemoryCart>;
  confirmations: Map<string, MemoryConfirmation>;
  orders: Map<string, MemoryOrder>;
}

const globalForStore = globalThis as unknown as {
  __twiggyMemoryStore?: StoreState;
};

export function isDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function loadDataset(): Pick<
  StoreState,
  "restaurants" | "dishes" | "restaurantsById" | "dishesById" | "dishesByRestaurant"
> {
  const baseDir = path.join(process.cwd(), "data", "raw", "twiggy_genie_v1");
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(baseDir, "restaurants.json"), "utf8")
  );
  const rawDishes: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(baseDir, "dishes.json"), "utf8")
  );

  const restaurants: MemoryRestaurant[] = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const dishes: MemoryDish[] = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  const restaurantsById = new Map(restaurants.map((r) => [r.id, r]));
  const dishesById = new Map(dishes.map((d) => [d.id, d]));
  const dishesByRestaurant = new Map<string, MemoryDish[]>();
  for (const dish of dishes) {
    const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  return { restaurants, dishes, restaurantsById, dishesById, dishesByRestaurant };
}

export function getMemoryStore(): StoreState {
  if (!globalForStore.__twiggyMemoryStore) {
    const dataset = loadDataset();
    globalForStore.__twiggyMemoryStore = {
      ...dataset,
      users: new Map(),
      usersByEmail: new Map(),
      sessionsByHash: new Map(),
      cartsByUser: new Map(),
      confirmations: new Map(),
      orders: new Map(),
    };
  }
  return globalForStore.__twiggyMemoryStore;
}
