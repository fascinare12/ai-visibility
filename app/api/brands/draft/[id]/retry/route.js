import { NextResponse } from "next/server";
import { one } from "../../../../../../src/db.js";
import { runDraft } from "../../../../../../src/onboard.js";

export const maxDuration = 300;

export async function POST(req, { params }) {
  const { id } = await params;
  const draft = await one(`SELECT id, status FROM brand_drafts WHERE id = $1`, [Number(id) || 0]);
  if (draft && draft.status !== "approved" && draft.status !== "ready") await runDraft(draft.id);
  return NextResponse.redirect(new URL(`/brands/draft/${id}`, req.url), 303);
}
