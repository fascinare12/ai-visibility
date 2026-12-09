// One-prompt live check of an engine. Nothing is saved to the database.
// Usage: node scripts/check-engine.js <engine> [more engines...]
import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"], quiet: true });
const { getEngine, missingKey } = await import("../src/engines/index.js");
const { costOf } = await import("../src/pricing.js");
const { domainOf } = await import("../src/analyze.js");

const PROMPT = process.env.CHECK_PROMPT || "Which US companies do custom widgets for industrial buyers?";
for (const id of process.argv.slice(2)) {
  const engine = getEngine(id);
  const miss = missingKey(engine);
  if (miss) { console.log(`${id}: MISSING ${miss}`); continue; }
  const t = Date.now();
  try {
    const r = await engine.ask(PROMPT, { country: "US", language: "en" });
    const cost = r.costUsd ?? costOf(id, r);
    const cited = r.sources.filter((s) => s.cited).length;
    console.log(`${id}: OK · model ${r.model} · ${((Date.now() - t) / 1000).toFixed(1)}s · ${r.text.length} chars · ${r.sources.length} sources (${cited} cited) · searches ${r.searches ?? "?"} · tokens ${r.inputTokens ?? "?"}/${r.outputTokens ?? "?"} · est $${cost.toFixed(4)}${r.noAnswer ? " · NO ANSWER" : ""}`);
    console.log(`   text: ${r.text.replace(/\s+/g, " ").slice(0, 220)}`);
    console.log(`   sources: ${[...new Set(r.sources.map((s) => domainOf(s.url)))].slice(0, 8).join(", ")}`);
    console.log(`   sample: ${r.sources.slice(0, 3).map((s) => `${s.url.slice(0, 70)} [${s.title ?? ""}]`).join(" | ")}`);
    if (process.env.CHECK_NAME) console.log(`   names ${process.env.CHECK_NAME}: ${r.text.toLowerCase().includes(process.env.CHECK_NAME.toLowerCase())}`);
  } catch (err) {
    console.log(`${id}: FAILED after ${((Date.now() - t) / 1000).toFixed(1)}s · ${String(err?.message ?? err).slice(0, 600)}`);
  }
}
