import { NextResponse } from "next/server";
import { approveDraft } from "../../../../../../src/onboard.js";

export async function POST(req, { params }) {
  const { id } = await params;
  try {
    const brand = await approveDraft(Number(id) || 0, await req.formData());
    return NextResponse.redirect(new URL(`/${brand.slug}`, req.url), 303);
  } catch (err) {
    const msg = encodeURIComponent(String(err?.message ?? err).slice(0, 300));
    return NextResponse.redirect(new URL(`/brands/draft/${id}?error=${msg}`, req.url), 303);
  }
}
