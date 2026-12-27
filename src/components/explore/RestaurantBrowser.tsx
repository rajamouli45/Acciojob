import { Flame, Leaf, Search, Star } from "lucide-react";
import { useState } from "react";

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  open_hours_ist: string;
  is_open: boolean;
  is_open_now: boolean;
  distance_km: number;
  travel_minutes: number;
}

export interface MenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  blocked_reason?: string;
}

interface Props {
  restaurants: RestaurantSummary[];
  menuDishes: MenuDish[];
  selectedRestaurant: RestaurantSummary | null;
  onSelectRestaurant: (r: RestaurantSummary | null) => void;
  onAddDish: (id: string) => void;
  onSearch: (q: string) => void;
  onFilterCuisine: (c: string) => void;
  policyAlert: any;
  menuLoading: boolean;
}

export function RestaurantBrowser({
  restaurants,
  menuDishes,
  selectedRestaurant,
  onSelectRestaurant,
  onAddDish,
  onSearch,
  onFilterCuisine,
  policyAlert,
  menuLoading,
}: Props) {
  const [safeOnly, setSafeOnly] = useState(false);
  const displayedDishes = safeOnly ? menuDishes.filter((d) => d.safe_for_user) : menuDishes;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="space-y-2.5 border-b border-white/10 p-3.5">
        <div className="flex gap-2">
          {selectedRestaurant && (
            <button type="button" onClick={() => onSelectRestaurant(null)} className="rounded-xl border border-white/10 bg-neutral-950 px-3 py-2 text-xs font-semibold text-neutral-300 hover:bg-neutral-800">← Back</button>
          )}
          {!selectedRestaurant ? (
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-neutral-500" />
              <input onChange={(e) => onSearch(e.target.value)} placeholder="Search restaurants..." className="w-full rounded-xl border border-white/10 bg-neutral-950 py-2 pl-9 pr-3 text-xs text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-400 focus:outline-none" />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-between px-1">
              <div>
                <div className="text-sm font-bold text-white">{selectedRestaurant.name}</div>
                <div className="text-[11px] text-neutral-400">{selectedRestaurant.cuisine} · {selectedRestaurant.open_hours_ist} IST</div>
              </div>
              <button type="button" onClick={() => setSafeOnly((s) => !s)} className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${safeOnly ? "border-emerald-400 bg-emerald-500/20 text-emerald-200" : "border-white/10 bg-neutral-950 text-neutral-400"}`}>
                {safeOnly ? "Showing Safe Only" : "Show All"}
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3.5">
        {!selectedRestaurant ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {restaurants.map((r) => (
              <button key={r.id} type="button" onClick={() => onSelectRestaurant(r)} className="flex flex-col justify-between rounded-2xl border border-white/10 bg-neutral-950/80 p-4 text-left transition hover:border-emerald-500/40 hover:bg-neutral-900">
                <div className="text-sm font-bold text-white">{r.name}</div>
                <div className="mt-3 flex items-center gap-3 text-[11px] text-neutral-400">
                  <span className="inline-flex items-center gap-1 text-amber-300"><Star className="h-3 w-3 fill-amber-300" />{r.rating}</span>
                  <span>{r.distance_km} km</span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-2.5">
            {displayedDishes.map((d) => (
              <div key={d.id} className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 ${d.safe_for_user ? "border-white/10 bg-neutral-950/80" : "border-rose-500/25 bg-rose-950/15"}`}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white">{d.name}</div>
                  <div className="flex items-center gap-2 text-[11px] text-neutral-400">
                    <span>₹{d.price}</span>
                    <span className="inline-flex items-center gap-0.5 text-orange-300"><Flame className="h-3 w-3" />{d.spice_level}/5</span>
                  </div>
                </div>
                <button type="button" onClick={() => onAddDish(d.id)} className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${d.safe_for_user ? "bg-emerald-500 text-neutral-950" : "border border-rose-500/40 text-rose-300"}`}>
                  + Add
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
