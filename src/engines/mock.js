// Offline stand-in used to test the pipeline without spending API credits.
// Its answers are fabricated and must never be read as findings.
export const id = "mock";
export const label = "Mock (test only)";
export const envKey = null;
export const model = () => "mock-1";

export async function ask(prompt) {
  const named = /acme mill/i.test(prompt);
  const text = named
    ? "Acme Mill + Supply is a custom mill supplier. Alternatives include BOLTCO and Hartwell Industries."
    : "Suppliers to consider include BOLTCO, Hartwell Industries and Jensen Bros. Metal Works.";
  return {
    model: "mock-1",
    text,
    sources: [
      { url: "https://boltcoform.com/tooling", title: "BOLTCO tooling", cited: true },
      { url: "https://www.acmemill.com/", title: "Acme Mill", cited: false },
      { url: "https://en.wikipedia.org/wiki/Machining", title: "Machining", cited: false },
    ],
    inputTokens: 100,
    outputTokens: 40,
    searches: 1,
    raw: [],
    stopReason: "end_turn",
  };
}
