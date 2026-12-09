import * as claude from "./claude.js";
import * as chatgpt from "./chatgpt.js";
import * as gemini from "./gemini.js";
import * as perplexity from "./perplexity.js";
import * as googleAio from "./google-aio.js";
import * as mock from "./mock.js";

export const engines = { claude, chatgpt, gemini, perplexity, "google-aio": googleAio, mock };

export function getEngine(id) {
  const e = engines[id];
  if (!e) throw new Error(`Unknown engine "${id}". Available: ${Object.keys(engines).join(", ")}`);
  return e;
}

export function missingKey(engine) {
  return engine.envKey && !process.env[engine.envKey] ? engine.envKey : null;
}
