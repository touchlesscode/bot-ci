import type { Family, ProviderError } from "./types.ts"

const services = ["openai", "anthropic", "neuralwatt"] as const
const roles = ["tester", "reviewer"] as const
const outcomes = ["ok", "auth", "billing", "configuration", "api-credit-promo"] as const

/** The service that handled the call, which can differ from the CLI family. */
export type ModelService = typeof services[number]

/** A confirmed refusal before another service was tried in the same role. */
export type ModelServiceRefusal = { service: ModelService; error: ProviderError }

/** No model output, free-form error text, model names or credentials appear in this receipt. */
export type ModelHealth = { service: ModelService; role: typeof roles[number]; outcome: typeof outcomes[number] }

const known = <T extends string>(items: readonly T[], value: unknown): value is T => items.includes(value as T)

/** Validate data from the tester artifact and from the local ledger at their boundaries. */
export const isModelHealth = (value: unknown): value is ModelHealth => {
  if (!value || typeof value !== "object") return false
  const item = value as Record<string, unknown>
  return known(services, item.service) && known(roles, item.role) && known(outcomes, item.outcome)
}

/** Health evidence from one role's attempt, including refusals before it switched services. */
export const modelHealthOf = ({ family, role, service = family, priorServiceFailures = [], error, succeeded }: {
  family: Family
  role: ModelHealth["role"]
  service?: ModelService
  priorServiceFailures?: readonly ModelServiceRefusal[]
  error?: ProviderError
  succeeded: boolean
}): ModelHealth[] => {
  const refusalOf = ({ service, error }: ModelServiceRefusal) => ({
    service,
    role,
    outcome: service === "openai" && error.kind === "configuration" && error.message === "codex_byok_restricted_by_api_credit_promo" ? "api-credit-promo" : error.kind,
  })
  const observations = Array.isArray(priorServiceFailures)
    ? priorServiceFailures.flatMap(refusal => refusal?.error ? [refusalOf(refusal)] : [])
    : []
  if (error) observations.push(refusalOf({ service, error }))
  else if (succeeded) observations.push({ service, role, outcome: "ok" })
  return observations.filter(isModelHealth)
}

/** A separate marker at the end of the bot's summary, immediately after the existing run marker. */
export const modelHealthMarkerOf = (observations: readonly ModelHealth[]): string => {
  const tokens = observations.filter(isModelHealth).map(({ service, role, outcome }) => `${service}/${role}/${outcome}`)
  return tokens.length ? `<!-- second-look-model-health: ${tokens.join(" ")} -->` : ""
}

/** Read only the bounded trailing receipt. The relay verifies the carrier's GitHub author separately. */
export const modelHealthReceiptOf = (body: string) => {
  const match = /\n<!-- second-look-run: (\d+) -->\n<!-- second-look-model-health: ([a-z/ -]{1,2048}) -->$/.exec(body)
  if (!match) return undefined
  const observations = match[2]!.split(" ").map(token => {
    const [service, role, outcome, extra] = token.split("/")
    return extra === undefined ? { service, role, outcome } : undefined
  })
  return observations.every(isModelHealth) ? { runId: match[1]!, modelHealth: observations } : undefined
}
