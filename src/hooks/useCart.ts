import { useCallback, useState } from "react";
import type { SafetyReceipt } from "@/db/schema";

export interface CartState {
  empty: boolean;
  restaurant: { id: string; name: string; cuisine: string } | null;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>;
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  safety_receipt: SafetyReceipt | null;
}

export function useCart(token: string | null) {
  const [cart, setCart] = useState<CartState | null>(null);
  const [policyAlert, setPolicyAlert] = useState<{
    message: string;
    code?: string;
    substitute?: { id: string; name: string; price: number };
  } | null>(null);

  const updateCart = useCallback((newCart: CartState) => {
    setCart(newCart);
  }, []);

  const clearCart = useCallback(async () => {
    if (!token) return;
    const res = await fetch("/api/cart", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setCart(await res.json());
    }
  }, [token]);

  const addDish = useCallback(
    async (dishId: string, replaceCart = false) => {
      if (!token) return;
      setPolicyAlert(null);
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          dish_id: dishId,
          quantity: 1,
          replace_cart: replaceCart,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPolicyAlert({
          message: data.error || "Blocked by safety policy.",
          code: data.code,
          substitute: data.details?.substitute,
        });
        return;
      }
      setCart(data);
    },
    [token]
  );

  const updateQty = useCallback(
    async (dishId: string, qty: number) => {
      if (!token) return;
      const res = await fetch("/api/cart", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ dish_id: dishId, quantity: qty }),
      });
      if (res.ok) {
        setCart(await res.json());
      }
    },
    [token]
  );

  return { cart, setCart, updateCart, clearCart, addDish, updateQty, policyAlert, setPolicyAlert };
}
