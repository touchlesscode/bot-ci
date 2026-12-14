import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { runCli } from "./runCli.ts"
import { reportSchema, verdictSchema } from "./schemas.ts"
import type { ProviderError } from "./types.ts"

/** Candidates offered by the controlled qualification and the production route. */
export const neuralwattModels = ["kimi-k3.1-pro", "glm-5.3"] as const
const models = new Set<string>(neuralwattModels)
const upstream = "https://api.neuralwatt.com/v1/responses"

type Request = {
  model: string
  key: string
  prompt: string
  role: "reviewer" | "tester"
  cwd: string
  timeoutMs: number
}

type Answer = { text: string; error?: string; providerError?: ProviderError }

// Only the CLI's own completion events count. A failing test is still a run.
const ranCommand = (events: string) => events.split("\n").some(line => {
  try {
    const { type, item } = JSON.parse(line)
    return type === "item.completed" && item?.type === "command_execution" &&
      Number.isInteger(item.exit_code) && item.exit_code >= 0 && item.exit_code < 126
  } catch {
    return false
  }
})

type Tool = { type?: string; name?: string }
const commandTool = (tool: Tool) => tool.type === "function" && tool.name === "exec_command"

// Only describe the command. The pinned CLI owns the working directory, shell,
// permission policy and defaults. Some models fill every optional field.
const shell = {
  type: "function", name: "exec_command", strict: true,
  description: "Run a shell command in the current checkout. Use relative paths. The command and arguments form one string.",
  parameters: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"], additionalProperties: false },
}

const commandOutputOf = (input: (Tool & { call_id?: string; output?: unknown })[]) => {
  const ids = new Set<string>()
  let outcome = "none"
  for (const item of input) {
    if (!item.call_id) continue
    if (item.type === "function_call" && item.name === shell.name) ids.add(item.call_id)
    if (item.type !== "function_call_output" || !ids.has(item.call_id) || item.output == null) continue
    // Diagnostic category only. Neither text nor model assertions authorize a report.
    const sample = typeof item.output === "string" ? item.output.slice(0, 512) : ""
    outcome = /process exited with code/i.test(sample) ? "exit"
      : /sandbox|bwrap|denied|not permitted/i.test(sample) ? "sandbox"
      : /no such file|not found/i.test(sample) ? "missing"
      : /argument|invalid|failed to parse/i.test(sample) ? "arguments" : "other"
  }
  return outcome
}

/** The repository setting is enabled only for a qualified, pinned model. */
export const neuralwattModelOf = (value = process.env.SECOND_LOOK_NEURALWATT_MODEL) => value && models.has(value) ? value : undefined

// Some Responses-compatible providers accept output_schema but don't enforce it.
// Validate the small JSON Schema subset used by the existing report and verdict contracts.
const matches = (value: unknown, schema: unknown): boolean => {
  const spec = schema as { type: string | string[]; enum?: unknown[]; items?: unknown; properties?: Record<string, unknown> }
  if (spec.enum && !spec.enum.includes(value)) return false
  if (Array.isArray(spec.type)) return spec.type.some(type => matches(value, { type }))
  if (spec.type === "array") return Array.isArray(value) && value.every(item => matches(item, spec.items))
  if (spec.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value) || !spec.properties) return false
    return Object.keys(value).length === Object.keys(spec.properties).length &&
      Object.entries(spec.properties).every(([name, child]) => matches((value as Record<string, unknown>)[name], child))
  }
  if (spec.type === "integer") return Number.isInteger(value)
  return spec.type === "null" ? value === null : typeof value === spec.type
}

/** Run a tool-using Codex session. Only this host process knows the provider key.
 * The ephemeral loopback endpoint accepts Responses for one pinned model only.
 * Never relay client headers, redirect credentials, or print wire or CLI diagnostics.
 */
export const runNeuralwatt = async ({ key, model, prompt, role, cwd, timeoutMs }: Request): Promise<Answer> => {
  if (!key || !models.has(model) || !(timeoutMs > 0)) return { text: "", error: "Neuralwatt unavailable" }
  const started = Date.now()
  const session = randomBytes(32).toString("hex")
  // The Linux sandbox launches its helper from CODEX_HOME. System /tmp can
  // be a different mount inside the sandbox. Keep the isolated home on the runner.
  const home = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "review-session-"))
  const schema = join(home, "schema.json")
  const output = join(home, "answer.json")
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let providerError: ProviderError | undefined
  let calls = 0
  let returnedOutput = false
  let toolResult = "none"
  let executed = false
  let status = 0
  const server = createServer(async (req, res) => {
    const reject = (code: number) => res.writeHead(code).end()
    if (req.method !== "POST" || req.url !== "/v1/responses" || req.headers.authorization !== "Bearer " + session) return reject(403)
    if (providerError || calls >= 48) return reject(429)
    try {
      let body = ""
      req.setEncoding("utf8")
      for await (const part of req) {
        body += part
        if (body.length > 8_000_000) return reject(413)
      }
      const data = JSON.parse(body)
      if (data.model !== model || data.stream !== true) return reject(400)
      // Constraining the first token to a verdict can prevent tool calls. Supply
      // the contract in the prompt and enforce it locally after the session.
      if (data.text) delete data.text.format
      if (calls > 0 && Array.isArray(data.input)) {
        toolResult = commandOutputOf(data.input)
        if (toolResult !== "none") returnedOutput = true
      }
      const tools: Tool[] = Array.isArray(data.tools) ? data.tools : []
      if (!tools.some(commandTool)) return reject(400)
      data.tools = [shell, ...tools.filter(tool => returnedOutput && tool.type === "function" && tool.name === "write_stdin")]
      data.tool_choice = returnedOutput ? "auto" : "required"
      calls++
      const response = await fetch(upstream, {
        method: "POST",
        headers: { authorization: "Bearer " + key, "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify(data),
        signal: controller.signal,
        redirect: "error",
      })
      status = response.status
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        const kind = status === 401 || status === 403 ? "auth" : status === 402 ? "billing" : status === 400 || status === 404 ? "configuration" : undefined
        if (kind) providerError = { family: "openai", provider: "Neuralwatt", kind, message: "HTTP " + status }
        return reject(status)
      }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" })
      await pipeline(Readable.fromWeb(response.body), res, { signal: controller.signal })
    } catch {
      if (!res.headersSent) reject(502)
      else res.destroy()
    }
  })
  let ok = false
  try {
    const expected = role === "tester" ? reportSchema : verdictSchema
    writeFileSync(schema, JSON.stringify(expected))
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("session unavailable")
    const base = "http://127.0.0.1:" + address.port + "/v1"
    const provider = 'model_providers.neuralwatt={name="Neuralwatt",base_url="' + base + '",env_key="NW_SESSION_KEY",wire_api="responses",requires_openai_auth=false,request_max_retries=0,stream_max_retries=0}'
    const result = await runCli({
      command: "codex", cwd, timeoutMs, quiet: true,
      input: [prompt, "Use the local shell to gather the requested evidence before reporting. Continue inspecting as needed. Never invent a command, observation or result.",
        "Your final answer must be a single JSON object matching this schema, with no other text:", JSON.stringify(expected)].join("\n"),
      environment: { PATH: process.env.PATH ?? "", HOME: home, CODEX_HOME: home, NW_SESSION_KEY: session },
      args: [
        "exec", "--json", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--ephemeral",
        "--sandbox", role === "tester" ? "workspace-write" : "read-only",
        "-c", 'shell_environment_policy.exclude=["*KEY*","*SECRET*","*TOKEN*"]',
        "-c", 'model_provider="neuralwatt"', "-c", provider,
        "--model", model, "--output-schema", schema, "--output-last-message", output, "-",
      ],
    })
    executed = ranCommand(result.stdout)
    if (result.timedOut || result.code !== 0 || providerError || status !== 200) {
      return { text: "", error: result.timedOut ? "Neuralwatt timed out" : "Neuralwatt returned no answer", providerError }
    }
    if (!executed || !returnedOutput) return { text: "", error: "Missing local command evidence" }
    const text = readFileSync(output, "utf8").trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/i, "$1")
    const answer = JSON.parse(text)
    ok = matches(answer, expected) && Boolean(answer.summary.trim())
    return ok ? { text } : { text: "", error: "Invalid Neuralwatt response" }
  } catch {
    return { text: "", error: "Neuralwatt session failed", providerError }
  } finally {
    console.log(JSON.stringify({ service: "neuralwatt", role, model, calls, status, executed, returnedOutput, toolResult, ok, elapsedMs: Date.now() - started }))
    clearTimeout(timer)
    controller.abort()
    server.close()
    server.closeAllConnections()
    rmSync(home, { recursive: true, force: true })
  }
}
