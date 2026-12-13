export default async function PortalLogin({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <header><strong>Harborview Health · MyChart</strong></header>
      <div className="wrap">
        <h1>Patient sign in</h1>
        {error && <p className="error" id="login-error">Incorrect username or password.</p>}
        <form className="box" method="post" action="/sim/api/login">
          <input type="hidden" name="site" value="portal" />
          <label htmlFor="username">Username</label>
          <input id="username" name="username" autoComplete="off" />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="off" />
          <button id="sign-in" type="submit">Sign in</button>
        </form>
      </div>
    </>
  );
}
