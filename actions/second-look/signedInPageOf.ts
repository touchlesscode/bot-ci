import { dashIdentity } from "./dashSignInGateOf.ts"
import { cookieHeaderOf } from "./cookieHeaderOf.ts"
import type { SessionCookie } from "./sessionCookiesOf.ts"

/** whether a session reached a signed-in page, and a note that never holds a cookie or token */
export type SignedInPage = { ok: boolean; note: string }

// exo/apps/dash/src/routes/ui/_layout.fabric.tsx uses serializePropsMapToScript to emit the dash-topbar user.
// Match that island so public markup containing the email cannot count as a signed-in session.
const hasDashIdentity = (html: string) => {
  const props = /window\.exo\.props=Object\.assign\(window\.exo\.props\|\|\{\},(\{[^<]*?\})\);/g
  for (const match of html.matchAll(props)) {
    try {
      if (JSON.parse(match[1]!)?.["dash-topbar"]?.user?.email === dashIdentity) return true
    } catch { /* Ignore malformed props. */ }
  }
  return false
}

/**
 * GETs the preview's home page with `cookies`, not following redirects: the shell must identify the signed-in bot. A redirect to
 * /login or a 401/403 is not. dash sends a signed-out visitor to `/login?redirectTo=…`.
 */
export const signedInPageOf = async ({ fetch, origin, cookies }: { fetch: typeof globalThis.fetch; origin: string; cookies: readonly SessionCookie[] }): Promise<SignedInPage> => {
  try {
    const response = await fetch(new URL("/", origin), { headers: { cookie: cookieHeaderOf(cookies) }, redirect: "manual", signal: AbortSignal.timeout(15_000) })
    const location = response.headers.get("location") ?? ""
    if (response.status === 200) {
      if (response.headers.get("content-type")?.split(";")[0]?.trim() === "text/html" && hasDashIdentity(await response.text())) {
        return { ok: true, note: `${origin}/ identified ${dashIdentity}` }
      }
      return { ok: false, note: `${origin}/ answered 200 without the signed-in Dash identity` }
    }
    if (response.status >= 300 && response.status < 400) return { ok: false, note: `${origin}/ redirected to ${new URL(location, origin).pathname}, so the session isn't signed in` }
    return { ok: false, note: `${origin}/ answered ${response.status}` }
  } catch (error) {
    return { ok: false, note: `${origin}/ didn't answer (${(error as Error).message})` }
  }
}
