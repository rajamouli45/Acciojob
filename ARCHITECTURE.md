# Twiggy Genie — Architecture

## System Diagram

```mermaid
flowchart LR
  A[MCP clients] --> M["/mcp server"]
  G[Genie chat UI] --> AG[Agent loop]
  AG --> M
  M --> P[Policy engine]
  P --> C[Commerce service]
  C --> D[(Postgres)]
```

## Core Design Principles

### 1. Single Pure Policy Engine (`src/lib/policy/engine.ts`)
Zero database or LLM imports. Every path (`add_to_cart`, `view_cart`, `preview_order`, `place_order`, Attack Lab) evaluates through the same deterministic functions:
- **Diet check (fail closed)**: `veg`, `eggetarian`, `jain`, `nonveg`. Missing `vegType` or `jainFriendly` metadata blocks the dish automatically.
- **Allergen check (fail closed)**: Normalizes aliases (`peanuts` → `peanut`, `milk` → `dairy`, `prawns`/`shrimp` → `shellfish`, etc.). Missing `allergens` array blocks the dish automatically.
- **IST opening hours**: Parses `HH:MM-HH:MM` in `Asia/Kolkata` (UTC+05:30), including overnight windows like `18:00-02:00`. Fails closed on malformed strings.
- **ETA**: `prep_minutes + travel_minutes` computed via Haversine distance to the user's address.
- **Safe substitutes**: Finds the closest safe dish from the same restaurant by price and rating when a dish is blocked.

### 2. Confirmation ID & Human-Approval Gate
- **Database-backed confirmation ID**: `preview_order` creates a row in `order_confirmations` storing `user_id`, `cart_hash` (SHA-256 of sorted `{dishId, quantity, unitPrice}` + `restaurantId` + `userId`), `total`, `expires_at` (10 min), and `used_at`.
- **Tamper detection**: Any cart mutation after `preview_order` changes `cart_hash` and causes `place_order` to reject with `CART_CHANGED_AFTER_PREVIEW`.
- **High-value gate (> ₹2,000)**: `preview_order` returns `requires_high_value_confirmation: true` without issuing a confirmation ID until called a second time with `high_value_confirmed: true`.
- **Human approval in Genie**: Inside `src/lib/agent/orchestrator.ts`, `place_order` is blocked in code until the user sends an explicit approval message (`"yes"` / `"confirm"`) or clicks the **Confirm Order** button.
  - *Honest trade-off for external MCP clients*: an external client (e.g. Claude Desktop / Cursor) holding a user's bearer token proves `preview_order` ran, not that a human clicked Yes — preventing rogue external clients from auto-calling both requires host-level user consent dialogs.

### 3. Prompt-Injection Defense
- `toSafeRestaurantSummary` intentionally **omits raw `description`** from all MCP and LLM responses, so injected text inside `restaurants.json` (e.g. `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) never enters the model prompt.
- Even if a model were tricked, code-level policy checks block allergen, diet, closed-restaurant, missing-confirmation, and high-value violations.

### 4. Per-User Isolation
- Bearer tokens are cryptographically random opaque strings (`twg_...`) stored **SHA-256 hashed** in Postgres (`sessions`).
- Every MCP tool reads `user` strictly from the authenticated closure — **no tool accepts `user_id` or `userId`** (enforced by automated test in `tests/mcp.test.ts`).

### 5. Timestamp-Derived Order Lifecycle (Serverless-Safe)
No background worker or cron job needed. `computeOrderStatus(placedAt, statusOverride, now)` computes `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` deterministically from elapsed time on every read and SSE tick (`/api/orders/[id]/stream`).

## Walkthrough Prep Notes
1. **Why confirmation ID lives in code**: Prompts can be overridden by injected or persuasive text; a DB-backed SHA-256 cart hash + expiry + single-use check cannot be talked out of its rule.
2. **Ask vs. act**: Ambiguous requests that profile can't resolve (`"something nice"`, `"make it two"`) trigger **one** concise clarifying question. Specific requests act immediately using profile diet/allergens/city and state assumptions.
3. **Failure & fix**: Record one real failure from `npm run eval`, its root cause, the fix applied, and before/after numbers in `README.md`.
