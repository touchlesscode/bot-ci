import type { ReviewEvent } from "./reviewEventOf.ts"

/**
 * whether the review's own body is where the summary lives, so no sticky comment is posted. true for an approval or
 * change request that was posted (even one github turned into a comment); false for a comment-only review and for a
 * review that wasn't posted, where the sticky comment carries the summary
 */
export const summaryCarriedByReviewOf = ({ event, posted }: { event: ReviewEvent; posted: unknown | null }): boolean => event !== "COMMENT" && posted !== null
