// Optional shared-secret gate. Set APP_TOKEN before you expose the app (tunnel, deploy):
// open /?token=<APP_TOKEN> once and a cookie keeps you in. Webhooks stay open; they verify signatures.
import { NextResponse, type NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  const token = process.env.APP_TOKEN;
  const path = req.nextUrl.pathname;
  // /sim is the simulated patient and pharmacy portals: synthetic data behind their own fake logins,
  // and the cloud browser has to reach them without the app token.
  if (!token || path.startsWith("/api/photon/") || path.startsWith("/api/primitive/") || path.startsWith("/sim")) return NextResponse.next();
  if (req.nextUrl.searchParams.get("token") === token) {
    const res = NextResponse.redirect(new URL(path, req.url));
    res.cookies.set("app_token", token, { httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:" });
    return res;
  }
  if (req.cookies.get("app_token")?.value === token) return NextResponse.next();
  return new NextResponse("Unauthorized. Open /?token=<APP_TOKEN> once.", { status: 401 });
}

export const config = { matcher: ["/((?!_next/|favicon.ico).*)"] };
