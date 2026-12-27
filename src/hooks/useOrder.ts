import { useCallback, useRef, useState } from "react";

export interface TrackedOrder {
  order_id: string;
  restaurant_name: string;
  status: string;
  total: number;
  eta_minutes: number;
  can_cancel: boolean;
  timeline: Array<{
    status: string;
    label: string;
    reached: boolean;
    timestamp: string | null;
  }>;
}

export function useOrder(token: string | null) {
  const [activeOrder, setActiveOrder] = useState<TrackedOrder | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const subscribeOrderStream = useCallback(
    (orderId: string) => {
      if (!token) return;
      eventSourceRef.current?.close();
      const es = new EventSource(
        `/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token)}`
      );
      eventSourceRef.current = es;
      es.addEventListener("status", (evt) => {
        try {
          setActiveOrder(JSON.parse((evt as MessageEvent).data));
        } catch {}
      });
      es.addEventListener("done", () => es.close());
      es.onerror = () => es.close();
    },
    [token]
  );

  const cancelActiveOrder = useCallback(async () => {
    if (!token || !activeOrder) return;
    const res = await fetch(`/api/orders/${activeOrder.order_id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setActiveOrder((prev) =>
        prev ? { ...prev, status: "CANCELLED", can_cancel: false } : null
      );
    }
  }, [token, activeOrder]);

  return { activeOrder, setActiveOrder, subscribeOrderStream, cancelActiveOrder };
}
