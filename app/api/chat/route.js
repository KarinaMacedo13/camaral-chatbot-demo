import knowledge from "@/data/knowledge.json";
import { GoogleGenerativeAI } from "@google/generative-ai";

/* =========================
   Utils: normalización + scoring
========================= */
function normalize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreItem(query, item) {
  const qTokens = normalize(query).split(" ").filter((t) => t.length >= 3);
  const haystack = normalize(item.title + " " + item.tags.join(" ") + " " + item.content);
  let score = 0;
  for (const t of qTokens) if (haystack.includes(t)) score += 1;
  return score;
}

function retrieveTop(query, maxChunks = 2) {
  return knowledge
    .map((item) => ({ item, score: scoreItem(query, item) }))
    .sort((a, b) => b.score - a.score)
    .filter((x) => x.score > 0)
    .slice(0, maxChunks);
}

function buildContext(query) {
  const top = retrieveTop(query, 3);
  if (!top.length) return "";
  return top.map((x) => `- ${x.item.title}: ${x.item.content}`).join("\n");
}

/* =========================
Respuesta local (gratis)
========================= */
function localAnswer(query) {
  const top = retrieveTop(query, 3);
  const best = top[0];
  if (!best) return null;

  // Solo para preguntas cortas/definicionales
  const q = normalize(query);
  const isDefinition =
    query.length < 120 &&
    !q.includes("estrategia") &&
    !q.includes("diseña") &&
    !q.includes("metric") &&
    !q.includes("riesg") &&
    !q.includes("plan") &&
    !q.includes("roadmap") &&
    !q.includes("onboarding") &&
    !q.startsWith("como ") &&
    !q.startsWith("cómo ");

  // Confianza mínima
  const HIGH_CONFIDENCE = best.score >= 2 && isDefinition;
  if (!HIGH_CONFIDENCE) return null;

  // ✅ Si la pregunta es tipo "¿Qué es ...?" devolvemos SOLO el mejor match
  const looksLikeWhatIs =
    q.startsWith("que es ") ||
    q.startsWith("qué es ") ||
    q.startsWith("q es ") ||
    q.includes("¿qué es") ||
    q.includes("que es");

  if (looksLikeWhatIs) {
    return best.item.content;
  }

  // ✅ Para otras preguntas definicionales, puedes mostrar 2 bullets como antes
const list = top
  .slice(0, 2)
  .map((x) => `- ${x.item.content}`)
  .join("\n");

return `**Según la información disponible:**\n\n${list}\n\n¿Quieres ejemplos aplicados a **ventas** o a **soporte**?`;
}

function trimMessages(messages, keepLast = 4) {
  return (messages || [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-keepLast)
    .map((m) => ({ role: m.role, content: (m.content || "").slice(0, 900) }));
}

/* =========================
   SSE helper (tu formato)
========================= */
function sseStreamFromText(text, source = "local") {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ type: "meta.source", source })}\n\n`)
      );

      const chunks = String(text).match(/.{1,40}/g) || [];
for (const chunk of chunks) {
  controller.enqueue(
    encoder.encode(
      `data: ${JSON.stringify({
        type: "response.output_text.delta",
        delta: chunk,
      })}\n\n`
    )
  );
}

      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
}

/* =========================
   Manejo “pro” de errores Gemini
========================= */
function friendlyGeminiError(e) {
  const msg = (e?.message || String(e) || "").toLowerCase();

  // Rate limit / Too many requests
  if (msg.includes("429") || msg.includes("rate") || msg.includes("too many")) {
    return (
      "🟣 *Gemini está en límite de solicitudes (rate limit).* \n\n" +
      "Intenta nuevamente en 1–2 minutos, o formula una pregunta más corta."
    );
  }

  // Quota / billing / exhausted
  if (msg.includes("quota") || msg.includes("exceed") || msg.includes("resource_exhausted")) {
    return (
      "🟣 *Se alcanzó el límite del plan gratuito / cuota de Gemini.* \n\n" +
      "Puedes intentar más tarde o seguir usando respuestas locales (FAQ)."
    );
  }

  // API key / permisos
  if (msg.includes("api key") || msg.includes("permission") || msg.includes("unauthorized") || msg.includes("403")) {
    return (
      "🟣 *No pude autenticar con Gemini.*\n\n" +
      "Revisa que `GEMINI_API_KEY` esté bien en `.env.local` y reinicia `npm run dev`."
    );
  }

  // Genérico
  return (
    "🟣 *Tuve un problema temporal con Gemini.*\n\n" +
    "Intenta nuevamente. Si persiste, revisa la terminal para el detalle."
  );
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const messages = body?.messages || [];
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content || "";
    const query = String(lastUser).slice(0, 700).trim();

    // 0) vacío
    if (!query) {
      const txt =
        "No recibí una pregunta. Puedes preguntarme por **qué es Camaral**, **avatares digitales**, **ventas** o **soporte**.";
      return new Response(sseStreamFromText(txt, "local"), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    // 1) Local (gratis)
    const free = localAnswer(query);
    if (free) {
      return new Response(sseStreamFromText(free, "local"), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    // 2) Si no hay Gemini key
    if (!process.env.GEMINI_API_KEY) {
      const context = buildContext(query);
      const txt =
        (context
          ? "Tengo información general, pero para respuestas más elaboradas necesito una **GEMINI_API_KEY** configurada.\n\n"
          : "No tengo información suficiente en la base local para responder con precisión.\n\n") +
        "Puedes preguntarme por:\n" +
        "• ¿Qué es Camaral?\n" +
        "• ¿Qué son avatares digitales?\n" +
        "• Casos de uso en ventas\n" +
        "• Casos de uso en soporte";
      return new Response(sseStreamFromText(txt, "local"), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    // 3) Gemini (estable: sin streaming del proveedor, pero con streaming simulado)
    const context = buildContext(query);
    const compactMessages = trimMessages(messages, 4);

    const system = `Eres el asistente oficial de Camaral.

Objetivo:
- Explicar y diseñar ejemplos de uso de avatares digitales de Camaral en ventas y soporte.

Reglas:
- Responde en español, claro y estructurado.
- No inventes datos específicos (precios, clientes, cifras reales).
- Puedes razonar y proponer ejemplos generales basados en buenas prácticas.
- Usa el contexto como referencia, no como límite.

Contexto (referencial):
${context || "(sin contexto específico; responde con buenas prácticas generales)"} 
`;

    const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: modelName });

    const dialogue = compactMessages
      .map((m) => `${m.role === "user" ? "Usuario" : "Asistente"}: ${m.content}`)
      .join("\n");

    const prompt = `${system}\n\nConversación:\n${dialogue}\n\nResponde ahora:`;

    console.log("🧠 GEMINI ACTIVADO PARA:", query);

    let text = "";
    try {
      const result = await model.generateContent(prompt);
      text = result?.response?.text?.() || "";
    } catch (e) {
      console.error("❌ GEMINI ERROR:", e);
      const friendly = friendlyGeminiError(e);
      return new Response(sseStreamFromText(friendly, "gemini"), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
        status: 200,
      });
    }

    if (!text.trim()) {
      const friendly =
        "🟣 *Gemini no devolvió texto esta vez.*\n\n" +
        "Prueba así:\n" +
        "• ‘Dame 3 fases, 5 métricas y 5 riesgos’\n" +
        "• ‘Enfócate en fintech B2B’";
      return new Response(sseStreamFromText(friendly, "gemini"), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
        status: 200,
      });
    }

    return new Response(sseStreamFromText(text, "gemini"), {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (e) {
    console.error("❌ ERROR /api/chat:", e);
    const detail = e?.message ? String(e.message).slice(0, 300) : "sin detalle";
    const txt =
      "Ocurrió un error interno en el servidor del chatbot.\n\n" +
      `Detalle (dev): ${detail}\n\n` +
      "Intenta nuevamente. Si persiste, revisa la terminal para ver el detalle.";

    return new Response(sseStreamFromText(txt, "local"), {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
      status: 200,
    });
  }
}
