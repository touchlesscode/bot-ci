#!/usr/bin/env node
/**
 * second look's wrap-up when a run ended without a review (and wasn't cancelled): the relay already
 * told the pr a review is coming, so this says it isn't, with a link to the run, as a comment review
 * (a plain pr comment when a review can't be posted). a comment review clears a pending review request, and it stays
 * cleared: second look never asks for itself, so whoever wants the review asks again. best effort. skipped when the
 * reviewer already said why the run ended (alreadyToldOf: a provider outage it failed the run over).
 *
 *   node notifyUnfinished.ts
 *
 * env: SECOND_LOOK_POST_TOKEN (clanker-in-chief's PAT) or GITHUB_TOKEN (the app, issues + pull requests write),
 * SECOND_LOOK_REPOSITORY (validated by prepare), SECOND_LOOK_NUMBER, SECOND_LOOK_RESULT, SECOND_LOOK_STAGE,
 * GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID. SECOND_LOOK_EXPECTED_HEAD limits the reply to that live
 * head and uses a conversation comment so an exact-head retry cannot clear a newer review request.
 */
import { runMarkerOf } from "./commentBodyOf.ts"
import { pullReviewsOf } from "./summaryCarrierOf.ts"
import { unfinishedReplyOf } from "./unfinishedReplyOf.ts"

/**
 * whether this run's reviewer already told the pr why it ended (its summary carries `runMarkerOf(runId)`, in its sticky
 * comment or, for an approval or a change request, in its review's body): a provider outage fails the reviewer job on
 * purpose, after saying so, and Wrap Up shouldn't add a vaguer second reply. only comments touched in the last
 * `withinMs` are read (github's `since`), so the sticky comment edited by this run is found without paging a long pr;
 * the reviews have no such filter, so every one is read. a read that fails answers false, so the pr is told at least once
 */
export const alreadyToldOf = async ({ token, repository, number, runId, now = Date.now(), withinMs = 3 * 60 * 60_000, fetchImpl = fetch }: {
  token: string
  repository: string
  number: number
  runId: string
  now?: number
  withinMs?: number
  fetchImpl?: typeof fetch
}) => {
  if (!runId) return false
  const since = new Date(now - withinMs).toISOString()
  const response = await fetchImpl(`https://api.github.com/repos/${repository}/issues/${number}/comments?since=${encodeURIComponent(since)}&per_page=100`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } }).catch(() => undefined)
  if (!response?.ok) return false
  const comments = (await response.json().catch(() => [])) as { body?: string | null }[]
  if (Array.isArray(comments) && comments.some((comment) => comment.body?.includes(runMarkerOf(runId)))) return true
  const reviews = await pullReviewsOf({ token, repository, number, fetchImpl }).catch(() => [])
  return reviews.some((review) => review.body?.includes(runMarkerOf(runId)))
}

/**
 * posts `body` on the pr with `postToken`: a comment review, or a plain comment when that's refused. returns how it
 * replied, or skips when an exact-head request no longer matches; throws when no reply went through
 */
export const notifyUnfinished = async ({ postToken, repository, number, body, expectedHead, fetchImpl = fetch }: {
  postToken: string
  repository: string
  number: number
  body: string
  expectedHead?: string
  fetchImpl?: typeof fetch
}) => {
  const api = `https://api.github.com/repos/${repository}`
  const headers = { authorization: `Bearer ${postToken}`, accept: "application/vnd.github+json" }
  const post = (path: string, payload: unknown) =>
    fetchImpl(`${api}/${path}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  let review: Response | undefined
  if (expectedHead) {
    const current = await fetchImpl(`${api}/pulls/${number}`, { headers }).catch(() => undefined)
    const pull = current?.ok ? await current.json().catch(() => undefined) as { state?: string; head?: { sha?: string } } | undefined : undefined
    if (pull?.state !== "open" || pull.head?.sha !== expectedHead) return "skipped" as const
  } else {
    review = await post(`pulls/${number}/reviews`, { event: "COMMENT", body })
    if (review.ok) return "review" as const
  }
  const comment = await post(`issues/${number}/comments`, { body: expectedHead ? `This run was for commit \`${expectedHead.slice(0, 7)}\`.\n\n${body}` : body })
  if (!comment.ok) throw new Error(`replying answered ${review ? `${review.status}, then ` : ""}${comment.status}`)
  return "comment" as const
}

const main = async () => {
  const postToken = process.env.SECOND_LOOK_POST_TOKEN || process.env.GITHUB_TOKEN || ""
  const repository = process.env.SECOND_LOOK_REPOSITORY ?? ""
  const number = process.env.SECOND_LOOK_NUMBER ?? ""
  if (!postToken || !repository || !/^\d+$/.test(number)) return console.log("second look: no token or pr to tell, skipping the reply")
  if (await alreadyToldOf({ token: postToken, repository, number: Number(number), runId: process.env.GITHUB_RUN_ID ?? "" })) return console.log("second look: the reviewer already told the PR why this run ended, no second reply")
  const detailsUrl = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  const body = unfinishedReplyOf({ result: process.env.SECOND_LOOK_RESULT || "failure", stage: process.env.SECOND_LOOK_STAGE || "review", detailsUrl })
  const replied = await notifyUnfinished({ postToken, repository, number: Number(number), body, expectedHead: process.env.SECOND_LOOK_EXPECTED_HEAD })
  if (replied === "skipped") return console.log("second look: the requested head is no longer current or couldn't be verified, skipping the reply")
  console.log(`second look: told ${repository}#${number} the run didn't finish${replied === "review" ? " (comment review)" : ""}`)
}

if (import.meta.main) main().catch((error: Error) => console.log(`::warning title=Second Look::couldn't tell the PR the run didn't finish: ${error.message}`))
