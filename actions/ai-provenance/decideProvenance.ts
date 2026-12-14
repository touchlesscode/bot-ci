import type { Attestation } from "./attestationOf.ts"
import type { GateVerdict } from "../second-look/secondLookVerdictOf.ts"
import type { HandoffReview } from "./handoffReviewOf.ts"

/** the failure text for a harness-made pr without a current attestation (exact; people search for it) */
export const outsideMcpFailure = "made by a personal harness outside the touchless-bot MCP: resubmit with open_pr / update_pr"

export type ProvenanceMode = "evaluate" | "enforce"

export type ProvenanceInput = { harnessSignals: string[]; attestation: Attestation; betaEnabled: boolean; verdict: GateVerdict; handoffReview?: HandoffReview; mode: ProvenanceMode }

export type ProvenanceDecision = { state: "success" | "failure" | "neutral" | "pending"; title: string; would?: "failure" | "pending" }

/**
 * the check's outcome:
 * 1. harness-made (any signal) without the App's attestation on the current
 *    head → failure, with `outsideMcpFailure`;
 * 2. in Second Look's scope (`betaEnabled`) → pending until Second Look has a verdict on the head;
 *    approved passes, changes requested fails, and unavailable needs an eligible human approval;
 * 3. otherwise success (human-made prs pass at once).
 * in `evaluate` mode nothing blocks or waits: a failure or pending becomes
 * neutral, and `would` says what enforce would have done.
 */
export const decideProvenance = ({ harnessSignals, attestation, betaEnabled, verdict, handoffReview, mode }: ProvenanceInput): ProvenanceDecision => {
  const harness = harnessSignals.length > 0
  const decided: ProvenanceDecision =
    harness && !attestation.attested ? { state: "failure", title: outsideMcpFailure }
    : betaEnabled && verdict === "pending" ? { state: "pending", title: "PR in Second Look's scope: waiting for Second Look's verdict on this head" }
    : betaEnabled && verdict === "changes_requested" ? { state: "failure", title: "PR in Second Look's scope: Second Look requested changes on this head; address them and push (then update_pr if a harness made it)" }
    : betaEnabled && verdict === "unavailable" && handoffReview === "changes_requested" ? { state: "failure", title: "Second Look is unavailable and this PR has unresolved change requests" }
    : betaEnabled && verdict === "unavailable" && handoffReview === "restricted" ? { state: "failure", title: "Second Look is unavailable and the PR still needs a risk-tier override from a tech lead" }
    : betaEnabled && verdict === "unavailable" && handoffReview === "previously_approved" ? { state: "success", title: "Second Look's earlier approval of this head still stands" }
    : betaEnabled && verdict === "unavailable" && handoffReview === "approved" ? { state: "success", title: "An eligible teammate approved this head after Second Look handed off the review" }
    : betaEnabled && verdict === "unavailable" ? { state: "failure", title: "Second Look is unavailable. Have an eligible teammate approve this exact head, then re-run AI Provenance" }
    : betaEnabled ? { state: "success", title: harness ? "attested through the touchless-bot MCP, and Second Look approved this head" : "Second Look approved this head" }
    : harness ? { state: "success", title: "harness-made and attested through the touchless-bot MCP" }
    : { state: "success", title: "no coding-agent signals: human-made" }
  if (mode === "enforce" || decided.state === "success") return decided
  return { state: "neutral", title: `evaluate mode, not blocking: ${decided.title}`, would: decided.state as "failure" | "pending" }
}
