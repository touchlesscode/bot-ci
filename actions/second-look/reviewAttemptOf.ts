/** The provider code for a Codex account that cannot use the configured API-key route. */
export const codexKeyRouteRefusal = "codex_byok_restricted_by_api_credit_promo"

/** Identify failed review attempts using the App's published check outcome. */
export const reviewAttemptOf = ({ status, conclusion, title, summary }: { status?: string | null; conclusion: string | null; title?: string | null; summary?: string | null }) => {
  if (status !== "completed") return
  if (conclusion === "failure" && title === "No tester report") return "transient"
  if (conclusion === "neutral" && title === "Couldn't review" || ["neutral", "failure"].includes(conclusion ?? "") && title?.startsWith("Didn't review:")) {
    if (summary?.includes(codexKeyRouteRefusal)) return "configuration"
    if (title?.startsWith("Didn't review:")) return "provider"
    return "transient"
  }
}
