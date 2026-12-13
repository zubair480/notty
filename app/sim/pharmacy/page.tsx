export default async function PharmacyLogin({ searchParams }: { searchParams: Promise<{ error?: string; scenario?: string; k?: string }> }) {
  const { error, scenario, k } = await searchParams;
  return (
    <div className="pharmacy-page">
      <header className="pharmacy"><strong>Tidewater Pharmacy · Billing</strong></header>
      <div className="wrap">
        <h1>Account sign in</h1>
        {error && <p className="error" id="login-error">Incorrect username or password.</p>}
        <form className="box" method="post" action="/sim/api/login">
          <input type="hidden" name="site" value="pharmacy" />
          <input type="hidden" name="scenario" value={scenario ?? ""} />
          <input type="hidden" name="k" value={k ?? ""} />
          <label htmlFor="username">Username</label>
          <input id="username" name="username" autoComplete="off" />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="off" />
          <button id="sign-in" type="submit">Sign in</button>
        </form>
      </div>
    </div>
  );
}
