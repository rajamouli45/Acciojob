import { getUserByToken, getUserFromRequest } from "@/lib/auth";
import { CommerceError, trackOrder } from "@/lib/commerce/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * SSE endpoint for live order status updates (G3).
 * Accepts Authorization: Bearer <token> or ?token=<token> (for browser EventSource).
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const url = new URL(req.url);
  const queryToken = url.searchParams.get("token");
  const user =
    (await getUserFromRequest(req)) ??
    (queryToken ? await getUserByToken(queryToken) : null);

  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let lastStatus: string | null = null;
      let closed = false;

      req.signal.addEventListener("abort", () => {
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      });

      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      // Emit up to 40 ticks (approx 2 minutes) before closing so client can reconnect cleanly
      for (let i = 0; i < 40 && !closed; i++) {
        try {
          const tracked = await trackOrder(user, id);
          if (tracked.status !== lastStatus) {
            lastStatus = tracked.status;
            send("status", tracked);
          } else {
            send("heartbeat", { status: tracked.status, ts: Date.now() });
          }

          if (tracked.status === "DELIVERED" || tracked.status === "CANCELLED") {
            send("done", { status: tracked.status });
            break;
          }
        } catch (err) {
          if (err instanceof CommerceError) {
            send("error", { error: err.message, code: err.code });
            break;
          }
          send("error", { error: "Tracking error" });
          break;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }

      if (!closed) {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
