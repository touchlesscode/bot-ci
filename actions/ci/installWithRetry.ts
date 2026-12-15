import { spawn } from "node:child_process"
import { once } from "node:events"
import { stripVTControlCharacters } from "node:util"

// pnpm 12 wraps the status across lines. npm and older pnpm can put it before the GET.
// Match the response for this host, never an unrelated 401 elsewhere in the log.
const registry = String.raw`https://npm\.pkg\.github\.com/[^\s]*`
const denied = String.raw`(?:401|403)\b`
const afterUrl = new RegExp(String.raw`${registry}:\s*(?:HTTP\s+status\s+client\s+error\s*\(\s*|(?:Unauthorized|Forbidden)\s*-\s*)?${denied}`, "i")
const beforeUrl = new RegExp(String.raw`\b${denied}(?:\s+(?:Unauthorized|Forbidden))?\s*-\s*GET\s+${registry}`, "i")

/** A GitHub Packages auth rejection in package manager output, including wrapped pnpm errors. */
export const packagesDenied = (log: string) => {
  const plain = stripVTControlCharacters(log)
  return afterUrl.test(plain) || beforeUrl.test(plain)
}

if (import.meta.main) {
  // Only called after npmrcGuard. Each child gets exactly one credential and the same
  // scripts-off install from planChecks. Keep a bounded tail in memory, never a log file.
  const { INSTALL, NODE_AUTH_TOKEN, PACKAGES_RETRY_TOKEN, ...env } = process.env
  if (!INSTALL || !NODE_AUTH_TOKEN || !PACKAGES_RETRY_TOKEN) throw new Error("Missing guarded install inputs")
  const install = async (token: string) => {
    const child = spawn("bash", ["-c", INSTALL], { env: { ...env, NODE_AUTH_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"] })
    let rejected = false
    for (const stream of [child.stdout, child.stderr]) {
      let tail = ""
      stream.setEncoding("utf8")
      stream.on("data", (chunk: string) => {
        process.stdout.write(chunk)
        if (rejected) return
        const output = tail + chunk
        rejected = packagesDenied(output)
        tail = output.slice(-2048)
      })
    }
    const [code] = await once(child, "close")
    return { passed: code === 0, rejected }
  }
  const report = (result: "primary" | "fallback" | "denied" | "single-denied" | "unavailable") =>
    console.log(`\n::notice title=GitHub Packages::bot-ci-packages=${result}`)
  const first = await install(NODE_AUTH_TOKEN)
  if (!first.passed && first.rejected && NODE_AUTH_TOKEN !== PACKAGES_RETRY_TOKEN) {
    console.log("::warning::GitHub Packages rejected the shared token. Retrying once with this repository’s Actions access.")
    const retry = await install(PACKAGES_RETRY_TOKEN)
    if (!retry.passed && retry.rejected) console.log("::error::GitHub Packages rejected both tokens. Check PACKAGES_READ_TOKEN and the package’s Manage Actions access for this repository.")
    report(retry.passed ? "fallback" : retry.rejected ? "denied" : "unavailable")
    process.exitCode = retry.passed ? 0 : 1
  } else {
    if (first.passed) report("primary")
    else if (first.rejected) report("single-denied")
    process.exitCode = first.passed ? 0 : 1
  }
}
