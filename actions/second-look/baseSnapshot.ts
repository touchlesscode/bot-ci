import { execFileSync } from "node:child_process"
import { posix } from "node:path"
import type { RepoSnapshot } from "./types.ts"

/** Index regular files in the trusted commit. Symlinks and submodules cannot supply review policy. */
export const baseSnapshot = (base: string, cwd = process.cwd()) => {
  const git = (args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  const files = new Set<string>()
  const directories = new Map<string, Set<string>>()
  for (const entry of git(["ls-tree", "-rz", base]).split("\0")) {
    if (!/^100(?:644|755) blob /.test(entry)) continue
    let path = entry.slice(entry.indexOf("\t") + 1)
    files.add(path)
    while (path !== ".") {
      const parent = posix.dirname(path)
      const children = directories.get(parent) ?? new Set<string>()
      children.add(posix.basename(path))
      directories.set(parent, children)
      path = parent
    }
  }
  const repo: RepoSnapshot = {
    exists: (path) => files.has(path) || directories.has(path),
    isDirectory: (path) => directories.has(path),
    listDirectory: (path) => [...(directories.get(path) ?? [])].sort(),
  }
  return { repo, read: (path: string) => files.has(path) ? git(["show", `${base}:${path}`]) : undefined }
}
