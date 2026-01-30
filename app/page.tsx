"use client";

import { useState, useRef, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";


const COLORS = {
  primary: "#EC4899",
  secondary: "#FB923C",
  dark: "#111827",
  gray: "#6B7280",
  light: "#F9FAFB",
  border: "#E5E7EB",
};

type Message = {
  role: "user" | "assistant";
  content: string;
  source?: "local" | "gemini";
};

const QUICK = [
  "¿Qué es Camaral?",
  "¿Cómo ayudan los avatares en ventas?",
  "¿Cómo funcionan en soporte?",
  "Diseña un onboarding con avatares para una fintech",
];

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content:
        "Hola 👋 Soy **Camaral AI**.\n\nCreo avatares digitales que ayudan a empresas en ventas, soporte y onboarding.",
      source: "local",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function send(text: string) {
    if (!text.trim() || loading) return;

    const next = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    setLoading(true);

    setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next }),
      });

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      if (!reader) throw new Error();

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.replace("data:", "").trim();
          if (payload === "[DONE]") continue;

          const evt = JSON.parse(payload);

          if (evt.type === "meta.source") {
  setMessages((prev) => {
    const copy = [...prev];
    const last = copy[copy.length - 1];
    copy[copy.length - 1] = {
      ...last,
      source: evt.source,
    };
    return copy;
  });
}


          if (evt.type === "response.output_text.delta" && typeof evt.delta === "string") {
  setMessages((prev) => {
    const copy = [...prev];
    const last = copy[copy.length - 1];
    copy[copy.length - 1] = {
      ...last,
      content: (last.content || "") + evt.delta,
    };
    return copy;
  });
}

        }
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      style={{
        maxWidth: 900,
        margin: "40px auto",
        padding: 20,
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      {/* HEADER */}
      <header style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, color: COLORS.dark }}>
          Camaral
        </h1>
        <p style={{ color: COLORS.gray }}>
          AI Avatars for sales, support & onboarding
        </p>
      </header>

      {/* QUICK */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
        {QUICK.map((q) => (
          <button
            key={q}
            onClick={() => send(q)}
            style={{
              padding: "8px 16px",
              borderRadius: 999,
              border: `1px solid ${COLORS.border}`,
              background: COLORS.light,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            {q}
          </button>
        ))}
      </div>

      {/* CHAT */}
      <div
        style={{
          height: 520,
          overflowY: "auto",
          padding: 16,
          borderRadius: 16,
          background: COLORS.light,
          border: `1px solid ${COLORS.border}`,
        }}
      >
        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              justifyContent: m.role === "user" ? "flex-end" : "flex-start",
              marginBottom: 14,
            }}
          >
            <div
              style={{
                maxWidth: "75%",
                padding: "14px 16px",
                borderRadius: 16,
                background:
                  m.role === "user" ? COLORS.dark : "#FFFFFF",
                color: m.role === "user" ? "#FFFFFF" : COLORS.dark,
                boxShadow: "0 4px 12px rgba(0,0,0,0.06)",
                whiteSpace: "pre-wrap",
              }}
            >
              {m.role === "assistant" && (
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    marginBottom: 6,
                    color: COLORS.primary,
                  }}
                >
                  🌸 Camaral AI
                </div>
              )}
              {m.role === "assistant" ? (
  <ReactMarkdown remarkPlugins={[remarkGfm]}>
    {m.content}
  </ReactMarkdown>
) : (
  m.content
)}

            </div>
          </div>
        ))}

        {loading && (
          <div style={{ color: COLORS.gray, fontSize: 13 }}>
            Camaral AI está escribiendo…
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* INPUT */}
      <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send(input)}
          placeholder="Escribe tu pregunta…"
          style={{
            flex: 1,
            padding: 14,
            borderRadius: 14,
            border: `1px solid ${COLORS.border}`,
          }}
        />
        <button
          onClick={() => send(input)}
          style={{
            padding: "0 22px",
            borderRadius: 14,
            border: "none",
            background: COLORS.primary,
            color: "#fff",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Enviar
        </button>
      </div>
    </main>
  );
}
