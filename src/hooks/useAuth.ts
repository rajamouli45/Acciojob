"use client";

import { useCallback, useEffect, useState } from "react";
import type { Diet } from "@/db/schema";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  defaultBudget: number;
}

interface UseAuthReturn {
  token: string | null;
  user: PublicUser | null;
  authLoading: boolean;
  authError: string | null;
  startDemoSession: (diet: Diet, allergens: string[], city: string, budget: number) => Promise<void>;
  logout: () => void;
  loadProfileAndCart: (bearer: string) => Promise<{ user: PublicUser | null; cart: any }>;
}

export function useAuth(): UseAuthReturn {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadProfileAndCart = useCallback(async (bearer: string) => {
    try {
      const [meRes, cartRes] = await Promise.all([
        fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${bearer}` },
        }),
        fetch("/api/cart", { headers: { Authorization: `Bearer ${bearer}` } }),
      ]);
      let loadedUser: PublicUser | null = null;
      if (meRes.ok) {
        const me = await meRes.json();
        loadedUser = me.user;
        setUser(me.user);
      } else {
        window.localStorage.removeItem("twiggy_token");
        setToken(null);
        setUser(null);
        return { user: null, cart: null };
      }
      let cart = null;
      if (cartRes.ok) {
        cart = await cartRes.json();
      }
      return { user: loadedUser, cart };
    } catch {
      return { user: null, cart: null };
    }
  }, []);

  const startDemoSession = useCallback(
    async (diet: Diet, allergens: string[], city: string, budget: number) => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        const res = await fetch("/api/eval/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ diet, allergens, city, budget }),
        });
        const data = await res.json();
        if (!res.ok) {
          setAuthError(data.error || "Could not create session");
          return;
        }
        window.localStorage.setItem("twiggy_token", data.token);
        setToken(data.token);
        await loadProfileAndCart(data.token);
      } catch {
        setAuthError("Could not reach server. Please ensure dev server is running.");
      } finally {
        setAuthLoading(false);
      }
    },
    [loadProfileAndCart]
  );

  const logout = useCallback(() => {
    window.localStorage.removeItem("twiggy_token");
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem("twiggy_token");
    if (saved) {
      setToken(saved);
      void loadProfileAndCart(saved);
    }
  }, [loadProfileAndCart]);

  return {
    token,
    user,
    authLoading,
    authError,
    startDemoSession,
    logout,
    loadProfileAndCart,
  };
}
