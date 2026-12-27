import { Bot, ChevronDown, ChevronRight, Mic, Send, User, Wrench } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ChatItem } from "@/hooks/useChat";

interface ChatViewProps {
  messages: ChatItem[];
  sending: boolean;
  sendMessage: (text: string) => Promise<void>;
  startVoiceInput: (onTranscript?: (text: string) => void) => void;
  listening: boolean;
}

function renderFormattedText(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx} className="font-semibold text-white">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={idx} className="rounded bg-neutral-800 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function ChatView({ messages, sending, sendMessage, startVoiceInput, listening }: ChatViewProps) {
  const [input, setInput] = useState("");
  const [expandedTrace, setExpandedTrace] = useState<Record<string, boolean>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Scroll strictly inside the chat container — never jump the outer page window!
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollContainerRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4"
      >
        {messages.map((m) => (
          <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            {m.role === "assistant" && (
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <Bot className="h-4 w-4" />
              </div>
            )}
            <div className={`max-w-[85%] space-y-2 rounded-2xl px-4 py-3 text-sm shadow-sm ${m.role === "user" ? "bg-gradient-to-br from-emerald-500 to-teal-600 font-medium text-neutral-950" : "border border-white/10 bg-neutral-950/90 text-neutral-200"}`}>
              <div className="whitespace-pre-wrap leading-relaxed">
                {m.role === "assistant" ? renderFormattedText(m.content) : m.content}
              </div>
              {m.toolTrace && m.toolTrace.length > 0 && (
                <div className="border-t border-white/10 pt-2">
                  <button type="button" onClick={() => setExpandedTrace((prev) => ({ ...prev, [m.id]: !prev[m.id] }))} className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300">
                    {expandedTrace[m.id] ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <Wrench className="h-3 w-3" />
                    <span>{m.toolTrace.length} MCP tool call{m.toolTrace.length > 1 ? "s" : ""}</span>
                  </button>
                  {expandedTrace[m.id] && (
                    <div className="mt-2 space-y-1.5">
                      {m.toolTrace.map((t, idx) => (
                        <div key={`${m.id}-${idx}`} className={`rounded-xl border p-2.5 font-mono text-[10px] ${t.isError ? "border-rose-500/30 bg-rose-950/30 text-rose-200" : "border-white/10 bg-neutral-900 text-neutral-300"}`}>
                          <div className="flex items-center justify-between font-semibold">
                            <span>{t.tool}({JSON.stringify(t.args)})</span>
                            <span className="text-neutral-500">{t.durationMs}ms</span>
                          </div>
                          <pre className="mt-1.5 max-h-36 overflow-auto text-[10px] text-neutral-400">{JSON.stringify(t.result, null, 2)}</pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            {m.role === "user" && (
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-neutral-200">
                <User className="h-4 w-4" />
              </div>
            )}
          </div>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void sendMessage(input); setInput(""); }} className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-neutral-950/60 p-3">
        <button
          type="button"
          onClick={() => startVoiceInput((text) => setInput((prev) => (prev ? `${prev} ${text}` : text)))}
          className={`rounded-xl border p-2.5 transition ${listening ? "border-rose-500 bg-rose-500/20 text-rose-300" : "border-white/10 bg-neutral-900 text-neutral-400 hover:text-neutral-100"}`}
        >
          <Mic className="h-4 w-4" />
        </button>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Order in English or Hinglish, or type a restaurant name / R085..." className="flex-1 rounded-xl border border-white/10 bg-neutral-900 px-4 py-2.5 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-400 focus:outline-none" />
        <button type="submit" disabled={sending || !input.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-neutral-950 transition hover:bg-emerald-400 disabled:opacity-40">
          <Send className="h-4 w-4" />
          {sending ? "..." : "Send"}
        </button>
      </form>
    </div>
  );
}
