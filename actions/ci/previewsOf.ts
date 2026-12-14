import { linksEnd, linksStart, type DeployStatus } from "./deployPreviews.ts"

const statusOfIcon: Record<string, DeployStatus> = { "🟢": "success", "🔴": "failed", "⚪": "skipped" }
const row = /<tr><td[^>]*>\s*(🟢|🔴|⚪)\s*<strong>([^<]+)<\/strong>[\s\S]*?<\/td><td[^>]*>(?:<a href="([^"]+)")?/g

/** the apps in a pr description's Preview Deployments block (previewBlockOf's, and exo's own), in table order; the board and the runner's round preview read it */
export const previewsOf = (body: string): { label: string; status: DeployStatus; url?: string }[] => {
  const start = body.indexOf(linksStart)
  const end = body.indexOf(linksEnd, start)
  if (start < 0 || end < 0) return []
  return [...body.slice(start, end).matchAll(row)].map(([, icon, label, url]) => ({ label: label!.trim(), status: statusOfIcon[icon!]!, ...(url ? { url } : {}) }))
}
