import { commentMarker, runMarkerOf } from "./commentBodyOf.ts"
import { ledgerCommentOf, ledgerOf } from "./ledgerOf.ts"
import { modelHealthMarkerOf, type ModelHealth } from "./modelHealth.ts"
import { policyRationaleMarker } from "./policyRationale.ts"
import { postStickyComment } from "./postStickyComment.ts"
import { lastReviewOf, reviewedMarkerOf } from "./reviewPlanOf.ts"
import { posterLogin } from "./reviewerLogins.ts"
import { sendCheckRun } from "./sendCheckRun.ts"

/** Preserve review history without making a new decision. Only the App check authenticates a handoff. */
export const handOffReview = async ({
  repository, number, head, author, postToken, appToken, checkToken, checkRunId,
  earlier, rationaleAsked, restricted, modelHealth, runId,
}: {
  repository: string; number: number; head: string; author: string
  postToken: string; appToken: string; checkToken: string; checkRunId?: string
  earlier?: string; rationaleAsked: boolean; restricted: boolean; modelHealth: ModelHealth[]; runId?: string
}) => {
  const message = "I couldn’t review `" + head.slice(0, 7) + "`. Please have a teammate review this commit before merging." +
    (restricted ? " A tech lead must also approve the risk-tier override." : "")
  const marker = "<!-- second-look-unavailable: " + repository + "#" + number + "@" + head + " -->"
  const summary = [message, marker, restricted ? "<!-- second-look-handoff-restricted -->" : ""].filter(Boolean).join("\n")
  const previous = lastReviewOf(earlier)
  const ledger = ledgerOf(earlier)
  const body = [
    commentMarker, message, marker, rationaleAsked ? policyRationaleMarker : "",
    ledger.length ? ledgerCommentOf(ledger) : "", previous ? reviewedMarkerOf(previous) : "",
    runId ? runMarkerOf(runId) : "", modelHealthMarkerOf(modelHealth),
  ].filter(Boolean).join("\n")
  const pull = "https://api.github.com/repos/" + repository + "/pulls/" + number
  const headers = { authorization: "Bearer " + appToken, accept: "application/vnd.github+json" }
  // An older workflow must not overwrite a newer head's summary or clear its request.
  const current = await fetch(pull, { headers })
  if (!current.ok) throw new Error("Could not verify PR head before handoff")
  const state = await current.json() as { head?: { sha?: string }; requested_reviewers?: { login: string }[] }
  if (state.head?.sha !== head) {
    if (checkToken && checkRunId) await sendCheckRun({ token: checkToken, repository, id: checkRunId, body: {
      status: "completed", conclusion: "cancelled", output: { title: "Superseded", summary: "The PR head changed." },
    } })
    return
  }
  console.log(body)
  const url = await postStickyComment({ token: postToken, repository, number, author, marker: commentMarker, body })
  console.log("second look comment: " + url)
  if (checkToken && checkRunId) await sendCheckRun({ token: checkToken, repository, id: checkRunId, body: {
    status: "completed", conclusion: "neutral", output: { title: "Human review needed", summary },
  } })
  if (state.requested_reviewers?.some(({ login }) => login === posterLogin)) {
    const removed = await fetch(pull + "/requested_reviewers", {
      method: "DELETE", headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ reviewers: [posterLogin] }),
    }).catch(() => undefined)
    if (!removed?.ok) console.log("::warning::Couldn't clear Second Look's pending review request")
  }
}
