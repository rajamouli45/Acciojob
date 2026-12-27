import { useCallback, useRef, useState } from "react";

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

export interface ChatItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolTrace?: ToolTraceEntry[];
  mode?: string;
  provider?: string;
}

export function useChat(token: string | null) {
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Hi! I'm **Genie**, Twiggy's safety-verified food agent. Tell me what you're craving or switch to **Browse Menu** to test the Policy Engine directly. Every cart includes a plain-English **Safety Receipt** before you confirm.",
    },
  ]);
  const [sending, setSending] = useState(false);
  const [pendingConfirmationId, setPendingConfirmationId] = useState<string | null>(null);
  const [requiresHighValue, setRequiresHighValue] = useState(false);

  const sendMessage = useCallback(
    async (
      text: string,
      opts?: { confirmOrder?: boolean; onComplete?: (data: any) => void }
    ) => {
      if (!token) return;
      const trimmed = text.trim();
      if (!trimmed) return;

      setSending(true);
      const userItem: ChatItem = {
        id: `u_${Date.now()}`,
        role: "user",
        content: trimmed,
      };
      setMessages((prev) => [...prev, userItem]);

      try {
        const res = await fetch("/api/agent/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            message: trimmed,
            history: messages
              .filter((m) => m.id !== "welcome")
              .slice(-8)
              .map((m) => ({ role: m.role, content: m.content })),
            pendingConfirmationId,
            confirmOrder: opts?.confirmOrder ?? false,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setMessages((prev) => [
            ...prev,
            {
              id: `e_${Date.now()}`,
              role: "assistant",
              content: `Error: ${data.error || "Request failed"}`,
            },
          ]);
          return;
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: "assistant",
            content: data.reply,
            toolTrace: data.toolTrace,
            mode: data.mode,
            provider: data.provider,
          },
        ]);

        setPendingConfirmationId(data.pendingConfirmationId ?? null);
        setRequiresHighValue(Boolean(data.requiresHighValueConfirmation));

        if (opts?.onComplete) opts.onComplete(data);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: "assistant",
            content: "Network error reaching Genie. Please try again.",
          },
        ]);
      } finally {
        setSending(false);
      }
    },
    [token, messages, pendingConfirmationId]
  );

  return { messages, sending, pendingConfirmationId, requiresHighValue, sendMessage, setPendingConfirmationId, setRequiresHighValue };
}
