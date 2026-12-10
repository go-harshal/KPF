export const metadata = { title: 'Sign in | KPF Management Portal' };

// Layout only. Not connected to the API: sessions will be server-managed HttpOnly cookies behind a BFF,
// with TOTP MFA for Super Admin and General Manager. No credentials are handled here.
export default function LoginPage() {
  return (
    <main id="main">
      <h1>Sign in</h1>
      <form>
        <label htmlFor="identifier">Username, email or mobile number</label>
        <input id="identifier" name="identifier" autoComplete="username" required />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button type="submit" disabled aria-disabled="true">
          Sign in
        </button>
      </form>
      <p className="notice" role="status">
        Sign-in is not connected to the API yet.
      </p>
    </main>
  );
}
