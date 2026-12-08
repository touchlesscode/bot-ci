// Only recognized OAuth error codes are safe to include in the public review.
const publicErrors = new Set(["invalid_request", "invalid_client", "invalid_grant", "unauthorized_client", "unsupported_grant_type", "invalid_scope", "invalid_target", "access_denied", "server_error", "temporarily_unavailable"])

/** a client-credentials access token for core-api, or why not */
export const coreApiTokenOf = async ({ fetch, authUrl, clientId, clientSecret, audience }: { fetch: typeof globalThis.fetch; authUrl: string; clientId: string; clientSecret: string; audience: string }) => {
  const response = await fetch(new URL("/oauth/token", authUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, audience }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = await response.json().catch(() => null) as { access_token?: unknown; error?: unknown } | null
  if (response.ok && typeof body?.access_token === "string" && body.access_token) return { token: body.access_token }
  const code = typeof body?.error === "string" && publicErrors.has(body.error) ? ` (${body.error})` : ""
  return { error: `auth answered ${response.status} without a token${code}` }
}
