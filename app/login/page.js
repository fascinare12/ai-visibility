import { authConfigured } from "../../lib/auth.js";

export const dynamic = "force-dynamic";

export default async function Login({ searchParams }) {
  const { error } = await searchParams;
  return (
    <main className="login">
      <h1>AI Visibility</h1>
      {authConfigured() ? (
        <form method="post" action="/api/login">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoFocus required />
          {error ? <p className="warn">That password is not correct.</p> : null}
          <button type="submit">Sign in</button>
        </form>
      ) : (
        <p className="warn">Sign-in is not set up. Add DASHBOARD_PASSWORD and SESSION_SECRET to this site's settings.</p>
      )}
    </main>
  );
}
