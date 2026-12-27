import { ShoppingCart, Trash2, Minus, Plus, Clock, CheckCircle2, XCircle } from "lucide-react";
import { CartState } from "@/hooks/useCart";
import { SafetyReceiptCard } from "../SafetyReceiptCard";
import { TrackedOrder } from "@/hooks/useOrder";

interface Props {
  cart: CartState | null;
  activeOrder: TrackedOrder | null;
  pendingConfirmationId: string | null;
  requiresHighValue: boolean;
  sending: boolean;
  onClearCart: () => void;
  onUpdateQty: (id: string, qty: number) => void;
  onSendMessage: (text: string, opts?: any) => void;
  onCancelOrder: () => void;
}

export function CartSidebar({ cart, activeOrder, pendingConfirmationId, requiresHighValue, sending, onClearCart, onUpdateQty, onSendMessage, onCancelOrder }: Props) {
  const progressPct = activeOrder ? Math.round((activeOrder.timeline.filter((s) => s.reached).length / Math.max(1, activeOrder.timeline.length)) * 100) : 0;

  return (
    <aside className="space-y-4 lg:col-span-4">
      <div className="rounded-2xl border border-white/10 bg-neutral-900/60 p-4 backdrop-blur">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-white"><ShoppingCart className="h-4 w-4 text-emerald-400" /><span>Live Cart</span></div>
          {cart && !cart.empty && (
            <button type="button" onClick={onClearCart} className="inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" />Clear</button>
          )}
        </div>
        {!cart || cart.empty ? (
          <div className="py-8 text-center text-xs text-neutral-400 border border-dashed border-white/10 rounded-xl">Cart is empty</div>
        ) : (
          <div className="space-y-3">
            {cart.items.map((item) => (
              <div key={item.dish_id} className="flex items-center justify-between text-xs">
                <span className="truncate">{item.name}</span>
                <div className="flex items-center gap-2">
                  <button onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)} className="p-1"><Minus className="h-3 w-3" /></button>
                  <span className="w-4 text-center">{item.quantity}</span>
                  <button onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)} className="p-1"><Plus className="h-3 w-3" /></button>
                </div>
              </div>
            ))}
            {cart.safety_receipt && <SafetyReceiptCard receipt={cart.safety_receipt} compact />}
            {pendingConfirmationId ? (
              <button onClick={() => onSendMessage("Confirm order", { confirmOrder: true })} className="w-full rounded-xl bg-emerald-500 py-2 text-xs font-bold text-neutral-950">Confirm & Place</button>
            ) : (
              <button onClick={() => onSendMessage("preview")} className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2 text-xs font-bold text-emerald-200">Preview Order</button>
            )}
          </div>
        )}
      </div>
      {activeOrder && (
        <div className="rounded-2xl border border-emerald-500/30 bg-neutral-900/70 p-4 text-xs">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-white"><Clock className="h-4 w-4 text-emerald-400" /><span>Tracker</span></div>
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">{activeOrder.status}</span>
          </div>
          <div className="mb-3 h-1.5 w-full bg-neutral-800 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progressPct}%` }} />
          </div>
          <ul className="space-y-1.5">
            {activeOrder.timeline.map((step) => (
              <li key={step.status} className="flex items-center gap-2 text-neutral-400">
                {step.reached ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> : <XCircle className="h-3.5 w-3.5" />}
                {step.label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
