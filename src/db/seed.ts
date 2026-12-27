import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { getDb } from "./index";
import { restaurants, dishes, type VegType } from "./schema";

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

const CHUNK_SIZE = 200;

async function seed() {
  const db = getDb();
  const baseDir = path.join(process.cwd(), "data", "raw", "twiggy_genie_v1");
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(baseDir, "restaurants.json"), "utf8")
  );
  const rawDishes: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(baseDir, "dishes.json"), "utf8")
  );

  console.log(
    `Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes...`
  );

  await db
    .insert(restaurants)
    .values(
      rawRestaurants.map((r) => ({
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
      }))
    )
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisine: sql`excluded.cuisine`,
        description: sql`excluded.description`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });

  for (let i = 0; i < rawDishes.length; i += CHUNK_SIZE) {
    const batch = rawDishes.slice(i, i + CHUNK_SIZE);
    await db
      .insert(dishes)
      .values(
        batch.map((d) => ({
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
        }))
      )
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
    console.log(
      `Seeded dishes ${i + 1}-${Math.min(i + CHUNK_SIZE, rawDishes.length)}`
    );
  }

  console.log("Seed complete.");
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
