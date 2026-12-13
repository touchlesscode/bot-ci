import { appSlugOf } from "./appSlugOf.ts"
import { appSlug, betaExternalId, reviewerLogins, secondLookCheckName } from "./betaScopeNames.ts"
import type { CheckRunLike, ReviewLike, SecondLookVerdict } from "./betaScopeTypes.ts"
import { reviewAttemptOf } from "./reviewAttemptOf.ts"

/** The full head Second Look says it reviewed, independent of GitHub's review commit association. */
export const reviewedShaOf = (body?: string | null) => {
  const markers = [...(body ?? "").matchAll(/^<!-- second-look-reviewed: ([a-f0-9]{40})(?: tier=\d)? -->$/gm)]
  return markers.length === 1 ? markers[0]?.[1] : undefined
}

/** The review and the App's own check underlying a room's report. */
export type ReviewReceipt = { verdict: SecondLookVerdict; checkId?: number; reviewId?: number; reviewedHead?: string; reason?: string; blocked?: true }

/** The newest App check and Second Look's explicit verdict on the exact head. GitHub lists check runs newest first. */
export const reviewReceiptOf = (checks: CheckRunLike[], reviews: ReviewLike[], head: string): ReviewReceipt => {
  const runs = checks.filter(run => run.name === secondLookCheckName && run.head_sha === head && appSlugOf(run) === appSlug)
  const check = runs[0]
  const verdicts = reviews.filter(review => {
    const login = (typeof review.user === "string" ? review.user : review.user?.login ?? "").toLowerCase()
    return reviewerLogins.includes(login) && review.commit_id === head && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)
  })
  const latest = verdicts.at(-1)
  const markerOf = (review: ReviewLike) => review.reviewedHead ?? reviewedShaOf(review.body)
  const marker = latest && markerOf(latest)
  const current = verdicts.findLast(review => markerOf(review) === head || review.state === "DISMISSED" || review.state === "CHANGES_REQUESTED" && !markerOf(review))
  const receipt = { checkId: check?.id, reviewId: latest?.id, reviewedHead: marker }
  const pending = (reason: string, blocked?: true): ReviewReceipt => ({ ...receipt, verdict: "pending", reason, ...(blocked ? { blocked } : {}) })
  if (!check || check.status !== "completed") return pending(check ? "review is running" : "no current review check")
  const title = check.output?.title ?? check.title
  const attempt = reviewAttemptOf({ ...check, title, summary: check.output?.summary ?? check.summary })
  const evidence = check.id ? ` (check #${check.id})` : ""
  if (attempt === "configuration") return pending(`OpenAI refused Second Look’s Codex API-key configuration${evidence}. Ask the Second Look maintainer to verify the OpenAI credential route before requesting review again`, true)
  if (attempt === "provider") {
    const service = /^Didn't review: (OpenAI|Anthropic)\b/.exec(title ?? "")?.[1] ?? "The configured provider"
    return pending(`${service} refused Second Look${evidence}. Ask the Second Look maintainer to check the provider and request review again once it is available`, true)
  }
  if (attempt === "transient") {
    return runs.length >= 3
      ? pending(`Second Look failed after ${runs.length} attempts${evidence}. A maintainer needs to check the run before retrying`, true)
      : pending(`could not review${evidence}`)
  }
  if (["failure", "action_required"].includes(check.conclusion ?? "") || current?.state === "CHANGES_REQUESTED") return { ...receipt, verdict: "changes_requested" }
  if (check.conclusion !== "success" || check.external_id !== betaExternalId || title && title !== "Approved" || !check.id || latest?.state !== "APPROVED" || !latest.id || marker !== head) return pending(marker && marker !== head ? `review marker names an earlier head (${marker.slice(0, 7)})` : "no current approval")
  const reviewedId = /(?:^|\n)\[The review\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+#pullrequestreview-(\d+)\)\s*$/.exec(check.output?.summary ?? check.summary ?? "")?.[1]
  const started = Date.parse(check.startedAt ?? check.started_at ?? "")
  const submitted = Date.parse(latest.submittedAt ?? latest.submitted_at ?? "")
  if (reviewedId && Number(reviewedId) !== latest.id || submitted < started) return pending("approval predates or belongs to a different review check")
  return { verdict: "approved", checkId: check.id, reviewId: latest.id, reviewedHead: head }
}
