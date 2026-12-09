// Business outcomes (paid search, leads, quotes, orders) kept next to
// visibility. Rows are monthly totals per label: a search term, campaign,
// lead source or product line. A label can be mapped to a report topic so
// the two can be read side by side. Only totals are stored, never people.
import { query, one } from "./db.js";

export const METRICS = ["spend", "clicks", "leads", "quotes", "quote_value", "orders", "order_value"];
export const METRIC_LABELS = {
  spend: "Ad spend", clicks: "Clicks", leads: "Leads", quotes: "Quotes", quote_value: "Quote value", orders: "Orders", order_value: "Order value",
};

// Minimal CSV reader: quoted fields, doubled quotes, commas and newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

const num = (v) => {
  const s = String(v ?? "").replace(/[$,\s]/g, "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

// Columns: period (YYYY-MM), label, and any of topic, spend, clicks, leads,
// quotes, quote_value, orders, order_value. Re-importing a source replaces
// its rows for the same period and label.
export async function importOutcomes({ brandId, source, csv }) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new Error("The file has no data rows.");
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const col = (name) => head.indexOf(name);
  if (col("period") < 0 || col("label") < 0) throw new Error('The file needs "period" and "label" columns.');
  const used = METRICS.filter((m) => col(m) >= 0);
  if (!used.length) throw new Error(`The file needs at least one of: ${METRICS.join(", ")}.`);

  const known = new Map(
    (await query(`SELECT DISTINCT label, topic_name FROM outcomes WHERE brand_id = $1 AND topic_name IS NOT NULL`, [brandId])).map((r) => [r.label, r.topic_name]),
  );
  let saved = 0;
  for (const [i, r] of rows.slice(1).entries()) {
    const period = (r[col("period")] ?? "").trim().slice(0, 7);
    const label = (r[col("label")] ?? "").trim();
    if (!/^\d{4}-\d{2}$/.test(period)) throw new Error(`Row ${i + 2}: period "${r[col("period")]}" should look like 2026-11.`);
    if (!label) throw new Error(`Row ${i + 2}: the label is empty.`);
    const vals = METRICS.map((m) => (col(m) >= 0 ? num(r[col(m)]) : null));
    if (vals.some((v) => Number.isNaN(v))) throw new Error(`Row ${i + 2}: a number could not be read.`);
    const topic = (col("topic") >= 0 ? (r[col("topic")] ?? "").trim() : "") || known.get(label) || null;
    await query(
      `INSERT INTO outcomes (brand_id, source, period, label, topic_name, ${METRICS.join(", ")})
       VALUES ($1,$2,$3,$4,$5,${METRICS.map((_, j) => `$${j + 6}`).join(",")})
       ON CONFLICT (brand_id, source, period, label) DO UPDATE SET
         topic_name = COALESCE(EXCLUDED.topic_name, outcomes.topic_name),
         ${METRICS.map((m) => `${m} = EXCLUDED.${m}`).join(", ")}, imported_at = now()`,
      [brandId, source, period, label, topic, ...vals],
    );
    saved++;
  }
  return { saved, metrics: used };
}

// Label-to-topic choices from the Business tab.
export async function saveMapping(brandId, form) {
  const labels = await query(`SELECT DISTINCT label FROM outcomes WHERE brand_id = $1`, [brandId]);
  let changed = 0;
  for (const [i, { label }] of labels.sort((a, b) => a.label.localeCompare(b.label)).entries()) {
    if (form.get(`label_${i}`) !== label) continue;
    const topic = (form.get(`topic_${i}`) ?? "").toString().trim() || null;
    const res = await query(
      `UPDATE outcomes SET topic_name = $3 WHERE brand_id = $1 AND label = $2 AND topic_name IS DISTINCT FROM $3 RETURNING id`,
      [brandId, label, topic],
    );
    if (res.length) changed++;
  }
  return changed;
}

export async function loadOutcomes(brandId, months = 12) {
  const rows = await query(
    `SELECT source, period, label, topic_name, ${METRICS.map((m) => `${m}::float8 AS ${m}`).join(", ")}
     FROM outcomes WHERE brand_id = $1 ORDER BY period DESC, label`,
    [brandId],
  );
  const periods = [...new Set(rows.map((r) => r.period))].sort().reverse().slice(0, months);
  const inWindow = rows.filter((r) => periods.includes(r.period));
  const sum = (list) => Object.fromEntries(METRICS.map((m) => [m, list.some((r) => r[m] != null) ? list.reduce((s, r) => s + (r[m] ?? 0), 0) : null]));
  const group = (key) =>
    [...new Set(inWindow.map(key))].map((k) => ({ key: k, ...sum(inWindow.filter((r) => key(r) === k)) }));
  const labels = [...new Set(rows.map((r) => r.label))].sort((a, b) => a.localeCompare(b)).map((label) => {
    const mine = inWindow.filter((r) => r.label === label);
    const any = rows.find((r) => r.label === label);
    return { label, topic: any.topic_name, sources: [...new Set(rows.filter((r) => r.label === label).map((r) => r.source))], ...sum(mine) };
  });
  const last = await one(`SELECT max(imported_at) AS at FROM outcomes WHERE brand_id = $1`, [brandId]);
  return {
    has: rows.length > 0,
    periods,
    byPeriod: group((r) => r.period).sort((a, b) => b.key.localeCompare(a.key)),
    byTopic: group((r) => r.topic_name ?? ""),
    labels,
    metrics: METRICS.filter((m) => inWindow.some((r) => r[m] != null)),
    sources: [...new Set(rows.map((r) => r.source))],
    importedAt: last?.at ?? null,
  };
}
