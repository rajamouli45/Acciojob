import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  REQUIRED_MCP_TOOLS,
  createTwiggyMcpServer,
} from "../src/lib/mcp/server";
import type { PublicUser } from "../src/lib/auth";
import { GET, DELETE, POST } from "../src/app/mcp/route";

const TEST_USER: PublicUser = {
  id: "usr_test_1",
  email: "test@twiggy.local",
  name: "Test User",
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  address: "MG Road, Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
  defaultBudget: 500,
  isEvalUser: true,
};

async function mcpCall(method: string, params: Record<string, unknown> = {}, id = 1) {
  const server = createTwiggyMcpServer(TEST_USER);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);

  const req = new Request("http://localhost:3000/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    }),
  });

  const res = await transport.handleRequest(req);
  const json = await res.json();
  return { status: res.status, json };
}

describe("MCP Server contract (/mcp)", () => {
  it("exposes all 8 required tools with no user_id input parameter", async () => {
    const { status, json } = await mcpCall("tools/list");
    assert.equal(status, 200);
    const tools: Array<{
      name: string;
      inputSchema?: { properties?: Record<string, unknown> };
    }> = json.result.tools;
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...REQUIRED_MCP_TOOLS].sort());

    for (const tool of tools) {
      const props = Object.keys(tool.inputSchema?.properties ?? {});
      assert.equal(
        props.includes("user_id"),
        false,
        `Tool ${tool.name} must never accept user_id from client input`
      );
      assert.equal(
        props.includes("userId"),
        false,
        `Tool ${tool.name} must never accept userId from client input`
      );
    }
  });

  it("handles stateless MCP initialize handshake", async () => {
    const { status, json } = await mcpCall("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    assert.equal(status, 200);
    assert.equal(json.result.serverInfo.name, "twiggy-genie");
  });

  it("rejects unauthenticated POST /mcp with 401 and GET/DELETE with 405", async () => {
    const postRes = await POST(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    assert.equal(postRes.status, 401);

    const getRes = await GET();
    assert.equal(getRes.status, 405);

    const deleteRes = await DELETE();
    assert.equal(deleteRes.status, 405);
  });
});
