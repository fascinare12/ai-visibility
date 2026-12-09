/** @type {import('next').NextConfig} */
const nextConfig = {
  // The local file database ships its own binary; keep it out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
