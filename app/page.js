import { redirect } from "next/navigation";
import { listBrands } from "../lib/data.js";

export const dynamic = "force-dynamic";

export default async function Home() {
  const brands = await listBrands();
  if (brands.length) redirect(`/${brands[0].slug}`);
  return (
    <main>
      <h1>AI Visibility</h1>
      <p className="sub">No brands yet. Import a brand profile from the command line to begin.</p>
    </main>
  );
}
