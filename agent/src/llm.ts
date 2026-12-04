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

/** One chat completion, cached on disk by (provider, model, prompt) so reruns cost nothing. */
export async function chat(prompt: string): Promise<string> {
  const name = process.env.LLM_PROVIDER ?? "groq";
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown LLM_PROVIDER ${name}`);
  const model = process.env.LLM_MODEL ?? p.model;
  const file = `${CACHE}/${createHash("sha256").update(`${name}\n${model}\n${prompt}`).digest("hex")}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")).text;

  const key = process.env[p.key];
  if (!key) throw new Error(`${p.key} not set`);
  const res = await fetch(`${p.url}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 1500,
      temperature: 0.2,
      ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}), // keep reasoning from eating the answer
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${name} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const text: string = (await res.json()).choices?.[0]?.message?.content ?? "";
  if (!text.trim()) throw new Error(`${name} returned an empty answer`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify({ provider: name, model, prompt, text }, null, 2));
  return text;
}
