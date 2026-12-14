import { cliNameOf } from "./cliNameOf.ts"
import type { ModelService, ModelServiceRefusal } from "./modelHealth.ts"
import type { AgentReport, Family, ProviderError, ReviewPlan, Verdict } from "./types.ts"
import type { AgentUsage } from "./usageOf.ts"

/** One reviewer's answer or the failure observed by the CLI adapter. */
export type Reviewed = {
  verdict?: Verdict
  error?: string
  outage?: ProviderError
  unavailable?: boolean
  usage?: AgentUsage
  service?: ModelService
  priorServiceFailures?: readonly ModelServiceRefusal[]
}

type ReviewResult = Reviewed & { reviewer: Family; note?: string; noTesters?: boolean }
const provider = { anthropic: "Anthropic", openai: "OpenAI", neuralwatt: "Neuralwatt" }
const refusalReason = {
  auth: "rejected the API credentials",
  billing: "reported a credit or quota limit",
  configuration: "rejected the API configuration",
}

/** Each provider has at most one turn on this head. A real decision always ends the run. */
export const reviewWithFallback = async ({ preferred, configured, neuralwatt = false, testers, reports, attempt }: {
  preferred: Family
  configured: (family: Family) => boolean
  neuralwatt?: boolean
  testers: ReviewPlan["testers"]
  reports: readonly AgentReport[]
  attempt: (reviewer: Family, service: ModelService) => Promise<Reviewed>
}): Promise<ReviewResult> => {
  const ran = reports.filter(report => report.status === "ran" && !report.providerError)
  if (testers === "run" && !ran.length) {
    return { reviewer: preferred, noTesters: true, error: "Neither tester returned a usable report." }
  }

  const notes: string[] = []
  if (testers === "run" && ran.length === 1) {
    const only = ran[0]!
    const missing = only.family === "openai" ? "anthropic" : "openai"
    const failed = reports.find(report => report.family === missing)
    const reason = failed?.providerError?.kind
    const name = only.service === "neuralwatt" ? "Neuralwatt" : provider[only.family]
    const absent = failed?.service === "neuralwatt" ? "Neuralwatt" : provider[missing]
    notes.push(`1 of 2 testers ran (${name}). ${absent} ${reason ? refusalReason[reason] : "was unavailable"}.`)
  }
  const order: ModelService[] = preferred === "openai"
    ? ["openai", "neuralwatt", "anthropic"]
    : ["anthropic", "openai", "neuralwatt"]
  const enabled = order.filter(service => service === "neuralwatt" ? neuralwatt : configured(service))
  let reviewer = preferred
  let result: Reviewed = { error: "No reviewer configured" }
  let outage: ProviderError | undefined
  const missed: string[] = []
  for (const service of enabled) {
    reviewer = service === "neuralwatt" ? "openai" : service
    result = { ...await attempt(reviewer, service), service }
    const name = service === "neuralwatt" ? "Neuralwatt" : cliNameOf(reviewer)
    if (result.verdict) {
      if (missed.length) notes.push(`${notes.length ? "" : missed.join(" and ") + " unavailable. "}${name} reviewed instead.`)
      return { ...result, reviewer, note: notes.join(" ") || undefined }
    }
    outage = result.outage ?? outage
    if (!result.outage && !result.unavailable) break
    missed.push(name)
  }
  return { ...result, outage, reviewer, note: notes.join(" ") || undefined }
}
