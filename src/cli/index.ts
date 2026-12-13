import { existsSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { failingFindings, formatAudit, parseFailOn, runAudit } from './audit.js'
import { formatVerify, runVerify } from './verify.js'

const HELP = `psst: new-feature hint tooling

Usage:
  psst verify <endpoint> [--header "Name: value"]... [--scope-reset <url>] [--json]
      Black-box conformance check of a psst protocol server.
      Needs a scope it can write to freely (a test user).

  psst audit [--definitions src/hints.ts] [--src src] [--fail-on expired:30d,orphaned]
             [--require-owner] [--json]
      Find hints that are safe to delete, orphaned, dangling or unreachable.
`

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP)
    return command ? 0 : 1
  }

  if (command === 'verify') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        header: { type: 'string', multiple: true, short: 'H' },
        'scope-reset': { type: 'string' },
        json: { type: 'boolean' },
      },
    })
    const endpoint = positionals[0]
    if (!endpoint) {
      console.error('psst verify: missing <endpoint>\n\n' + HELP)
      return 2
    }
    const headers: Record<string, string> = {}
    for (const h of values.header ?? []) {
      const i = h.indexOf(':')
      if (i < 1) {
        console.error(`psst verify: bad --header "${h}" (expected "Name: value")`)
        return 2
      }
      headers[h.slice(0, i).trim()] = h.slice(i + 1).trim()
    }
    if (!values.json) console.log(`psst verify ${endpoint}\n`)
    const results = await runVerify({ endpoint, headers, scopeReset: values['scope-reset'] })
    const failed = results.some((r) => !r.ok)
    if (values.json) console.log(JSON.stringify({ ok: !failed, results }, null, 2))
    else console.log(formatVerify(results))
    return failed ? 1 : 0
  }

  if (command === 'audit') {
    const { values } = parseArgs({
      args: rest,
      options: {
        definitions: { type: 'string' },
        src: { type: 'string', default: 'src' },
        'fail-on': { type: 'string' },
        'require-owner': { type: 'boolean' },
        json: { type: 'boolean' },
      },
    })
    const definitions =
      values.definitions ??
      ['src/hints.ts', 'src/hints.tsx', 'src/lib/hints.ts', 'hints.ts'].find((f) => existsSync(f)) ??
      'src/hints.ts'
    const report = await runAudit({ definitions, src: values.src!, requireOwner: values['require-owner'] })
    const failing = failingFindings(report, parseFailOn(values['fail-on']))
    if (values.json) console.log(JSON.stringify({ ...report, failing }, null, 2))
    else console.log(formatAudit(report, failing))
    return failing.length ? 1 : 0
  }

  console.error(`psst: unknown command "${command}"\n\n${HELP}`)
  return 2
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error) => {
    console.error(`psst: ${(error as Error)?.message ?? error}`)
    process.exit(2)
  },
)
