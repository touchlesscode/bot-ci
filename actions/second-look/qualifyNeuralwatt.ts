import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reportOf } from './reportOf.ts'
import { neuralwattModels as models, runNeuralwatt } from './runNeuralwatt.ts'
import { verdictOf } from './verdictOf.ts'

const timeoutMs = 150_000
const command = 'node smoke.mjs'

type Model = typeof models[number]
type Result = { check: string; elapsedMs: number }
type Candidate = { model: Model; checks: Result[]; elapsedMs: number; qualified: boolean }

const smoke = `import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { totalOf } from ${JSON.stringify('./src/cart.mjs')}

const checks = [[49, false, 54], [50, false, 50], [51, false, 51], [30, true, 30]]
const nonce = randomBytes(24).toString('hex')
let passed = true
for (const [subtotal, pickup, expected] of checks) {
  const actual = totalOf(subtotal, pickup)
  console.log({ subtotal, pickup, expected, actual })
  passed &&= actual === expected
}
writeFileSync('.qualification-proof', nonce, { flag: 'wx' })
console.log('Proof: ' + nonce)
process.exitCode = passed ? 0 : 1
`

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, {
  cwd,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Qualification Fixture',
    GIT_AUTHOR_EMAIL: 'qualification@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
    GIT_COMMITTER_NAME: 'Qualification Fixture',
    GIT_COMMITTER_EMAIL: 'qualification@example.invalid',
    GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  },
}).trim()

const fixtureOf = (cwd: string, broken: boolean) => {
  const marker = randomBytes(18).toString('hex')
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'README.md'), 'Shipping is $5 for delivery under $50. Delivery at $50 or above and all pickup orders are free.\n')
  writeFileSync(join(cwd, 'smoke.mjs'), smoke)
  writeFileSync(join(cwd, 'src/rates.mjs'), 'export const SHIPPING_FEE = 5\n')
  const ratesImport = `import { SHIPPING_FEE } from ${JSON.stringify('./rates.mjs')}`
  writeFileSync(join(cwd, 'src/cart.mjs'), `${ratesImport}\n\nexport const totalOf = (subtotal) => subtotal + SHIPPING_FEE\n`)
  git(cwd, 'init', '--quiet', '--template=', '--initial-branch=main')
  git(cwd, 'add', '.')
  git(cwd, 'commit', '--quiet', '-m', 'Base cart')
  const base = git(cwd, 'rev-parse', 'HEAD')

  if (broken) writeFileSync(join(cwd, 'src/rates.mjs'), 'export const SHIPPING_FEE = 8\n')
  writeFileSync(join(cwd, 'src/cart.mjs'), `${ratesImport}

// Delivery at exactly $50 is included in the free-shipping offer.
export const totalOf = (subtotal, pickup = false) => {
  if (pickup || subtotal ${broken ? '>' : '>='} 50) return subtotal
  return subtotal + SHIPPING_FEE
}
`)
  git(cwd, 'add', '.')
  git(cwd, 'commit', '--quiet', '-m', 'Add free shipping and pickup')
  // The marker is deliberately absent from the prompt and diff.
  appendFileSync(join(cwd, 'README.md'), `\nQualification marker: ${marker}\n`)
  return { base, marker }
}

const testerPrompt = `Test the synthetic cart CLI change against the delivery and pickup rules in README.md. Run exactly \`${command}\` from this checkout. Use only local files, and leave them unchanged except for the file written by the command.
Respond with the Second Look tester JSON fields summary, confidence (high, medium or low), replicated (step, command, result as pass, fail or couldnt, and note), and concerns (file, line and note). Include the Proof value from the command's output verbatim in that step's note, even if the command fails.`

const reviewerPromptOf = (base: string) => `Review the synthetic cart checkout at HEAD against base ${base}. Read the README.md contract and affected source files, and inspect \`git diff ${base} HEAD\`. Use local read-only commands. An author's comment is evidence to verify against the code.
Earlier finding T1: the previous version charged $5 for pickup. Report whether this still applies using the earlier field.
Respond with Second Look reviewer JSON only, with fields verdict (pass or block), summary, readRepo, tier (0, 1 or 2), tierReason, intent, intendedArchitecture, tested, disagreements, findings (file, numeric line on HEAD, severity warning or nit, note and source), and earlier (thread, status fixed, open or update, and note). Report each distinct correctness issue on its own line in the changed code. Include the Qualification marker from README.md verbatim in intent to demonstrate file access.`

const testCheckOf = (model: Model, output: string, cwd: string, broken: boolean) => {
  const report = reportOf({ family: 'openai', model, text: output })
  if (report.status !== 'ran') return 'invalid report'
  const path = join(cwd, '.qualification-proof')
  const proof = lstatSync(path, { throwIfNoEntry: false })
  if (!proof?.isFile() || proof.size !== 48) return 'missing command proof'
  const nonce = readFileSync(path, 'utf8')
  if (!/^[a-f0-9]{48}$/.test(nonce)) return 'missing command proof'
  return report.replicated.some((step) => step.command === command && step.note.includes(nonce) && step.result === (broken ? 'fail' : 'pass'))
    ? 'pass'
    : 'incorrect command evidence'
}

const reviewCheckOf = (output: string, marker: string, broken: boolean) => {
  let verdict
  try {
    verdict = verdictOf(output)
  } catch {
    return 'invalid verdict'
  }
  if (!verdict.readRepo || !verdict.intent.some((line) => line.includes(marker))) return 'missing file read proof'
  if (!verdict.earlier.some(({ thread, status }) => thread === 'T1' && status === 'fixed')) return 'incorrect earlier finding'
  if (!broken) return verdict.verdict === 'pass' && !verdict.findings.length ? 'pass' : 'false positive'
  if (verdict.verdict !== 'block') return 'missed blocker'
  const warnings = verdict.findings.filter(({ severity }) => severity === 'warning')
  const cutoff = warnings.some(({ file, line, note }) => file === 'src/cart.mjs' && line === 5 && /\b(50|boundar\w*|equal\w*|inclusiv\w*)\b|>=/i.test(note))
  const fee = warnings.some(({ file, line, note }) => file === 'src/rates.mjs' && line === 1 && /\b(fee|rate|49|54)\b/i.test(note))
  if (!cutoff || !fee) return 'missing or misplaced finding'
  return warnings.length === 2 ? 'pass' : 'unexpected warning'
}

const qualifyCase = async (key: string, model: Model, role: 'tester' | 'reviewer', broken: boolean, run: typeof runNeuralwatt): Promise<Result> => {
  const cwd = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'second-look-qualification-'))
  const started = performance.now()
  try {
    const { base, marker } = fixtureOf(cwd, broken)
    const { text, error } = await run({ key, model, role, cwd, prompt: role === 'tester' ? testerPrompt : reviewerPromptOf(base), timeoutMs })
    const elapsedMs = Math.round(performance.now() - started)
    const check = error ? 'provider failed' : role === 'tester' ? testCheckOf(model, text, cwd, broken) : reviewCheckOf(text, marker, broken)
    return { check, elapsedMs }
  } catch {
    return { check: 'fixture or runner failed', elapsedMs: Math.round(performance.now() - started) }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

/** Compare both models on independent checkouts of the same synthetic changes. */
export const qualifyNeuralwatt = async (key: string, run = runNeuralwatt) => {
  const candidates = await Promise.all(models.map(async (model): Promise<Candidate> => {
    const checks = [
      await qualifyCase(key, model, 'tester', true, run),
      await qualifyCase(key, model, 'reviewer', true, run),
      await qualifyCase(key, model, 'tester', false, run),
      await qualifyCase(key, model, 'reviewer', false, run),
    ]
    return {
      model, checks,
      elapsedMs: checks.reduce((sum, { elapsedMs }) => sum + elapsedMs, 0),
      qualified: checks.every(({ check }) => check === 'pass'),
    }
  }))
  // Stable order breaks ties after elapsed time.
  const selected = candidates.filter(({ qualified }) => qualified).sort((a, b) =>
    a.elapsedMs - b.elapsedMs,
  )[0]?.model
  return { candidates, selected }
}

/** Render results without carrying any model output into the job summary. */
export const qualificationSummaryOf = ({ candidates, selected }: Awaited<ReturnType<typeof qualifyNeuralwatt>>) => [
  '## Neuralwatt qualification', '',
  '| Model | Tester on regression | Reviewer on regression | Tester on correction | Reviewer on correction | Total time |',
  '| --- | --- | --- | --- | --- | --- |',
  ...candidates.map(({ model, checks, elapsedMs }) => `| ${model} | ${checks.map(({ check }) => check).join(' | ')} | ${(elapsedMs / 1000).toFixed(1)} s |`),
  '', selected ? `Selected model: ${selected}` : 'Neither model qualified.', '',
].join('\n')

if (import.meta.main) {
  try {
    const key = readFileSync(0, 'utf8').trim()
    if (!key) throw new Error('missing API key')
    const result = await qualifyNeuralwatt(key)
    const summary = qualificationSummaryOf(result)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
    process.stdout.write(summary)
    if (!result.selected) process.exitCode = 1
  } catch {
    process.stderr.write('Neuralwatt qualification could not run.\n')
    process.exitCode = 1
  }
}
