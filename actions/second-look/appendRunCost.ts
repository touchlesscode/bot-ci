import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { homedir } from "node:os"
import { isModelHealth, type ModelHealth } from "./modelHealth.ts"
import type { RunCost } from "./runCostOf.ts"

/** where one line per Second Look run is kept for the usage dashboard: the box's shared data dir (what platform/runtime/src/dataDirOf.ts says, restated here because bot-ci-sync publishes this folder without platform/; the telemetry reader imports this one, and runCost.test.ts checks they agree) */
export const runCostLedgerPath = (environment: NodeJS.ProcessEnv = process.env) => join(environment.TOUCHLESS_DATA_DIR?.trim() || join(homedir(), ".local", "share", "touchlessbot"), "second-look", "ledger.jsonl")

/** A run can have spend, model health observations, or both. */
export type RunTelemetry = Pick<RunCost, "runId"> & Partial<Omit<RunCost, "runId">> & { modelHealth?: readonly ModelHealth[] }

/** One line of the shared Second Look ledger. */
export type RunCostRow = RunTelemetry & { at: number; repo: string; pr: number }

/**
 * appends one json line for a run to the ledger, once per run: a run id already in it is left alone. creates the
 * directory. returns whether a line was written; a ledger that can't be written is not an error for the relay
 */
export const appendRunCost = ({ row, path = runCostLedgerPath() }: { row: RunCostRow; path?: string }): boolean => {
  try {
    if (existsSync(path) && readFileSync(path, "utf8").includes(`"runId":${JSON.stringify(row.runId)}`)) return false
    mkdirSync(dirname(path), { recursive: true })
    const { at, repo, pr, headSha, tier, model, costUsd, runId } = row
    const modelHealth = row.modelHealth?.filter(isModelHealth).map(({ service, role, outcome }) => ({ service, role, outcome }))
    appendFileSync(path, `${JSON.stringify({ at, repo, pr, headSha, ...(tier ? { tier } : {}), model, costUsd, runId, ...(modelHealth?.length ? { modelHealth } : {}) })}\n`)
    return true
  } catch {
    return false
  }
}
