// Rates used for the cost preview and for costing finished answers.
// `verified: false` means the numbers are placeholders to be checked against
// the provider's pricing page (milestone M2); previews say so.
//
// typical = rough tokens per web-search answer, used only for the preview.
export const pricing = {
  claude: {
    verified: true, // token rates from Anthropic's model table, Nov 2026
    inputPerMTok: 4,
    outputPerMTok: 20,
    perSearch: 0.01, // search fee not re-verified
    typical: { inputTokens: 30000, outputTokens: 1500, searches: 3 },
  },
  chatgpt: {
    verified: false,
    inputPerMTok: 5,
    outputPerMTok: 20,
    perSearch: 0.01,
    typical: { inputTokens: 20000, outputTokens: 1200, searches: 2 },
  },
  mock: {
    verified: true,
    inputPerMTok: 0,
    outputPerMTok: 0,
    perSearch: 0,
    typical: { inputTokens: 0, outputTokens: 0, searches: 0 },
  },
};

export function costOf(engineId, { inputTokens = 0, outputTokens = 0, searches = 0 }) {
  const p = pricing[engineId];
  if (!p) return null;
  return (
    (inputTokens / 1e6) * p.inputPerMTok +
    (outputTokens / 1e6) * p.outputPerMTok +
    searches * p.perSearch
  );
}

export function estimate(engineId, calls) {
  const p = pricing[engineId];
  if (!p) return { perCall: null, total: null, verified: false };
  const perCall = costOf(engineId, p.typical);
  return { perCall, total: perCall * calls, verified: p.verified };
}
