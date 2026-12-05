import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { ROOT } from "./config.js";

/** OpenAI-compatible providers. Develop on free keys; the final demo run may switch provider. */
const PROVIDERS: Record<string, { url: string; key: string; model: string }> = {
  groq: { url: "https://api.groq.com/openai/v1", key: "GROQ_API_KEY", model: "openai/gpt-oss-20b" },
  mistral: { url: "https://api.mistral.ai/v1", key: "MISTRAL_API_KEY", model: "mistral-small-latest" },
  openai: { url: "https://api.openai.com/v1", key: "OPENAI_API_KEY", model: "gpt-5.4-mini" },
};

const CACHE = `${ROOT}agent/.cache/llm`;

export type ChatOpts = { provider?: string; model?: string; fresh?: boolean; maxTokens?: number; effort?: "low" | "medium" | "high" };

/** Which provider and model a call with these options goes to. */
export function llmIdentity(opts: ChatOpts = {}) {
  const name = opts.provider ?? process.env.LLM_PROVIDER ?? "groq";
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown LLM_PROVIDER ${name}`);
  return { provider: name, model: opts.model ?? (opts.provider ? p.model : process.env.LLM_MODEL ?? p.model), ...(opts.effort ? { effort: opts.effort } : {}) };
}

/** One chat completion, cached on disk by (provider, model, prompt) so reruns cost nothing.
 * `fresh` (or LLM_CACHE=off) skips the cache, so a recorded run is a live run. */
export async function chat(prompt: string, opts: ChatOpts = {}): Promise<string> {
  const { provider: name, model } = llmIdentity(opts);
  const p = PROVIDERS[name];
  const file = `${CACHE}/${createHash("sha256").update(`${name}\n${model}\n${opts.effort ?? ""}\n${prompt}`).digest("hex")}.json`;
  const fresh = opts.fresh || process.env.LLM_CACHE === "off";
  if (!fresh && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")).text;

  const key = process.env[p.key];
  if (!key) throw new Error(`${p.key} not set`);
  const openai = name === "openai"; // newer OpenAI models take max_completion_tokens and only the default temperature
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: prompt }],
    ...(openai ? { max_completion_tokens: opts.maxTokens ?? 2000 } : { max_tokens: opts.maxTokens ?? 1500, temperature: 0.2 }),
    ...(opts.effort ? { reasoning_effort: opts.effort } : model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}), // low keeps reasoning from eating the answer
  });
  const call = () => fetch(`${p.url}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  let res = await call();
  for (let tries = 0; res.status === 429 && tries < 3; tries++) {
    // free tiers limit tokens per minute: wait as told, then try again. A daily quota asks for minutes or hours,
    // which no retry here can outlast, so give up at once and let the fixed rules decide.
    const told = Number(res.headers.get("retry-after"));
    if (told > 60) break;
    const wait = Math.min(30, told || 10 * (tries + 1));
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await call();
  }
  if (!res.ok) throw new Error(`${name} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  const text: string = json.choices?.[0]?.message?.content ?? "";
  if (!text.trim()) throw new Error(`${name} returned an empty answer`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify({ provider: name, model, at: new Date().toISOString(), usage: json.usage, prompt, text }, null, 2));
  return text;
}
