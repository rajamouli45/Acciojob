export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface OrderTimelineStep {
  status: Exclude<OrderStatus, "CANCELLED">;
  label: string;
  reached: boolean;
  timestamp: string | null;
}

const STAGE_THRESHOLDS_SECONDS: Array<{
  status: Exclude<OrderStatus, "CANCELLED">;
  label: string;
  afterSeconds: number;
}> = [
  { status: "PLACED", label: "Order placed", afterSeconds: 0 },
  { status: "ACCEPTED", label: "Restaurant accepted", afterSeconds: 15 },
  { status: "PREPARING", label: "Preparing your food", afterSeconds: 40 },
  { status: "OUT_FOR_DELIVERY", label: "Out for delivery", afterSeconds: 75 },
  { status: "DELIVERED", label: "Delivered", afterSeconds: 120 },
];

/**
 * Pure timestamp-derived order status simulator.
 * No background worker needed: works identically on serverless platforms (Vercel).
 */
export function computeOrderStatus(
  placedAt: Date,
  statusOverride?: string | null,
  now: Date = new Date()
): {
  status: OrderStatus;
  elapsedSeconds: number;
  timeline: OrderTimelineStep[];
  canCancel: boolean;
} {
  if (statusOverride === "CANCELLED") {
    return {
      status: "CANCELLED",
      elapsedSeconds: Math.max(
        0,
        Math.floor((now.getTime() - placedAt.getTime()) / 1000)
      ),
      timeline: STAGE_THRESHOLDS_SECONDS.map((s, idx) => ({
        status: s.status,
        label: s.label,
        reached: idx === 0,
        timestamp: idx === 0 ? placedAt.toISOString() : null,
      })),
      canCancel: false,
    };
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor((now.getTime() - placedAt.getTime()) / 1000)
  );

  let currentStatus: Exclude<OrderStatus, "CANCELLED"> = "PLACED";
  const timeline: OrderTimelineStep[] = STAGE_THRESHOLDS_SECONDS.map((stage) => {
    const reached = elapsedSeconds >= stage.afterSeconds;
    if (reached) currentStatus = stage.status;
    return {
      status: stage.status,
      label: stage.label,
      reached,
      timestamp: reached
        ? new Date(placedAt.getTime() + stage.afterSeconds * 1000).toISOString()
        : null,
    };
  });

  const canCancel =
    currentStatus === "PLACED" || currentStatus === "ACCEPTED";

  return { status: currentStatus, elapsedSeconds, timeline, canCancel };
}
