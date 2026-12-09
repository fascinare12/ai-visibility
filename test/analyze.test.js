import test from "node:test";
import assert from "node:assert/strict";
import { findMentions, dedupeSources, domainOf, ownsDomain, markTextCitations } from "../src/analyze.js";

const entities = [
  { id: 1, name: "Acme Mill + Supply", aliases: ["Acme Mill"], domains: ["acmemill.com"] },
  { id: 2, name: "BOLTCO", aliases: [], domains: ["boltcoform.com"] },
  { id: 3, name: "Hartwell Industries", aliases: ["Hartwell"], domains: [] },
];

test("counts a full name once, not again as its shorter alias", () => {
  const m = findMentions("Try Acme Mill + Supply. Acme Mill also does kitting.", entities);
  assert.deepEqual(m, [{ entityId: 1, count: 2, firstPos: 4 }]);
});

test("treats +, & and 'and' as the same joiner, any case", () => {
  for (const t of ["acme mill & supply", "Acme Mill and Supply", "ACME MILL+SUPPLY"]) {
    assert.equal(findMentions(t, entities)[0]?.count, 1, t);
  }
});

test("does not match inside other words", () => {
  assert.deepEqual(findMentions("The RBOLTCO line and Hartwellson Corp.", entities), []);
});

test("finds several brands and none when absent", () => {
  assert.deepEqual(findMentions("BOLTCO and Hartwell lead.", entities).map((m) => m.entityId), [2, 3]);
  assert.deepEqual(findMentions("No suppliers named.", entities), []);
});

test("sources: one row per URL, cited wins, bad URLs dropped", () => {
  const s = dedupeSources([
    { url: "https://www.boltcoform.com/a", cited: false },
    { url: "https://www.boltcoform.com/a", cited: true, title: "A" },
    { url: "not a url", cited: true },
  ]);
  assert.deepEqual(s, [{ url: "https://www.boltcoform.com/a", domain: "boltcoform.com", title: "A", cited: true }]);
});

test("domain ownership includes subdomains but not lookalikes", () => {
  assert.equal(domainOf("https://WWW.AcmeMill.com/x"), "acmemill.com");
  assert.ok(ownsDomain(entities[0], "shop.acmemill.com"));
  assert.ok(!ownsDomain(entities[0], "notacmemill.com"));
  assert.ok(!ownsDomain(entities[2], "hartwellindustries.com"));
});

test("a source named in the answer text counts as cited; lookalikes do not", () => {
  const src = [
    { domain: "nwtoolform.com", cited: false },
    { domain: "acmemill.com", cited: false },
    { domain: "form.com", cited: false },
    { domain: "boltcoform.com", cited: false },
  ];
  const out = markTextCitations(src, "See (NWToolform.com) and https://www.acmemill.com/page. Not boltcoform.com.au.");
  assert.deepEqual(out.map((s) => s.cited), [true, true, false, false]);
});
