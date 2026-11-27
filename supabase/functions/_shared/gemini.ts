// Thin Gemini REST client: text generation (with tools / JSON output) and embeddings.
const API = "https://generativelanguage.googleapis.com/v1beta";
const KEY = () => {
  const k = Deno.env.get("GEMINI_API_KEY");
  if (!k) throw new Error("GEMINI_API_KEY is not set");
  return k;
};

export const CHAT_MODELS = (Deno.env.get("CHAT_MODELS") ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash").split(",");
export const FAST_MODELS = (Deno.env.get("FAST_MODELS") ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite").split(",");
const EMBED_MODEL = Deno.env.get("EMBED_MODEL") ?? "gemini-embedding-001";
export const EMBED_DIM = 768;

export type Part = Record<string, unknown>;
export type Content = { role: "user" | "model"; parts: Part[] };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(path: string, body: unknown, opts: { tries?: number; timeoutMs?: number } = {}): Promise<any> {
  const tries = opts.tries ?? 2;
  let last = "";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${API}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": KEY() },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
      });
      if (res.ok) return res.json();
      last = `${res.status} ${await res.text()}`;
      if (res.status === 429 || res.status >= 500) { await sleep(700 * (i + 1)); continue; }
      break;
    } catch (e) {
      last = `network/timeout: ${(e as Error).message}`;
      break; // a slow model won't get faster on retry; let the caller fall back
    }
  }
  throw new Error(`Gemini ${path} failed: ${last.slice(0, 400)}`);
}

/** Calls generateContent, falling back through a model list if one is unavailable. */
export async function generate(opts: {
  models?: string[];
  system?: string;
  contents: Content[];
  tools?: unknown[];
  json?: { schema: unknown };
  temperature?: number;
  fast?: boolean; // low thinking effort, for interactive chat
  timeoutMs?: number;
  forceTool?: boolean; // require a function call this turn (grounding)
}): Promise<{ content: Content; model: string }> {
  const models = opts.models ?? CHAT_MODELS;
  const errors: string[] = [];
  for (const model of models) {
    try {
      const body: Record<string, unknown> = {
        contents: opts.contents,
        generationConfig: {
          temperature: opts.temperature ?? 0.4,
          ...(opts.fast ? { thinkingConfig: { thinkingLevel: "low" } } : {}),
          ...(opts.json ? { responseMimeType: "application/json", responseSchema: opts.json.schema } : {}),
        },
      };
      if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
      if (opts.tools) body.tools = opts.tools;
      if (opts.tools && opts.forceTool) body.toolConfig = { functionCallingConfig: { mode: "ANY" } };
      const data = await post(`models/${model}:generateContent`, body, { tries: 2, timeoutMs: opts.timeoutMs });
      const content = data?.candidates?.[0]?.content;
      if (!content?.parts) throw new Error(`empty response from ${model}: ${JSON.stringify(data).slice(0, 300)}`);
      return { content: { role: "model", parts: content.parts }, model };
    } catch (e) {
      errors.push(`${model}: ${(e as Error).message.slice(0, 220)}`); // try next model
    }
  }
  throw new Error(errors.join(" | "));
}

export const textOf = (c: Content) =>
  c.parts.filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("").trim();

function normalize(v: number[]) {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

/** Embeds up to 100 texts per request. taskType: RETRIEVAL_DOCUMENT | RETRIEVAL_QUERY */
export async function embed(texts: string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 100) {
    const chunk = texts.slice(i, i + 100);
    const data = await post(`models/${EMBED_MODEL}:batchEmbedContents`, {
      requests: chunk.map((t) => ({
        model: `models/${EMBED_MODEL}`,
        content: { parts: [{ text: t.slice(0, 8000) }] },
        taskType,
        outputDimensionality: EMBED_DIM,
      })),
    });
    for (const e of data.embeddings) out.push(normalize(e.values));
  }
  return out;
}
