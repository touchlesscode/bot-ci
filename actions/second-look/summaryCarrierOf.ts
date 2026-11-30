import { commentMarker } from "./commentBodyOf.ts"
import { issueCommentsOf, type IssueComment } from "./issueCommentsOf.ts"

/** the slice of a github pull request review second look reads */
export type PullReview = { id: number; body?: string | null; html_url?: string; submitted_at?: string | null; user?: { login?: string } | null }

/** a text that carries second look's summary and its hidden markers (ledger, reviewed head, run id): where it is, its link and when it was last written */
export type SummaryCarrier = { kind: "comment" | "review"; body: string; url: string | undefined; at: number }

const timeOf = (text: string | null | undefined) => {
  const time = Date.parse(text ?? "")
  return Number.isFinite(time) ? time : 0
}

/**
 * the newest text carrying second look's summary, pure. an approval or a change request puts the whole summary in its
 * review body and posts no comment (commentBodyOf.ts), every other run edits the sticky comment, so the latest of the
 * two, whichever wrote last, is what the next run, the plan and the cost reader pick up from. only `authors`' count when given (a
 * login in the list, so nobody else can plant a "last reviewed" head); a review carries it by the marker too
 */
export const newestCarrierOf = ({ comments, reviews, authors, marker = commentMarker }: { comments: IssueComment[]; reviews: PullReview[]; authors?: string[]; marker?: string }): SummaryCarrier | undefined => {
  const mine = (login: string | undefined) => !authors || authors.includes(login ?? "")
  const carriers: SummaryCarrier[] = [
    ...comments.filter((comment) => comment.body?.includes(marker) && mine(comment.user?.login)).map((comment): SummaryCarrier => ({ kind: "comment", body: comment.body!, url: comment.html_url, at: timeOf(comment.updated_at ?? comment.created_at) })),
    ...reviews.filter((review) => review.body?.includes(marker) && mine(review.user?.login)).map((review): SummaryCarrier => ({ kind: "review", body: review.body!, url: review.html_url, at: timeOf(review.submitted_at) })),
  ]
  // a stable sort keeps the review after the comment on a tie, since a run posts its review first and its comment only when the review failed
  return carriers.sort((left, right) => left.at - right.at).at(-1)
}

/** every review on a pr, oldest first, 100 a page */
export const pullReviewsOf = async ({ token, repository, number, fetchImpl = fetch }: {
  token: string
  repository: string
  number: number
  fetchImpl?: typeof fetch
}): Promise<PullReview[]> => {
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" }
  const pageOf = async (page: number): Promise<PullReview[]> => {
    const response = await fetchImpl(`https://api.github.com/repos/${repository}/pulls/${number}/reviews?per_page=100&page=${page}`, { headers })
    if (!response.ok) throw new Error(`listing reviews answered ${response.status}`)
    const reviews = (await response.json()) as PullReview[]
    return reviews.length === 100 ? [...reviews, ...(await pageOf(page + 1))] : reviews
  }
  return pageOf(1)
}

/** the pr's newest summary carrier (newestCarrierOf), read through github: its comments and its reviews */
export const summaryCarrierOf = async ({ token, repository, number, authors, fetchImpl = fetch }: {
  token: string
  repository: string
  number: number
  authors: string[]
  fetchImpl?: typeof fetch
}): Promise<SummaryCarrier | undefined> => {
  const [comments, reviews] = await Promise.all([issueCommentsOf({ token, repository, number, fetchImpl }), pullReviewsOf({ token, repository, number, fetchImpl })])
  return newestCarrierOf({ comments, reviews, authors })
}
