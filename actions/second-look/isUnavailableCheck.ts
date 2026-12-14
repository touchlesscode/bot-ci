import { appSlugOf } from "./appSlugOf.ts"
import { appSlug, secondLookCheckName } from "./betaScopeNames.ts"
import type { CheckRunLike } from "./betaScopeTypes.ts"

/** A completed handoff from the App for this PR, including when several PRs share a head. */
export const isUnavailableCheck = (check: CheckRunLike, { repository, number, headSha, trustedSlug = appSlug, appId }: { repository: string; number: number; headSha: string; trustedSlug?: string; appId?: number }) => {
  if (check.name !== secondLookCheckName || check.head_sha !== headSha || appSlugOf(check) !== trustedSlug || appId !== undefined && check.app?.id !== appId) return false
  if (check.status !== "completed" || check.conclusion !== "neutral" || (check.output?.title ?? check.title) !== "Human review needed") return false
  const markers = [...(check.output?.summary ?? check.summary ?? "").matchAll(/^<!-- second-look-unavailable: ([\w.-]+\/[\w.-]+)#([1-9]\d*)@([a-f0-9]{40}) -->$/gm)]
  return markers.length === 1 && markers[0]?.[1]?.toLowerCase() === repository.toLowerCase() && Number(markers[0]?.[2]) === number && markers[0]?.[3] === headSha
}
