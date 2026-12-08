import { adfTextOf } from "./adfTextOf.ts"

/** how a ticket's requirements were found: under a heading or label, as a Given/When/Then scenario, or as a bare list of testable statements */
export type AcceptanceRead = {
  criteria: string[]
  how: "heading" | "scope" | "scenario" | "list" | "none"
  /** the heading or label the criteria were read from, as the ticket wrote it (heading and scope only) */
  label?: string
  /** true when the ticket says it in its own "Acceptance criteria" words as a list: nothing was interpreted, so there is nothing to confirm with a person */
  stated: boolean
}

type Line = { kind: "heading" | "item" | "text"; text: string }

/** the words that name what must be true when the work is done, in any heading or label, case-insensitive */
const doneTerms = ["acceptance(?: criteria)?", "ac", "requirements?", "expected(?: (?:behaviou?rs?|results?|outcomes?))?", "definition of done", "dod", "done when", "done means", "success criteria", "steps to verify", "how to verify", "verification", "to verify", "what done looks like"]
/** weaker names (a fix or scope section): used only when nothing names the done state */
const scopeTerms = ["scope", "what to fix", "(?:the )?fix", "proposed fix"]
const termOf = (terms: string[]) => new RegExp(`^(?:${terms.join("|")})$`, "i")
const doneTerm = termOf(doneTerms)
const scopeTerm = termOf(scopeTerms)
const joiner = /\s*(?:\/|&|,|\band\b)\s*/i

/** a heading or label's text, stripped of markdown, numbering and the trailing colon */
const labelTextOf = (text: string) => text.replace(/^\s*#+\s*/, "").replace(/(\*\*|__)/g, "").replace(/^\s*\d+[.)]\s+/, "").replace(/\s*:\s*$/, "").replace(/\s+/g, " ").trim()

/** 1 when the label names the done state ("Done when", "Expected / acceptance", "Scope and acceptance criteria", "Goal / AC"), 2 for a fix or scope label, else 0. a lead-in of up to three words joined to a done term counts ("Scope & acceptance criteria"); prose that merely mentions the words doesn't */
const tierOf = (label: string): 0 | 1 | 2 => {
  const parts = labelTextOf(label).split(joiner).map((part) => part.trim()).filter(Boolean)
  if (!parts.length || parts.length > 4) return 0
  const known = (part: string) => doneTerm.test(part) || scopeTerm.test(part)
  const last = parts.at(-1)!
  if (!parts.slice(0, -1).every((part, index) => known(part) || (index === 0 && part.split(" ").length <= 3 && doneTerm.test(last))) || !known(last)) return 0
  return parts.some((part) => doneTerm.test(part)) ? 1 : 2
}

const bulletOf = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/
const separatorRow = /^\s*\|?[\s:|-]+\|?\s*$/

/** a plain-text or markdown line as a heading, a list item or text. "Label: rest" stays text (see labelOf) */
const lineOf = (raw: string): Line | undefined => {
  if (!raw.trim()) return undefined
  const heading = raw.match(/^\s*#{1,6}\s+(.*)$/)
  if (heading) return { kind: "heading", text: labelTextOf(heading[1]!) }
  const bold = raw.match(/^\s*(?:\*\*|__)([^*_]+?)(?:\*\*|__)\s*:?\s*$/)
  if (bold) return { kind: "heading", text: labelTextOf(bold[1]!) }
  const bullet = raw.match(bulletOf)
  if (bullet) return { kind: "item", text: bullet[1]!.trim() }
  return { kind: "text", text: raw.trim() }
}

/** a table in markdown (`| a | b |`) as one item per body row; its header row and separator are dropped */
const markdownLinesOf = (text: string): Line[] => {
  const lines: Line[] = []
  const raw = text.split("\n")
  raw.forEach((line, index) => {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (separatorRow.test(line) || (raw[index + 1] && separatorRow.test(raw[index + 1]!) && /\|/.test(raw[index + 1]!) && /-/.test(raw[index + 1]!))) return
      lines.push({ kind: "item", text: line.split("|").map((cell) => cell.trim()).filter(Boolean).join(" | ") })
      return
    }
    const parsed = lineOf(line)
    if (parsed) lines.push(parsed)
  })
  return lines
}

type AdfNode = { type?: string; content?: AdfNode[]; marks?: { type?: string }[]; text?: string }

const allBold = (node: AdfNode) => (node.content ?? []).length > 0 && (node.content ?? []).every((child) => child.type === "text" && child.marks?.some((mark) => mark.type === "strong"))

/** a list item's text as lines: the item itself (its wrapped and nested lines joined), then any line after a hard break that starts with a done-state or scope label as a line of its own, so it opens its own section ("Expected: …" typed under the last step of a list). any other "Label: text" line ("Note: …", "Example: …") stays part of the item */
const itemLinesOf = (text: string): Line[] => {
  const lines: Line[] = []
  for (const part of text.split("\n").map((each) => each.trim()).filter(Boolean)) {
    const previous = lines.at(-1)
    const labelled = labelOf(part)
    if (previous && labelled && tierOf(labelled.label) > 0) lines.push({ kind: "text", text: part })
    else if (previous) previous.text = `${previous.text} ${part}`
    else lines.push({ kind: "item", text: part })
  }
  return lines
}

/** canonical ADF (lists, headings, bold-as-heading paragraphs, tables) and the per-line paragraphs effort-intake's Push writes, as lines */
const adfLinesOf = (doc: AdfNode): Line[] => {
  const lines: Line[] = []
  for (const block of doc.content ?? []) {
    if (block.type === "heading") lines.push({ kind: "heading", text: labelTextOf(adfTextOf(block)) })
    else if (block.type === "bulletList" || block.type === "orderedList") for (const item of block.content ?? []) lines.push(...itemLinesOf(adfTextOf(item)))
    else if (block.type === "table") {
      for (const row of block.content ?? []) {
        if ((row.content ?? []).every((cell) => cell.type === "tableHeader")) continue
        lines.push({ kind: "item", text: (row.content ?? []).map((cell) => adfTextOf(cell).replace(/\s*\n\s*/g, " ").trim()).filter(Boolean).join(" | ") })
      }
    } else if (block.type === "paragraph" && allBold(block)) lines.push({ kind: "heading", text: labelTextOf(adfTextOf(block)) })
    else for (const line of adfTextOf(block).split("\n")) {
      const parsed = lineOf(line)
      if (parsed) lines.push(parsed)
    }
  }
  return lines.filter((line) => line.text)
}

/** a short line of text that ends no sentence ("Notes", "Steps to reproduce") reads as the next heading */
const looksLikeHeading = (text: string) => text.split(/\s+/).length <= 4 && !/[.!?:;,]$/.test(text) && (/^[A-Z0-9]/.test(text) || tierOf(text) > 0)

/** "Label: rest" on one line: a label of one to five words, the rest inline. a URL's scheme isn't a label */
const labelOf = (text: string): { label: string; rest: string } | undefined => {
  const match = text.replace(/^(\*\*|__)(.+?)\1/, "$2").match(/^([A-Za-z0-9][A-Za-z0-9 /&'’-]{0,45}?)\s*:\s*(.*)$/)
  if (!match || match[1]!.split(/\s+/).length > 5 || match[2]!.startsWith("//")) return undefined
  // any case for the done-state words ("expected: …"); any other label must start a capital, so a lowercase clause isn't a heading
  if (!/^[A-Z0-9]/.test(match[1]!) && tierOf(match[1]!) === 0) return undefined
  return { label: match[1]!, rest: match[2]! }
}

/** where a line opens a section: a heading, a "Label: text" line, or a short bare line that is only a requirements term ("Scope", "Fix") */
const startOf = (line: Line): { label: string; rest: string; tier: 0 | 1 | 2 } | undefined => {
  if (line.kind === "heading") return { label: line.text, rest: "", tier: tierOf(line.text) }
  if (line.kind !== "text") return undefined
  const labelled = labelOf(line.text)
  if (labelled) return { ...labelled, tier: tierOf(labelled.label) }
  if (looksLikeHeading(line.text)) return { label: labelTextOf(line.text), rest: "", tier: tierOf(line.text) }
  return undefined
}

const sentencesOf = (prose: string[]) =>
  prose
    .join(" ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9`"'(\[])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.replace(/[^A-Za-z0-9]/g, "").length > 3)
    .slice(0, 12)

/** what a section holds from line `from`: its list items, else its prose cut into sentences. it ends at the next heading or label, or at text after a list */
const sectionOf = (lines: Line[], from: number, rest: string) => {
  const items: string[] = []
  const prose: string[] = rest.trim() ? [rest.trim()] : []
  let next = from
  for (; next < lines.length; next++) {
    const line = lines[next]!
    if (line.kind === "heading" || (line.kind === "text" && (startOf(line) || (!items.length && !prose.length && looksLikeHeading(line.text))))) break
    if (line.kind === "item") items.push(line.text)
    else if (items.length) break
    else prose.push(line.text)
  }
  return { criteria: items.length ? items : sentencesOf(prose), listed: items.length > 0, next }
}

const starts = (word: string) => new RegExp(`^\\s*[-*•]?\\s*${word}\\b`, "i")
const gherkin = /^\s*[-*•]?\s*(given|when|then|and)\b/i

/** given/when/then lines, only when they form a scenario: from a Given line through its Then (prose that starts with "When" isn't a criterion) */
const scenarioOf = (lines: Line[]) => {
  const texts = lines.map((line) => line.text)
  const start = texts.findIndex((line) => starts("given").test(line))
  if (start < 0) return []
  const run: string[] = []
  for (const line of texts.slice(start)) {
    if (!gherkin.test(line)) break
    run.push(line)
  }
  return run.some((line) => starts("then").test(line)) ? run : []
}

/** a statement of what should hold: names a behaviour, not a step */
const testable = /\b(must|should|shall|will|won't|cannot|can't|can|never|always|no longer|does not|do not|doesn't|has to|have to|needs? to|remains?|preserves?|passes|returns?|shows?|displays?|renders?|only|exposes?)\b/i
/** a list under these headings describes the failure or the background, not the done state */
const notRequirements = /reproduc|steps|problem|why|background|context|related|notes?|evidence|boundary|links?|actual|references?|todo|questions?/i

/** two or more testable bullets with no heading naming them, outside lists of steps, background and notes */
const bareListOf = (lines: Line[]) => {
  let current = ""
  let run: string[] = []
  const found: string[][] = []
  const close = () => {
    if (run.length >= 2 && run.filter((item) => testable.test(item)).length >= 2) found.push(run)
    run = []
  }
  for (const line of lines) {
    if (line.kind === "item") {
      if (!notRequirements.test(current)) run.push(line.text)
      continue
    }
    close()
    const start = startOf(line)
    if (start) current = start.label
  }
  close()
  return found[0] ?? []
}

/** words that, alone, say nothing is stated yet: "none", "TBD", "to be defined", "n/a", "see above", "same as the description" */
const placeholderWords = new Set("none nil yet na tbd tba tbc todo to do be defined confirmed decided determined added written discussed agreed specified filled in later pending wip see above below description ticket summary title same as the per unknown not applicable available known any no criteria requirements requirement ac acceptance expected needed required details detail for now this a".split(" "))

/** a placeholder or too short to be a testable statement: empty marks or under three letters, or only words from the placeholder list */
const isPlaceholder = (item: string) => {
  const words = item.toLowerCase().replace(/\bn\/a\b/g, "na").split(/[^a-z]+/).filter(Boolean)
  return words.join("").length < 3 || words.every((word) => placeholderWords.has(word))
}

const cleanOf = (items: string[]) => items.map((item) => item.replace(/^\s*[-*•]\s*/, "").replace(/^\s*\[[ xX]\]\s*/, "").trim()).filter((item) => item && !isPlaceholder(item))

/**
 * how a ticket's description says what done looks like, with the criteria it found. one reader, whatever the form:
 * the list or sentences under any heading or "Label: …" line that names it ("Acceptance criteria", "AC", "Requirements",
 * "Expected / acceptance", "Expected behavior", "Definition of done", "Done when", "Success criteria", "Steps to verify",
 * any heading level, bold-as-heading or a plain line, any case); else under "Scope" or "Fix"; else Given/When/Then lines;
 * else two or more testable bullets with no heading. tables of expected results are read row by row. `none` when
 * nothing in it says what done looks like. what is read is the ticket's own words, never added to
 */
export const acceptanceReadOf = (description: unknown): AcceptanceRead => {
  const lines = typeof description === "string" ? markdownLinesOf(description) : description && typeof description === "object" ? adfLinesOf(description as AdfNode) : []
  const found: { tier: 1 | 2; label: string; criteria: string[]; listed: boolean }[] = []
  for (let index = 0; index < lines.length; index++) {
    const start = startOf(lines[index]!)
    if (!start || !start.tier) continue
    const section = sectionOf(lines, index + 1, start.rest)
    const criteria = cleanOf(section.criteria)
    if (criteria.length) found.push({ tier: start.tier, label: start.label, criteria, listed: section.listed })
    index = Math.max(index, section.next - 1)
  }
  for (const tier of [1, 2] as const) {
    const sections = found.filter((section) => section.tier === tier)
    if (!sections.length) continue
    const criteria = [...new Set(sections.flatMap((section) => section.criteria))]
    const label = sections.map((section) => section.label).join(" · ")
    const own = tier === 1 && sections.every((section) => section.listed && /^(?:[a-z]+(?: [a-z]+){0,2}\s*(?:\/|&|and)\s*)?(?:acceptance criteria|acceptance|ac)$/i.test(section.label))
    return { criteria, how: tier === 1 ? "heading" : "scope", label, stated: own }
  }
  const scenario = cleanOf(scenarioOf(lines))
  if (scenario.length) return { criteria: scenario, how: "scenario", stated: false }
  const list = cleanOf(bareListOf(lines))
  if (list.length) return { criteria: list, how: "list", stated: false }
  return { criteria: [], how: "none", stated: false }
}

/**
 * a ticket's acceptance criteria from its description (adf from jira, or plain text), in the order the ticket gives
 * them; empty only when nothing in it says what done looks like (`acceptanceReadOf`). one parser for the whole factory:
 * effort-sync (what the loop may build, what a plan and its Test Plan number) and Second Look (what the PR must prove)
 */
export const acceptanceOf = (description: unknown): string[] => acceptanceReadOf(description).criteria
