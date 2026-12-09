import { NextResponse } from "next/server";
import { migrate } from "../../../../src/db.js";
import { createDraft, runDraft } from "../../../../src/onboard.js";

// Research reads the web and can take a few minutes.
export const maxDuration = 300;

export async function POST(req) {
  const form = await req.formData();
  const name = (form.get("name") ?? "").toString().trim();
  let website = (form.get("website") ?? "").toString().trim();
  const notes = (form.get("notes") ?? "").toString().trim();
  const back = (msg) => NextResponse.redirect(new URL(`/brands/new?error=${encodeURIComponent(msg)}`, req.url), 303);

  if (!name || !website) return back("Enter a brand name and a website.");
  if (!/^https?:\/\//i.test(website)) website = `https://${website}`;
  try {
    new URL(website);
  } catch {
    return back("That website address does not look right.");
  }

  await migrate();
  const draft = await createDraft({ name, website, notes });
  await runDraft(draft.id);
  return NextResponse.redirect(new URL(`/brands/draft/${draft.id}`, req.url), 303);
}
