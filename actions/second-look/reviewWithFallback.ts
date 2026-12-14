import { cliNameOf } from "./cliNameOf.ts"
import type { ModelService, ModelServiceRefusal } from "./modelHealth.ts"
import type { AgentReport, Family, ProviderError, ReviewPlan, Verdict } from "./types.ts"
import type { AgentUsage } from "./usageOf.ts"

/** One reviewer's answer or the failure observed by the CLI adapter. */
export type Reviewed = {
  verdict?: Verdict
  error?: string
  outage?: ProviderError
  usage?: AgentUsage
  service?: ModelService
  priorServiceFailures?: readonly ModelServiceRefusal[]
}

type ReviewResult = Reviewed & { reviewer: Family; note?: string; noTesters?: boolean }
const provider = { anthropic: "Anthropic", openai: "OpenAI" }
const refusalReason = {
  auth: "rejected the API credentials",
  billing: "reported a credit or quota limit",
  configuration: "rejected the API configuration",
}

/** Require a tester report when planned. Only an explicit provider refusal can switch reviewers. */
export const reviewWithFallback = async ({ preferred, configured, testers, reports, attempt }: {
  preferred: Family
  configured: (family: Family) => boolean
  testers: ReviewPlan["testers"]
  reports: readonly AgentReport[]
  attempt: (reviewer: Family) => Promise<Reviewed>
}): Promise<ReviewResult> => {
  const ran = reports.filter(report => report.status === "ran" && !report.providerError)
  if (testers === "run" && !ran.length) {
    return { reviewer: preferred, noTesters: true, error: "Neither tester returned a usable report. Please rerun Second Look once a tester is available." }
  }

  const notes: string[] = []
  if (testers === "run" && ran.length === 1) {
    const only = ran[0]!.family
    const missing = only === "openai" ? "anthropic" : "openai"
    const reason = reports.find(report => report.family === missing)?.providerError?.kind
    notes.push(`1 of 2 testers ran (${provider[only]}). ${provider[missing]} ${reason ? refusalReason[reason] : "was unavailable"}.`)
  }
  let reviewer = preferred
  let result = await attempt(reviewer)
  const other = preferred === "openai" ? "anthropic" : "openai"
  if (result.outage && !result.verdict && configured(other)) {
    const refusal = result.outage
    reviewer = other
    result = await attempt(reviewer)
    // A timeout or invalid answer from the alternate leaves the first outage unresolved.
    if (!result.verdict && !result.outage) result = { ...result, outage: refusal }
    if (ran.length === 1 && ran[0]!.family === other && result.verdict && notes.length) {
      notes.push(`${cliNameOf(other)} reviewed instead.`)
    } else {
      notes.push(`${cliNameOf(preferred)} was unavailable. ${cliNameOf(other)} ${result.verdict ? "reviewed instead" : "also couldn't finish"}.`)
    }
  }
  return { ...result, reviewer, note: notes.join(" ") || undefined }
}
