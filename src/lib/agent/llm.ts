export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LLMResponse {
  message: ChatMessage;
  provider: string;
  model: string;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
}

interface ProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string | undefined;
  model: string;
}

function getProviders(): ProviderConfig[] {
  return [
    {
      name: "groq",
      baseUrl: "https://api.groq.com/openai/v1/chat/completions",
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    },
    {
      name: "gemini",
      baseUrl:
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || "gemini-2.0-flash",
    },
    {
      name: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: process.env.OPENROUTER_API_KEY,
      model:
        process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free",
    },
  ].filter((p) => Boolean(p.apiKey && p.apiKey.trim().length > 0));
}

export function hasConfiguredLLM(): boolean {
  return getProviders().length > 0;
}

/**
 * Calls the free-tier LLM fallback chain: Groq -> Gemini -> OpenRouter.
 * Returns null if no keys are configured or every provider hits a quota/error,
 * signaling the orchestrator to enter deterministic Safe Mode.
 */
export async function callLLMWithFallback(
  messages: ChatMessage[],
  tools: ToolDefinition[],
  timeoutMs = 15000
): Promise<LLMResponse | null> {
  const providers = getProviders();
  if (providers.length === 0) return null;

  for (const provider of providers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(provider.baseUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${provider.apiKey}`,
          ...(provider.name === "openrouter"
            ? { "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000" }
            : {}),
        },
        body: JSON.stringify({
          model: provider.model,
          messages,
          tools,
          tool_choice: "auto",
          temperature: 0.2,
          max_tokens: 700,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        console.warn(
          `[LLM fallback] ${provider.name} returned HTTP ${res.status}, trying next provider.`
        );
        continue;
      }

      const data = await res.json();
      const choice = data?.choices?.[0]?.message;
      if (!choice) continue;

      const usage = data?.usage ?? {};
      return {
        message: {
          role: "assistant",
          content: choice.content ?? null,
          tool_calls: choice.tool_calls,
        },
        provider: provider.name,
        model: provider.model,
        usage: {
          promptTokens: Number(usage.prompt_tokens ?? 0),
          completionTokens: Number(usage.completion_tokens ?? 0),
          totalTokens: Number(usage.total_tokens ?? 0),
        },
      };
    } catch (err) {
      console.warn(
        `[LLM fallback] ${provider.name} failed:`,
        err instanceof Error ? err.message : err
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}
