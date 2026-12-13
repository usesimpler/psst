import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

type Node = { type: string; loc?: { start: { line: number; column: number } }; [k: string]: any }

export type AuditDefinition = {
  id: string
  owner?: string
  description?: string
  releasedAt?: number
  expiresAt?: number
  retireAfterMs?: number
  permanent?: boolean
  requires: string[]
  /** Fields whose value couldn't be read statically. */
  unresolved: string[]
  location: string
}

export type AuditAnchor = { id: string; kind: 'useHint' | 'register' | 'bindAnchor' | 'data-hint'; location: string }

export type FindingKind = 'expired' | 'orphaned' | 'dangling' | 'unreachable' | 'no-end-date' | 'unowned' | 'unresolved-anchor'

export type AuditFinding = {
  kind: FindingKind
  hint?: string
  owner?: string
  message: string
  location?: string
  /** For `expired`. */
  daysSince?: number
}

export type AuditOptions = {
  cwd?: string
  definitions: string
  src: string
  requireOwner?: boolean
  now?: number
}

export type AuditReport = {
  definitions: AuditDefinition[]
  anchors: AuditAnchor[]
  findings: AuditFinding[]
}

const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'])
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.next', 'coverage', 'out'])

async function parser() {
  try {
    return await import('@babel/parser')
  } catch {
    throw new Error('psst audit needs @babel/parser. Install it with: npm i -D @babel/parser')
  }
}

async function parseFile(file: string): Promise<Node> {
  const { parse } = await parser()
  const ext = extname(file)
  const plugins: any[] = ext === '.ts' || ext === '.mts' || ext === '.cts' ? ['typescript'] : ['typescript', 'jsx']
  const code = readFileSync(file, 'utf8')
  return parse(code, { sourceType: 'module', plugins, errorRecovery: true }).program as unknown as Node
}

function walk(node: unknown, visit: (n: Node) => void) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const n of node) walk(n, visit)
    return
  }
  const n = node as Node
  if (typeof n.type === 'string') visit(n)
  for (const key of Object.keys(n)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra' || key.endsWith('Comments')) continue
    walk(n[key], visit)
  }
}

const loc = (file: string, n: Node, cwd: string) => `${relative(cwd, file)}:${n.loc?.start.line ?? 0}`

/** Read a literal value, following top-level `const X = <literal>` in the same file. */
function literal(n: Node | undefined, consts: Map<string, Node>, depth = 0): unknown {
  if (!n || depth > 5) return undefined
  switch (n.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return n.value
    case 'TemplateLiteral':
      return n.expressions.length === 0 ? n.quasis.map((q: Node) => q.value.cooked).join('') : undefined
    case 'Identifier':
      return consts.has(n.name) ? literal(consts.get(n.name), consts, depth + 1) : undefined
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'ParenthesizedExpression':
      return literal(n.expression, consts, depth + 1)
    case 'NewExpression':
      if (n.callee.type === 'Identifier' && n.callee.name === 'Date' && n.arguments.length === 1) {
        const v = literal(n.arguments[0], consts, depth + 1)
        return typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : undefined
      }
      return undefined
    case 'BinaryExpression': {
      const a = literal(n.left, consts, depth + 1)
      const b = literal(n.right, consts, depth + 1)
      if (typeof a !== 'number' || typeof b !== 'number') return undefined
      return n.operator === '*' ? a * b : n.operator === '+' ? a + b : n.operator === '-' ? a - b : n.operator === '/' ? a / b : undefined
    }
    case 'UnaryExpression':
      if (n.operator === '-') {
        const v = literal(n.argument, consts, depth + 1)
        return typeof v === 'number' ? -v : undefined
      }
      return undefined
  }
  return undefined
}

function toDate(v: unknown): number | undefined {
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : undefined
  }
  return undefined
}

function propName(p: Node): string | undefined {
  if (p.type !== 'ObjectProperty' && p.type !== 'ObjectMethod') return undefined
  if (p.computed) return p.key.type === 'StringLiteral' ? p.key.value : undefined
  return p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : undefined
}

function topLevelConsts(program: Node): Map<string, Node> {
  const consts = new Map<string, Node>()
  for (const stmt of program.body) {
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt
    if (decl?.type === 'VariableDeclaration' && decl.kind === 'const') {
      for (const d of decl.declarations) if (d.id.type === 'Identifier' && d.init) consts.set(d.id.name, d.init)
    }
  }
  return consts
}

export async function readDefinitions(file: string, cwd: string): Promise<AuditDefinition[]> {
  const program = await parseFile(file)
  const consts = topLevelConsts(program)
  let obj: Node | undefined
  walk(program, (n) => {
    if (obj || n.type !== 'CallExpression') return
    // defineHints<Ctx>()({ ... })  or  defineHints()({ ... })
    const inner = n.callee
    if (inner?.type === 'CallExpression') {
      const c = inner.callee
      const name = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' ? c.property?.name : undefined
      if (name === 'defineHints' && n.arguments[0]?.type === 'ObjectExpression') obj = n.arguments[0]
    }
  })
  if (!obj) throw new Error(`No defineHints<...>()({ ... }) call found in ${relative(cwd, file)}`)

  const defs: AuditDefinition[] = []
  for (const p of obj.properties) {
    const id = propName(p)
    if (!id || p.value?.type !== 'ObjectExpression') continue
    const def: AuditDefinition = { id, requires: [], unresolved: [], location: loc(file, p, cwd) }
    for (const f of p.value.properties as Node[]) {
      const key = propName(f)
      if (!key || f.type !== 'ObjectProperty') continue
      const v = literal(f.value, consts)
      switch (key) {
        case 'owner':
        case 'description':
          if (typeof v === 'string') def[key] = v
          else def.unresolved.push(key)
          break
        case 'releasedAt':
        case 'expiresAt': {
          const t = toDate(v)
          if (t !== undefined) def[key] = t
          else def.unresolved.push(key)
          break
        }
        case 'retireAfterMs':
          if (typeof v === 'number') def.retireAfterMs = v
          else def.unresolved.push(key)
          break
        case 'permanent':
          def.permanent = v === true
          break
        case 'requires':
          if (f.value.type === 'ArrayExpression') {
            for (const el of f.value.elements) {
              const r = literal(el, consts)
              if (typeof r === 'string') def.requires.push(r)
              else def.unresolved.push('requires')
            }
          } else def.unresolved.push('requires')
          break
      }
    }
    defs.push(def)
  }
  return defs
}

function listFiles(dir: string, out: string[] = []): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name) || name.startsWith('.')) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) listFiles(full, out)
    else if (EXTENSIONS.has(extname(name)) && !name.endsWith('.d.ts')) out.push(full)
  }
  return out
}

export async function scanAnchors(
  srcDir: string,
  cwd: string,
): Promise<{ anchors: AuditAnchor[]; unresolved: { kind: string; location: string }[] }> {
  const anchors: AuditAnchor[] = []
  const unresolved: { kind: string; location: string }[] = []
  for (const file of listFiles(srcDir)) {
    let program: Node
    try {
      program = await parseFile(file)
    } catch {
      continue
    }
    const consts = topLevelConsts(program)
    const record = (kind: AuditAnchor['kind'], arg: Node | undefined, n: Node) => {
      if (!arg) return
      const v = literal(arg, consts)
      if (typeof v === 'string') anchors.push({ id: v, kind, location: loc(file, n, cwd) })
      else unresolved.push({ kind, location: loc(file, n, cwd) })
    }
    walk(program, (n) => {
      if (n.type === 'CallExpression') {
        const c = n.callee
        const name = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : undefined
        if (name === 'useHint') record('useHint', n.arguments[0], n)
        else if (name === 'bindAnchor') record('bindAnchor', n.arguments[2], n)
        else if (name === 'register' && c.type === 'MemberExpression') {
          // engine.register('id'). Only string-literal ids count; other register() calls are common (forms).
          const v = literal(n.arguments[0], consts)
          if (typeof v === 'string') anchors.push({ id: v, kind: 'register', location: loc(file, n, cwd) })
        }
      } else if (n.type === 'JSXAttribute' && n.name?.type === 'JSXIdentifier' && n.name.name === 'data-hint') {
        const value = n.value?.type === 'JSXExpressionContainer' ? n.value.expression : n.value
        record('data-hint', value, n)
      }
    })
  }
  return { anchors, unresolved }
}

export async function runAudit(options: AuditOptions): Promise<AuditReport> {
  const cwd = options.cwd ?? process.cwd()
  const now = options.now ?? Date.now()
  const defsFile = resolve(cwd, options.definitions)
  const definitions = await readDefinitions(defsFile, cwd)
  const { anchors, unresolved } = await scanAnchors(resolve(cwd, options.src), cwd)
  const defined = new Map(definitions.map((d) => [d.id, d]))
  const anchored = new Set(anchors.map((a) => a.id))
  const findings: AuditFinding[] = []

  const expired = new Set<string>()
  const orphaned = new Set<string>()
  for (const d of definitions) {
    if (d.expiresAt !== undefined && d.expiresAt <= now) {
      const days = Math.floor((now - d.expiresAt) / 86_400_000)
      expired.add(d.id)
      findings.push({
        kind: 'expired',
        hint: d.id,
        owner: d.owner,
        daysSince: days,
        location: d.location,
        message: `expired ${days} day(s) ago (${new Date(d.expiresAt).toISOString().slice(0, 10)}); safe to delete`,
      })
    }
    if (!anchored.has(d.id)) {
      orphaned.add(d.id)
      findings.push({
        kind: 'orphaned',
        hint: d.id,
        owner: d.owner,
        location: d.location,
        message: 'defined but never anchored in the source; safe to delete, or a bug',
      })
    }
    if (d.expiresAt === undefined && d.retireAfterMs === undefined && !d.permanent && !d.unresolved.includes('expiresAt') && !d.unresolved.includes('retireAfterMs')) {
      findings.push({ kind: 'no-end-date', hint: d.id, owner: d.owner, location: d.location, message: 'no expiresAt or retireAfterMs, and not permanent' })
    }
    if (options.requireOwner && !d.owner) {
      findings.push({ kind: 'unowned', hint: d.id, location: d.location, message: 'no owner' })
    }
  }

  // Unreachable: depends (transitively) on an expired or orphaned hint.
  const blockedBy = new Map<string, string | null>()
  const blocker = (id: string, seen = new Set<string>()): string | null => {
    if (blockedBy.has(id)) return blockedBy.get(id)!
    if (seen.has(id)) return null
    seen.add(id)
    let result: string | null = null
    for (const r of defined.get(id)?.requires ?? []) {
      if (expired.has(r) || orphaned.has(r)) result = r
      else if (blocker(r, seen)) result = r
      if (result) break
    }
    blockedBy.set(id, result)
    return result
  }
  for (const d of definitions) {
    if (expired.has(d.id)) continue
    const b = blocker(d.id)
    if (b) {
      findings.push({
        kind: 'unreachable',
        hint: d.id,
        owner: d.owner,
        location: d.location,
        message: `requires "${b}", which is ${expired.has(b) ? 'expired' : orphaned.has(b) ? 'orphaned' : 'unreachable'}, so it can never show`,
      })
    }
  }

  const reportedDangling = new Set<string>()
  for (const a of anchors) {
    if (a.kind === 'register' || defined.has(a.id) || reportedDangling.has(a.id)) continue
    reportedDangling.add(a.id)
    findings.push({ kind: 'dangling', hint: a.id, location: a.location, message: `anchored via ${a.kind} but not defined` })
  }
  for (const u of unresolved) {
    findings.push({ kind: 'unresolved-anchor', location: u.location, message: `${u.kind} with a dynamic id can't be traced` })
  }

  return { definitions, anchors, findings }
}

/** Parse `--fail-on expired:30d,orphaned`. */
export function parseFailOn(value: string | undefined): { kind: FindingKind; minDays?: number }[] {
  if (!value) return []
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [kind, arg] = s.split(':') as [FindingKind, string | undefined]
      const m = arg ? /^(\d+)d$/.exec(arg) : null
      return { kind, minDays: m ? Number(m[1]) : undefined }
    })
}

export function failingFindings(report: AuditReport, failOn: ReturnType<typeof parseFailOn>): AuditFinding[] {
  return report.findings.filter((f) =>
    failOn.some((r) => r.kind === f.kind && (r.minDays === undefined || (f.daysSince ?? 0) >= r.minDays)),
  )
}

const LABELS: Record<FindingKind, string> = {
  expired: 'Expired',
  orphaned: 'Orphaned',
  dangling: 'Dangling',
  unreachable: 'Unreachable',
  'no-end-date': 'No end date',
  unowned: 'Unowned',
  'unresolved-anchor': 'Unresolved anchor',
}

export function formatAudit(report: AuditReport, failing: AuditFinding[]): string {
  const lines: string[] = [`psst audit: ${report.definitions.length} hint(s) defined, ${report.anchors.length} anchor(s) found`, '']
  if (!report.findings.length) {
    lines.push('  No findings. 🎉')
    return lines.join('\n')
  }
  const byOwner = new Map<string, AuditFinding[]>()
  for (const f of report.findings) {
    const key = f.owner ?? '(no owner)'
    byOwner.set(key, [...(byOwner.get(key) ?? []), f])
  }
  const failingSet = new Set(failing)
  for (const [owner, fs] of [...byOwner].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(owner)
    for (const f of fs) {
      lines.push(`  ${failingSet.has(f) ? '✗' : '•'} ${LABELS[f.kind].padEnd(18)} ${f.hint ? `"${f.hint}" ` : ''}${f.message}`)
      if (f.location) lines.push(`      ${f.location}`)
    }
    lines.push('')
  }
  if (failing.length) lines.push(`${failing.length} finding(s) match --fail-on`)
  return lines.join('\n')
}
