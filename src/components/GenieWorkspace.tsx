"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useCallback } from "react";
import {
  Bot,
  MapPin,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Wrench,
} from "lucide-react";
import type { Diet } from "@/db/schema";
import { useAuth } from "@/hooks/useAuth";
import { useCart } from "@/hooks/useCart";
import { useChat } from "@/hooks/useChat";
import { useOrder } from "@/hooks/useOrder";
import { ChatView } from "./chat/ChatView";
import { RestaurantBrowser } from "./explore/RestaurantBrowser";
import { CartSidebar } from "./cart/CartSidebar";
import type { RestaurantSummary, MenuDish } from "./explore/RestaurantBrowser";

const STARTER_PROMPTS = [
  "Order something spicy under ₹300, no peanuts",
  "Mujhe spicy veg food chahiye under 350",
  "something nice",
  "preview",
];

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGEN_OPTIONS = [
  "peanut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
  "tree_nut",
];
const CUISINES = [
  "All",
  "South Indian",
  "North Indian",
  "Biryani",
  "Chinese",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

export function GenieWorkspace() {
  // Auth hook
  const {
    token,
    user,
    authLoading,
    authError,
    startDemoSession,
    logout,
    loadProfileAndCart,
  } = useAuth();

  // Cart hook
  const {
    cart,
    setCart,
    updateCart,
    clearCart,
    addDish,
    updateQty,
    policyAlert,
    setPolicyAlert,
  } = useCart(token);

  // Chat hook
  const {
    messages,
    sending,
    pendingConfirmationId,
    requiresHighValue,
    sendMessage,
    setPendingConfirmationId,
    setRequiresHighValue,
  } = useChat(token);

  // Order hook
  const {
    activeOrder,
    setActiveOrder,
    subscribeOrderStream,
    cancelActiveOrder,
  } = useOrder(token);

  // Local UI state
  const [storageMode, setStorageMode] = useState<string>("checking...");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [city, setCity] = useState("Bengaluru");
  const [budget, setBudget] = useState(500);
  const [activeTab, setActiveTab] = useState<"chat" | "explore">("chat");
  const [agentMode, setAgentMode] = useState<string>("ready");
  const [listening, setListening] = useState(false);

  // Explore state
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [cuisineFilter, setCuisineFilter] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRestaurant, setSelectedRestaurant] =
    useState<RestaurantSummary | null>(null);
  const [menuDishes, setMenuDishes] = useState<MenuDish[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) =>
        setStorageMode(
          d.dbConfigured ? "Neon Postgres" : "Local Dataset (120×3,000)"
        )
      )
      .catch(() => setStorageMode("Offline"));
  }, []);

  useEffect(() => {
    if (token && activeTab === "explore") {
      void loadRestaurants(token, cuisineFilter, searchQuery);
    }
  }, [token, activeTab, cuisineFilter]);

  const loadRestaurants = useCallback(
    async (bearer: string, cuisine: string, query: string) => {
      const params = new URLSearchParams({ limit: "20" });
      if (cuisine !== "All") params.set("cuisine", cuisine);
      if (query.trim()) params.set("q", query.trim());
      const res = await fetch(`/api/restaurants?${params.toString()}`, {
        headers: { Authorization: `Bearer ${bearer}` },
      });
      if (res.ok) {
        const data = await res.json();
        setRestaurants(data.restaurants ?? []);
      }
    },
    []
  );

  const openRestaurantMenu = useCallback(
    async (r: RestaurantSummary | null) => {
      if (!token) return;
      setSelectedRestaurant(r);
      if (!r) return;
      setPolicyAlert(null);
      setMenuLoading(true);
      try {
        const res = await fetch(
          `/api/restaurants/${encodeURIComponent(r.id)}/menu?limit=25`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          const data = await res.json();
          setMenuDishes(data.dishes ?? []);
        }
      } finally {
        setMenuLoading(false);
      }
    },
    [token, setPolicyAlert]
  );

  const handleAddDish = useCallback(
    async (dishId: string) => {
      await addDish(dishId);
      // Cart is updated in the hook via setCart
      // We need to sync with local state for pendingConfirmationId
      setPendingConfirmationId(null);
      setRequiresHighValue(false);
    },
    [addDish, setPendingConfirmationId, setRequiresHighValue]
  );

  const handleSearch = useCallback(
    (query: string) => {
      setSearchQuery(query);
      if (token) {
        void loadRestaurants(token, cuisineFilter, query);
      }
    },
    [token, cuisineFilter, loadRestaurants]
  );

  const handleFilterCuisine = useCallback((cuisine: string) => {
    setCuisineFilter(cuisine);
  }, []);

  const handleClearCart = useCallback(async () => {
    await clearCart();
    setPendingConfirmationId(null);
    setRequiresHighValue(false);
  }, [clearCart, setPendingConfirmationId, setRequiresHighValue]);

  const handleUpdateQty = useCallback(
    async (dishId: string, qty: number) => {
      await updateQty(dishId, qty);
      setPendingConfirmationId(null);
      setRequiresHighValue(false);
    },
    [updateQty, setPendingConfirmationId, setRequiresHighValue]
  );

  const handleCancelOrder = useCallback(async () => {
    await cancelActiveOrder();
  }, [cancelActiveOrder]);

  const handleSendMessage = useCallback(
    async (text: string, opts?: { confirmOrder?: boolean }) => {
      await sendMessage(text, {
        confirmOrder: opts?.confirmOrder,
        onComplete: async (data) => {
          setAgentMode(
            data.mode === "safe_mode"
              ? "Safe Mode (rule-based)"
              : data.mode === "shortcut"
                ? "Fast Path (0 LLM)"
                : `${data.provider}`
          );

          setPendingConfirmationId(data.pendingConfirmationId ?? null);
          setRequiresHighValue(Boolean(data.requiresHighValueConfirmation));

          if (data.cart) {
            updateCart(data.cart);
          } else if (token) {
            await loadProfileAndCart(token);
          }

          if (data.placedOrder?.order_id) {
            subscribeOrderStream(data.placedOrder.order_id);
          }
        },
      });
    },
    [
      sendMessage,
      setAgentMode,
      setPendingConfirmationId,
      setRequiresHighValue,
      updateCart,
      loadProfileAndCart,
      token,
      subscribeOrderStream,
    ]
  );

  const startVoiceInput = useCallback((onTranscript?: (text: string) => void) => {
    const SR =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input is not supported in this browser (try Chrome/Edge).");
      return;
    }
    const recognition = new (SR as new () => {
      lang: string;
      onstart: () => void;
      onend: () => void;
      onresult: (e: {
        results: ArrayLike<ArrayLike<{ transcript: string }>>;
      }) => void;
      start: () => void;
    })();
    recognition.lang = "en-IN";
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript && onTranscript) {
        onTranscript(transcript);
      }
    };
    recognition.start();
  }, []);

  const toggleAllergen = useCallback((a: string) => {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  }, []);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 [background-image:radial-gradient(ellipse_at_top,rgba(16,185,129,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,0.06),transparent_45%)]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-neutral-950/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-neutral-950 shadow-lg shadow-emerald-500/20">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight">
                  Twiggy Genie
                </h1>
                <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 sm:inline">
                  {storageMode}
                </span>
              </div>
              <p className="text-[11px] text-neutral-400">
                MCP-powered food agent with deterministic Safety Receipts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <Link
              href="/attack-lab"
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-semibold text-amber-300 transition hover:bg-amber-500/20"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Attack Lab
            </Link>
            {user && (
              <>
                <span className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-neutral-200 md:inline-flex">
                  <MapPin className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="font-semibold uppercase text-emerald-300">
                    {user.diet}
                  </span>
                  <span className="text-neutral-500">·</span>
                  <span>{user.city}</span>
                  {user.allergens.length > 0 && (
                    <>
                      <span className="text-neutral-500">·</span>
                      <span className="text-rose-300">
                        no {user.allergens.join(", ")}
                      </span>
                    </>
                  )}
                </span>
                <button
                  onClick={logout}
                  className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-neutral-300 transition hover:bg-white/10"
                >
                  Switch
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {!token ? (
          /* Hero Launch Screen */
          <div className="grid min-h-[calc(100vh-120px)] items-center gap-10 py-6 lg:grid-cols-12">
            {/* Left Pitch */}
            <div className="space-y-6 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                India AI Open · Round 2 · Build
              </div>

              <h2 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
                The food agent that{" "}
                <span className="bg-gradient-to-r from-emerald-300 via-teal-300 to-amber-300 bg-clip-text text-transparent">
                  proves it is safe.
                </span>
              </h2>

              <p className="max-w-xl text-base leading-relaxed text-neutral-400">
                Order from any AI assistant over MCP. Every cart is checked by a
                single pure Policy Engine in code, generates a plain-English{" "}
                <strong className="text-neutral-200">Safety Receipt</strong>, and
                blocks allergen, diet, closed-restaurant, and prompt-injection
                traps automatically.
              </p>

              {/* Stats row */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: "Restaurants", value: "120", sub: "6 Indian cities" },
                  { label: "Dishes", value: "3,000", sub: "Veg, Egg, Jain" },
                  { label: "MCP Tools", value: "8", sub: "Streamable HTTP" },
                  { label: "Attack Traps", value: "8 / 8", sub: "Blocked in code" },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5"
                  >
                    <div className="text-xl font-bold text-white">
                      {stat.value}
                    </div>
                    <div className="text-xs font-medium text-neutral-300">
                      {stat.label}
                    </div>
                    <div className="text-[10px] text-neutral-500">{stat.sub}</div>
                  </div>
                ))}
              </div>

              {/* 3 Feature cards */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-white/10 bg-neutral-900/50 p-3.5">
                  <ShieldCheck className="mb-2 h-5 w-5 text-emerald-400" />
                  <div className="text-xs font-semibold text-white">
                    Safety Receipt
                  </div>
                  <p className="mt-1 text-[11px] text-neutral-400">
                    Plain-English verification for diet, allergens, budget, ETA
                    &amp; IST open hours.
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-neutral-900/50 p-3.5">
                  <Wrench className="mb-2 h-5 w-5 text-sky-400" />
                  <div className="text-xs font-semibold text-white">
                    Exact /mcp Contract
                  </div>
                  <p className="mt-1 text-[11px] text-neutral-400">
                    Stateless Bearer-authed MCP server ready for Claude, Cursor,
                    &amp; Inspector.
                  </p>
                </div>
                <Link
                  href="/attack-lab"
                  className="group rounded-2xl border border-amber-500/25 bg-amber-950/15 p-3.5 transition hover:border-amber-500/50"
                >
                  <ShieldAlert className="mb-2 h-5 w-5 text-amber-400" />
                  <div className="text-xs font-semibold text-amber-200 group-hover:text-amber-100">
                    Open Attack Lab →
                  </div>
                  <p className="mt-1 text-[11px] text-neutral-400">
                    Fire 8 one-click traps against our Policy Engine and inspect
                    the block proof.
                  </p>
                </Link>
              </div>
            </div>

            {/* Right Profile Card */}
            <div className="lg:col-span-5">
              <div className="rounded-3xl border border-white/10 bg-neutral-900/80 p-6 shadow-2xl shadow-black/50 backdrop-blur-xl">
                <h3 className="text-lg font-bold text-white">
                  Start your verified session
                </h3>
                <p className="mt-1 text-xs text-neutral-400">
                  Calls{" "}
                  <code className="rounded bg-neutral-800 px-1.5 py-0.5 text-emerald-300">
                    POST /api/eval/token
                  </code>{" "}
                  to create an isolated user bound to a SHA-256 hashed Bearer
                  token.
                </p>

                <div className="mt-5 space-y-4">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                      Diet preference
                    </label>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {(["veg", "jain", "eggetarian", "nonveg"] as Diet[]).map(
                        (d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setDiet(d)}
                            className={`rounded-xl border px-2 py-2.5 text-xs font-semibold capitalize transition ${
                              diet === d
                                ? "border-emerald-400 bg-emerald-500/20 text-emerald-200 shadow-sm shadow-emerald-500/20"
                                : "border-white/10 bg-neutral-950/80 text-neutral-400 hover:border-white/20 hover:text-neutral-200"
                            }`}
                          >
                            {d}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                      Blocked allergens
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGEN_OPTIONS.map((a) => {
                        const active = allergens.includes(a);
                        return (
                          <button
                            key={a}
                            type="button"
                            onClick={() => toggleAllergen(a)}
                            className={`rounded-full border px-3 py-1 text-xs font-medium capitalize transition ${
                              active
                                ? "border-rose-400/70 bg-rose-500/20 text-rose-200"
                                : "border-white/10 bg-neutral-950/80 text-neutral-400 hover:text-neutral-200"
                            }`}
                          >
                            {active ? `✕ ${a.replace("_", " ")}` : a.replace("_", " ")}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                        City
                      </label>
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="w-full rounded-xl border border-white/10 bg-neutral-950 px-3 py-2.5 text-sm text-neutral-100 focus:border-emerald-400 focus:outline-none"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                        Default budget (₹)
                      </label>
                      <input
                        type="number"
                        min={50}
                        max={50000}
                        value={budget}
                        onChange={(e) => setBudget(Number(e.target.value))}
                        className="w-full rounded-xl border border-white/10 bg-neutral-950 px-3 py-2.5 text-sm text-neutral-100 focus:border-emerald-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  {authError && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs text-rose-200">
                      {authError}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => startDemoSession(diet, allergens, city, budget)}
                    disabled={authLoading}
                    className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 py-3 text-sm font-bold text-neutral-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 disabled:opacity-50"
                  >
                    {authLoading
                      ? "Creating isolated session..."
                      : "Launch Genie Dashboard →"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Authenticated Dashboard */
          <div className="grid gap-5 lg:h-[calc(100vh-116px)] lg:grid-cols-12 lg:overflow-hidden">
            {/* Main Left Column (Chat OR Browse Menu) */}
            <section className="flex h-[calc(100vh-116px)] min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-neutral-900/60 backdrop-blur lg:col-span-8">
              {/* View Switcher Bar */}
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-neutral-950 p-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab("chat")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      activeTab === "chat"
                        ? "bg-emerald-500 text-neutral-950"
                        : "text-neutral-400 hover:text-neutral-100"
                    }`}
                  >
                    <Bot className="h-3.5 w-3.5" />
                    Genie Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("explore")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      activeTab === "explore"
                        ? "bg-emerald-500 text-neutral-950"
                        : "text-neutral-400 hover:text-neutral-100"
                    }`}
                  >
                    <Store className="h-3.5 w-3.5" />
                    Browse Menu
                  </button>
                </div>

                <span className="rounded-full border border-white/10 bg-neutral-950 px-2.5 py-1 text-[10px] font-medium text-neutral-400">
                  {agentMode === "ready" ? "MCP Connected" : `Mode: ${agentMode}`}
                </span>
              </div>

              {activeTab === "chat" ? (
                <ChatView
                  messages={messages}
                  sending={sending}
                  sendMessage={handleSendMessage}
                  startVoiceInput={startVoiceInput}
                  listening={listening}
                />
              ) : (
                <RestaurantBrowser
                  restaurants={restaurants}
                  menuDishes={menuDishes}
                  selectedRestaurant={selectedRestaurant}
                  onSelectRestaurant={openRestaurantMenu}
                  onAddDish={handleAddDish}
                  onSearch={handleSearch}
                  onFilterCuisine={handleFilterCuisine}
                  policyAlert={policyAlert}
                  menuLoading={menuLoading}
                />
              )}
            </section>

            {/* Right Sticky Sidebar: Live Cart + Safety Receipt + SSE Tracker */}
            <CartSidebar
              cart={cart}
              activeOrder={activeOrder}
              pendingConfirmationId={pendingConfirmationId}
              requiresHighValue={requiresHighValue}
              sending={sending}
              onClearCart={handleClearCart}
              onUpdateQty={handleUpdateQty}
              onSendMessage={handleSendMessage}
              onCancelOrder={handleCancelOrder}
            />
          </div>
        )}
      </main>
    </div>
  );
}