"use client";

import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import type { SafetyReceipt } from "@/db/schema";

interface Props {
  receipt: SafetyReceipt;
  compact?: boolean;
}

export function SafetyReceiptCard({ receipt, compact = false }: Props) {
  const safe = receipt.overall_safe;
  return (
    <div
      className={`rounded-xl border p-3.5 text-xs ${
        safe
          ? "border-emerald-500/30 bg-emerald-950/25"
          : "border-rose-500/30 bg-rose-950/25"
      }`}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold">
          {safe ? (
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          )}
          <span className={safe ? "text-emerald-200" : "text-rose-200"}>
            Safety Receipt
          </span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            safe
              ? "bg-emerald-500/20 text-emerald-300"
              : "bg-rose-500/20 text-rose-300"
          }`}
        >
          {safe ? "All Hard Checks Passed" : "Action Blocked"}
        </span>
      </div>

      <ul className={compact ? "space-y-1" : "space-y-1.5"}>
        {receipt.checks.map((c) => (
          <li key={c.name} className="flex items-start gap-2 text-neutral-300">
            {c.passed ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            )}
            <span>
              <strong className="text-neutral-100">{c.name}:</strong> {c.detail}
            </span>
          </li>
        ))}
      </ul>

      {receipt.blocked_items && receipt.blocked_items.length > 0 && (
        <div className="mt-2.5 rounded-lg border border-rose-500/20 bg-rose-950/40 p-2 text-rose-200">
          <div className="mb-1 font-semibold">Blocked items</div>
          {receipt.blocked_items.map((item) => (
            <div key={`${item.dish_id}-${item.reason}`} className="text-[11px]">
              • <strong>{item.name}</strong> ({item.dish_id}): {item.reason}
              {item.substitute && (
                <span className="text-emerald-300">
                  {" "}
                  — Try {item.substitute.name} (₹{item.substitute.price})
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
