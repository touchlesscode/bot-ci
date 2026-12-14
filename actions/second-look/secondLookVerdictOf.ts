import { appSlugOf } from "./appSlugOf.ts"
import { appSlug, betaExternalId, reviewerLogins, secondLookCheckName } from "./betaScopeNames.ts"
import type { CheckRunLike, ReviewLike, SecondLookVerdict } from "./betaScopeTypes.ts"
import { isUnavailableCheck } from "./isUnavailableCheck.ts"
import { reviewAttemptOf } from "./reviewAttemptOf.ts"
import { reviewReceiptOf } from "./reviewReceiptOf.ts"

/** AI Provenance also distinguishes an explicit handoff to a human reviewer. */
export type GateVerdict = SecondLookVerdict | "unavailable"

type PullContext = { repository: string; number: number; trustedSlug: string; appId?: number }
type GateEvidence = { verdict: GateVerdict; unavailableCheck?: CheckRunLike; previouslyApproved?: true }

const loginOf = (user: ReviewLike["user"]) => (typeof user === "string" ? user : user?.login ?? "").toLowerCase()

/**
 * second look's verdict on `headSha`, for a gate on a beta-enabled pr. its latest *Second Look (beta)* check on that
 * sha decides (github lists check runs newest first; only the touchless bot app's count), and its own review on that
 * sha can only make it stricter:
 * - no check on the sha, or one still running → pending (a capped or not-yet-dispatched head stays here)
 * - green → approved, unless its review on the sha requested changes. only a beta-enabled run's check (its
 *   `external_id` is `betaExternalId`) can approve; any other green check is informational → pending
 * - red (failure, action_required) → changes_requested
 * - a trusted, PR-bound neutral handoff → unavailable, unless an earlier decisive verdict still stands
 * - other neutral, cancelled, skipped, timed out → pending
 * `checkRuns` and `reviews` are github's objects or the flattened `{ app_slug, user: login }` shapes; a flattened
 * check run must keep `external_id`, or it never approves.
 */
export const secondLookGateOf = (checkRuns: CheckRunLike[], reviews: ReviewLike[], headSha: string, pull?: PullContext): GateEvidence => {
  const runs = checkRuns.filter((run) => run.name === secondLookCheckName && run.head_sha === headSha && appSlugOf(run) === (pull?.trustedSlug ?? appSlug) && (pull?.appId === undefined || run.app?.id === pull.appId))
  const check = runs[0]
  if (!check || (check.status != null && check.status !== "completed") || check.conclusion === null) return { verdict: "pending" }
  const review = reviews.filter((entry) => reviewerLogins.includes(loginOf(entry.user)) && entry.commit_id === headSha && ["APPROVED", "CHANGES_REQUESTED"].includes(entry.state)).at(-1)
  if (check.conclusion === "failure" || check.conclusion === "action_required") return { verdict: "changes_requested" }
  if (pull && check.external_id === betaExternalId && isUnavailableCheck(check, { ...pull, headSha })) {
    const prior = runs.slice(1).find((run) => run.status === "completed" && run.external_id === betaExternalId && (
      run.conclusion === "success" && reviewReceiptOf([run], reviews, headSha).verdict === "approved" ||
      ["failure", "action_required"].includes(run.conclusion ?? "") && !reviewAttemptOf({ ...run, title: run.output?.title ?? run.title, summary: run.output?.summary ?? run.summary })
    ))
    if (prior && prior.conclusion !== "success") return { verdict: "changes_requested" }
    return { verdict: "unavailable", unavailableCheck: check, ...(prior ? { previouslyApproved: true } : {}) }
  }
  if (check.conclusion !== "success") return { verdict: "pending" }
  if (review?.state === "CHANGES_REQUESTED") return { verdict: "changes_requested" }
  return { verdict: check.external_id === betaExternalId ? "approved" : "pending" }
}

/** The gate verdict without its handoff evidence. */
export const secondLookVerdictOf = (checkRuns: CheckRunLike[], reviews: ReviewLike[], headSha: string, pull?: PullContext) => secondLookGateOf(checkRuns, reviews, headSha, pull).verdict
