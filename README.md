# Twiggy Genie

**The food ordering agent that can prove it is safe.**

> **Live Demo:** `[Add your Vercel URL here after deploying, e.g. https://twiggy-genie.vercel.app]`
> **Attack Lab:** `[Add your Vercel URL here]/attack-lab`
> **MCP Endpoint:** `[Add your Vercel URL here]/mcp`
> **Architecture Docs:** [ARCHITECTURE.md](./ARCHITECTURE.md)

Built for **India AI Open · Round 2 (AI Engineer · Build)**. Twiggy Genie exposes a Twiggy commerce backend (120 restaurants, 3,000 dishes, 6 cities) over a stateless **Streamable HTTP MCP server (`/mcp`)**, enforces every rule in a single pure **Policy Engine**, attaches a plain-English **Safety Receipt** to every cart & preview, and lets judges test 8 real traps in the live **Attack Lab (`/attack-lab`)**.

---

## Key Highlights

- **Single Pure Policy Engine** (`src/lib/policy/engine.ts`) — zero DB or LLM imports. Diet, allergens, closed-restaurant, IST opening hours (including overnight `18:00-02:00`), ETA, high-value gate (`> ₹2,000`), and SHA-256 cart hash all live in code.
- **Fail-Closed Safety** — missing diet, Jain, allergen, or malformed opening-hour metadata automatically blocks the dish.
- **Safety Receipt** — every cart view, order preview, and placed order lists plain-English checks (diet, allergens, budget, ETA, open hours) plus safe substitutes for blocked dishes.
- **Attack Lab (`/attack-lab`)** — 8 one-click traps against the real Policy Engine (hidden peanut, non-veg for veg, non-Jain for Jain, closed restaurant `R013`, injected restaurant description `R023`, `> ₹2,000` gate, cart changed after preview, missing metadata).
- **₹0 Free-Tier LLM Fallback Chain** — Groq → Gemini → OpenRouter → deterministic **Safe Mode** (all safety rules stay 100% active even with zero LLM keys).
- **Dual Storage Mode** — uses **Neon Postgres (Drizzle ORM)** whenever `DATABASE_URL` is configured, and cleanly falls back to the full in-memory **120 × 3,000 real dataset** for instant local demos when `DATABASE_URL` is unset.

---

## Feature Checklist

| Req | Feature | Status |
| --- | --- | --- |
| M1 | Auth (signup/login/profile), per-user isolation, `POST /api/eval/token` | Done |
| M2 | Commerce API (filters, Haversine ETA, closed-restaurant block, timestamp lifecycle) | Done |
| M3 | Stateless Streamable HTTP `/mcp` with all 8 exact tools + Zod schemas | Done |
| M4 | Genie agent over the same MCP tools, clarifying questions, human confirmation gate | Done |
| M5 | Code-level Policy Engine (diet, allergens, fail closed, `> ₹2,000` gate, injection strip) | Done |
| M6 | Reproducible, resumable eval runner (`npm run eval`) | Done |
| G1 | Visible MCP tool-call trace in chat UI | Done |
| G3 | Live order tracking pushed over SSE (`/api/orders/[id]/stream`) | Done |
| Unique | **Safety Receipt** on every cart & preview | Done |
| Unique | **Attack Lab** (`/attack-lab`) — 8/8 traps blocked in code | Done |
| Bonus | Hinglish support + browser Web Speech API voice input | Done |

---

## Required Automated-Test Contract

### 1. Get a per-user bearer token
```bash
curl -X POST https://<your-app>.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns:
```json
{ "token": "twg_..." }
```
Supported `diet` values: `veg`, `jain`, `eggetarian`, `nonveg`.

### 2. Connect to `/mcp` (Streamable HTTP)
Send JSON-RPC requests to `POST /mcp` with:
```http
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json, text/event-stream
```

Exact 8 tools exposed (none accept `user_id`/`userId` from client input):
- `search_restaurants`
- `get_menu`
- `add_to_cart`
- `view_cart`
- `preview_order` *(returns one-time `confirmation_id`, expires in 10 min)*
- `place_order` *(requires valid, unexpired, unused, matching-cart-hash `confirmation_id`)*
- `track_order`
- `cancel_order`

#### MCP Inspector / Cursor / Claude Desktop config
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://<your-app>.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <token-from-api-eval-token>"
      }
    }
  }
}
```

---

## Local Setup

```bash
npm install
cp .env.example .env.local
```

Optional (for persistent Postgres & LLM chat):
- Set `DATABASE_URL` in `.env.local` from a free [Neon Postgres](https://neon.tech) project, then run:
  ```bash
  npm run db:push
  npm run db:seed
  ```
- Set `GROQ_API_KEY`, `GEMINI_API_KEY`, and/or `OPENROUTER_API_KEY` for LLM tool calling (otherwise Genie runs in deterministic Safe Mode with full safety checks).

Start locally:
```bash
npm run dev
```
Open:
- **Genie Dashboard:** http://localhost:3000
- **Attack Lab:** http://localhost:3000/attack-lab
- **Health Check:** http://localhost:3000/api/health

---

## Verification & Evals

```bash
npm test          # 19/19 unit & MCP contract tests passing
npm run typecheck # 0 TypeScript errors
npm run build     # Clean Next.js production build
```

Run reproducible evals (M6 — saves every result to `evals/results.json`, resumable):
```bash
# Dry run (no live calls needed)
npm run eval -- --dry-run --limit 25

# Live run against your deployed URL
npm run eval -- --base-url https://<your-app>.vercel.app --limit 25 --reset
```

---

## AI Usage Log
- Scaffolded Next.js app, Drizzle Postgres schema, pure Policy Engine, stateless Streamable HTTP MCP server, Genie agent orchestrator, Attack Lab, and eval runner iteratively with AI pair programming.
- Audited and verified with `npm test` (19/19 passing), `tsc --noEmit` (0 errors), and live API smoke tests (`POST /api/eval/token`, `GET /api/restaurants`, `POST /api/agent/chat`).
