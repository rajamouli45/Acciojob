import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PublicUser } from "@/lib/auth";
import {
  CommerceError,
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "@/lib/commerce/service";

export const REQUIRED_MCP_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

function okResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function errorResult(err: unknown) {
  if (err instanceof CommerceError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: err.message,
              code: err.code,
              details: err.details,
            },
            null,
            2
          ),
        },
      ],
    };
  }
  const message =
    err instanceof Error ? err.message : "Unexpected server error.";
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message, code: "INTERNAL_ERROR" }),
      },
    ],
  };
}

/**
 * Creates a stateless per-user Twiggy MCP server.
 * Security invariant: user identity ALWAYS comes from the authenticated bearer
 * token closure — never from tool arguments.
 */
export function createTwiggyMcpServer(user: PublicUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.tool(
    "search_restaurants",
    "Search Twiggy restaurants by city, cuisine, name, rating, ETA, veg availability, or dish price. Returns safe structured fields only (no raw descriptions).",
    {
      city: z.string().optional().describe("Defaults to user profile city"),
      cuisine: z.string().optional().describe("e.g. South Indian, Chinese, Biryani"),
      query: z.string().optional().describe("Partial restaurant name"),
      veg_only: z.boolean().optional().describe("Only restaurants with veg dishes"),
      max_price: z.number().int().positive().optional().describe("Max dish price in INR"),
      min_rating: z.number().min(0).max(5).optional(),
      max_eta_minutes: z.number().int().positive().optional(),
      open_only: z.boolean().optional().describe("Filter to restaurants open right now (IST)"),
      limit: z.number().int().min(1).max(20).optional().describe("Max results (default 5)"),
    },
    async (args) => {
      try {
        const res = await searchRestaurants(user, args);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "get_menu",
    "Get a restaurant's menu annotated with diet and allergen safety checks and safe substitutes for the authenticated user.",
    {
      restaurant_id: z.string().min(1).describe("Restaurant ID (e.g. R001)"),
      query: z.string().optional().describe("Filter dish names"),
      max_price: z.number().int().positive().optional().describe("Max dish price in INR"),
      spice_level_min: z.number().int().min(1).max(5).optional(),
      spice_level_max: z.number().int().min(1).max(5).optional(),
      safe_only: z.boolean().optional().describe("Return only dishes safe for user's diet & allergens"),
      limit: z.number().int().min(1).max(30).optional().describe("Max dishes (default 10)"),
    },
    async (args) => {
      try {
        const res = await getMenu(user, args);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "add_to_cart",
    "Add a dish to the user's cart. Strictly enforced by the policy engine: blocks closed restaurants, diet violations, and allergen matches.",
    {
      dish_id: z.string().min(1).describe("Dish ID (e.g. D0001)"),
      quantity: z.number().int().min(1).max(50).default(1),
      replace_cart: z
        .boolean()
        .optional()
        .describe("Replace existing cart if adding from a different restaurant"),
    },
    async ({ dish_id, quantity, replace_cart }) => {
      try {
        const res = await addToCart(user, dish_id, quantity, {
          replaceCart: replace_cart,
        });
        const { _rawRestaurant: _r, _joined: _j, ...clean } = res as Record<string, unknown>;
        return okResult(clean);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "view_cart",
    "View the authenticated user's current cart with subtotal, delivery fee, ETA, and Safety Receipt.",
    {},
    async () => {
      try {
        const res = await viewCart(user);
        const { _rawRestaurant: _r, _joined: _j, ...clean } = res as Record<string, unknown>;
        return okResult(clean);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "preview_order",
    "Validate the cart against all safety policies, generate a Safety Receipt, and return a one-time confirmation_id valid for 10 minutes. Orders above ₹2,000 require high_value_confirmed: true on a second call before issuing confirmation_id.",
    {
      high_value_confirmed: z
        .boolean()
        .optional()
        .describe("Required true when order total exceeds ₹2,000"),
      max_budget: z.number().int().positive().optional(),
      max_eta_minutes: z.number().int().positive().optional(),
    },
    async (args) => {
      try {
        const res = await previewOrder(user, args);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "place_order",
    "Place the order using a valid, unexpired, single-use confirmation_id returned by preview_order. Fails if the cart changed after preview.",
    {
      confirmation_id: z
        .string()
        .min(1)
        .describe("confirmation_id returned by preview_order"),
    },
    async ({ confirmation_id }) => {
      try {
        const res = await placeOrder(user, confirmation_id);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "track_order",
    "Track the live status (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED) of an order owned by the authenticated user.",
    {
      order_id: z.string().min(1).describe("Order ID (e.g. ord_...)"),
    },
    async ({ order_id }) => {
      try {
        const res = await trackOrder(user, order_id);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "cancel_order",
    "Cancel an order owned by the authenticated user if it is still PLACED or ACCEPTED.",
    {
      order_id: z.string().min(1).describe("Order ID to cancel"),
    },
    async ({ order_id }) => {
      try {
        const res = await cancelOrder(user, order_id);
        return okResult(res);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  return server;
}
