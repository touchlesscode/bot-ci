import { betaLabel } from "../second-look/betaScopeNames.ts"
import type { BetaSignals, ReviewLike } from "../second-look/betaScopeTypes.ts"
import { isUnavailableCheck } from "../second-look/isUnavailableCheck.ts"
import { secondLookGateOf, type GateVerdict } from "../second-look/secondLookVerdictOf.ts"
import { handoffReviewOf, type HandoffReview } from "./handoffReviewOf.ts"
import { attestationOf, type Attestation, type CheckRun } from "./attestationOf.ts"
import { everLabeledOf } from "./everLabeledOf.ts"
import type { GithubCall } from "./githubOf.ts"
import { harnessSignalsOf, type PullCommit } from "./harnessSignalsOf.ts"

export type Gathered = { headSha: string; author?: string; harnessSignals: string[]; attestation: Attestation; beta: BetaSignals; verdict: GateVerdict; handoffReview?: HandoffReview }

type Pull = { head?: { sha?: string }; user?: { login?: string }; labels?: { name?: string }[] }

const maxCommitPages = 3
const maxEvidencePages = 10

const completePagesOf = async <T>(github: GithubCall, path: string, first: T[] | undefined, itemsOf: (json: unknown) => T[] | undefined) => {
  if (!first || first.length < 100) return first
  const all = [...first]
  for (let page = 2; page <= maxEvidencePages; page += 1) {
    const result = await github("GET", `${path}&page=${page}`)
    const items = result.status === 200 ? itemsOf(result.json) : undefined
    if (!items) return undefined
    all.push(...items)
    if (items.length < 100) return all
  }
}

const checksOf = (json: unknown) => (json as { check_runs?: CheckRun[] } | null)?.check_runs
const reviewsOf = (json: unknown): ReviewLike[] | undefined => Array.isArray(json) ? json : undefined

/**
 * everything AI Provenance decides from, read fresh for the pr's current head
 * with the job token (read-only): its commits (up to github's 250), the check
 * runs and Second Look reviews on the head, its labels and label history, and
 * the repo's `second-look-mode` property (from the event when present).
 * throws when the pr itself can't be read.
 */
export const gatherProvenance = async ({ github, repository, number, appSlug, appId, repoProperties }: { github: GithubCall; repository: string; number: number; appSlug: string; appId?: number; repoProperties?: Record<string, unknown> }): Promise<Gathered> => {
  const pullResponse = await github("GET", `/repos/${repository}/pulls/${number}`)
  if (pullResponse.status !== 200) throw new Error(`reading ${repository}#${number} answered ${pullResponse.status}`)
  const pull = pullResponse.json as Pull
  const headSha = pull.head?.sha ?? ""

  const commits: PullCommit[] = []
  for (let page = 1; page <= maxCommitPages; page += 1) {
    const response = await github("GET", `/repos/${repository}/pulls/${number}/commits?per_page=100&page=${page}`)
    if (response.status !== 200) throw new Error(`listing ${repository}#${number}'s commits answered ${response.status}`)
    const batch = (response.json as { sha: string; commit?: { message?: string } }[]).map((commit) => ({ sha: commit.sha, message: commit.commit?.message ?? "" }))
    commits.push(...batch)
    if (batch.length < 100) break
  }

  const checksPath = `/repos/${repository}/commits/${headSha}/check-runs?filter=all&per_page=100`
  const checksResponse = await github("GET", checksPath)
  const firstChecks = checksResponse.status === 200 ? checksOf(checksResponse.json) : undefined
  const scope = { repository, number, trustedSlug: appSlug, appId }
  const reviewsPath = `/repos/${repository}/pulls/${number}/reviews?per_page=100`
  const reviewsResponse = await github("GET", reviewsPath)
  const firstReviews = reviewsResponse.status === 200 ? reviewsOf(reviewsResponse.json) : undefined
  const handoff = firstChecks?.some((run) => isUnavailableCheck(run, { ...scope, headSha }))
  const [completeChecks, completeReviews] = handoff ? await Promise.all([
    completePagesOf(github, checksPath, firstChecks, checksOf),
    completePagesOf(github, reviewsPath, firstReviews, reviewsOf),
  ]) : []
  const checkRuns = completeChecks ?? firstChecks ?? []
  const reviews = completeReviews ?? firstReviews ?? []
  const attestation = attestationOf(checkRuns, headSha, { appSlug, appId })
  const { verdict, unavailableCheck, previouslyApproved } = secondLookGateOf(checkRuns, reviews, headSha, scope)

  const events = await github("GET", `/repos/${repository}/issues/${number}/events?per_page=100`)
  const recorded = events.status === 200 && everLabeledOf(events.json as { event?: string; label?: { name?: string } }[], betaLabel)
  let repoProperty = typeof repoProperties?.["second-look-mode"] === "string" ? (repoProperties["second-look-mode"] as string) : undefined
  if (repoProperty === undefined) {
    const properties = await github("GET", `/repos/${repository}/properties/values`)
    const entry = properties.status === 200 ? (properties.json as { property_name?: string; value?: unknown }[]).find((property) => property.property_name === "second-look-mode") : undefined
    repoProperty = typeof entry?.value === "string" ? entry.value : undefined
  }
  const beta: BetaSignals = { attestationLane: attestation.attested ? attestation.lane : undefined, repoProperty, labels: (pull.labels ?? []).map((label) => label.name ?? ""), recorded }

  const author = pull.user?.login
  const gathered: Gathered = { headSha, author, harnessSignals: harnessSignalsOf({ commits, author }), attestation, beta, verdict }
  if (!unavailableCheck) return gathered
  if ((unavailableCheck.output?.summary ?? unavailableCheck.summary)?.includes("second-look-handoff-restricted")) return { ...gathered, handoffReview: "restricted" }
  if (!completeChecks || !completeReviews) return { ...gathered, handoffReview: "pending" }
  const handoffReview = await handoffReviewOf({ github, repository, headSha, author, completedAt: unavailableCheck.completed_at, reviews, previouslyApproved })
  return { ...gathered, handoffReview }
}
