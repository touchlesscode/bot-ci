import { reviewerLogins } from "../second-look/betaScopeNames.ts"
import type { ReviewLike } from "../second-look/betaScopeTypes.ts"
import type { GithubCall } from "./githubOf.ts"

/** The human review evidence for an explicit Second Look handoff. */
export type HandoffReview = "approved" | "previously_approved" | "changes_requested" | "restricted" | "pending"

const deciding = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"])
const writers = new Set(["write", "maintain", "admin"])

/** A teammate's effective approval must be on this head, after handoff, by a current repository writer. */
export const handoffReviewOf = async ({ github, repository, headSha, author, completedAt, reviews, previouslyApproved }: { github: GithubCall; repository: string; headSha: string; author?: string; completedAt?: string | null; reviews: ReviewLike[]; previouslyApproved?: true }): Promise<HandoffReview> => {
  const latest = new Map<string, ReviewLike>()
  for (const review of reviews) {
    const login = typeof review.user === "string" ? review.user : review.user?.login
    if (!login && review.state === "CHANGES_REQUESTED") return "changes_requested"
    if (deciding.has(review.state)) latest.set(login?.toLowerCase() ?? "", review)
  }
  if ([...latest.values()].some((review) => review.state === "CHANGES_REQUESTED")) return "changes_requested"
  if (previouslyApproved) return "previously_approved"

  const handedOffAt = Date.parse(completedAt ?? "")
  if (!author || !Number.isFinite(handedOffAt)) return "pending"
  for (const [login, review] of latest) {
    if (!/^[a-z0-9-]+$/.test(login) || login === author.toLowerCase() || reviewerLogins.includes(login) || typeof review.user !== "object" || review.user?.type !== "User") continue
    if (review.state !== "APPROVED" || review.commit_id !== headSha || !(Date.parse(review.submitted_at ?? "") > handedOffAt)) continue
    const permission = await github("GET", `/repos/${repository}/collaborators/${encodeURIComponent(login)}/permission`)
    if (permission.status === 200 && writers.has(permission.json?.permission)) return "approved"
  }
  return "pending"
}
