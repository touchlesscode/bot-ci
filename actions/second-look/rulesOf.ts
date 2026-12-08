import { existsSync, readFileSync } from "node:fs"

export const repoRulePaths = ["SECOND_LOOK.md", ".github/second-look/rules.md"]

/** Files a PR can change to propose new Second Look policy. */
export const isReviewPolicyPath = (path: string) => path === repoRulePaths[1] || path.split("/").at(-1) === "SECOND_LOOK.md"

/** the repo's own rules file first, then the org default, then general judgement */
export const rulesOf = (paths: (string | undefined)[], read: (path: string) => string | undefined = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined)) =>
  paths.reduce<string | undefined>((found, path) => found ?? (path ? read(path) : undefined), undefined) ?? "No repo-specific rules; apply general architecture judgement."

/** Each path inherits all ancestor policies. List shared sources once and identify their exact scope. */
export const scopedRulesOf = (paths: string[], read: (path: string) => string | undefined, bundled: string) => {
  const cache = new Map<string, string | undefined>()
  const lookup = (path: string) => {
    if (!cache.has(path)) cache.set(path, read(path))
    return cache.get(path)
  }
  const root = repoRulePaths.find((path) => lookup(path) !== undefined)
  const sources = new Map<string, string>([[root ?? "bundled default", root ? lookup(root)! : bundled]])
  const groups = new Map<string, string[]>()
  for (const path of new Set(paths)) {
    const chain = [root ?? "bundled default"]
    const parts = path.split("/")
    for (let depth = 0; depth < parts.length; depth++) {
      const prefix = depth ? parts.slice(0, depth).join("/") + "/" : ""
      for (const name of depth ? ["AGENTS.md", "SECOND_LOOK.md"] : ["AGENTS.md"]) {
        const source = prefix + name
        const content = lookup(source)
        if (content === undefined) continue
        chain.push(source)
        if (name === "SECOND_LOOK.md") sources.set(source, content)
      }
    }
    const key = JSON.stringify(chain)
    const group = groups.get(key) ?? []
    group.push(path)
    groups.set(key, group)
  }
  return [
    "Base policy sources per path, from broadest to closest. Read each applicable AGENTS.md from the base checkout. Apply compatible rules additively; the closest scoped Second Look file wins conflicts between repo review rules. Organization requirements always apply.",
    ...[...groups].map(([chain, files]) => `${JSON.stringify(files)}: ${chain}`),
    ...[...sources].map(([path, content]) => `## ${path}\n${content}`),
  ].join("\n\n")
}
