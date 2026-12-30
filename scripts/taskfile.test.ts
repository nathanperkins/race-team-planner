// @vitest-environment node
import { accessSync, constants, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT_DIR = path.resolve(__dirname, '..')
const TASKFILE_PATH = path.join(ROOT_DIR, 'Taskfile.yml')
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json')

function extractTaskNames(yamlContent: string): string[] {
  const lines = yamlContent.split(/\r?\n/)
  const taskNames: string[] = []
  let inTasks = false

  for (const line of lines) {
    if (/^tasks:\s*$/.test(line)) {
      inTasks = true
      continue
    }
    if (!inTasks) continue
    if (/^\S/.test(line) && !line.startsWith('#')) {
      break
    }
    const match = /^  ([a-zA-Z0-9][a-zA-Z0-9:_-]*):\s*$/.exec(line)
    if (match?.[1]) {
      taskNames.push(match[1])
    }
  }
  return taskNames
}

describe('Taskfile.yml', () => {
  const content = readFileSync(TASKFILE_PATH, 'utf8')
  const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
    scripts: Record<string, string>
  }
  const taskNames = extractTaskNames(content)

  it('uses Taskfile v3 and loads local .env', () => {
    expect(content).toMatch(/^version:\s*['"]?3['"]?\s*$/m)
    expect(content).toMatch(/^dotenv:\s*\[\s*['"]\.env['"]\s*\]\s*$/m)
  })

  it('defines all expected core dev, db, test, cron, tf, deploy, env, and cloud tasks', () => {
    const expectedTasks = [
      'default',
      'env:list',
      'env:info',
      'setup',
      'setup:env',
      'dev',
      'dev:obs',
      'dev:down',
      'generate-secret',
      'db:up',
      'db:test-up',
      'db:generate',
      'db:migrate',
      'db:migrate:deploy',
      'db:seed',
      'db:reset',
      'db:studio',
      'db:psql',
      'format',
      'lint',
      'typecheck',
      'build',
      'check',
      'test',
      'test:watch',
      'test:coverage',
      'test:integration',
      'test:e2e',
      'test:e2e:ui',
      'cron:sync',
      'cron:sync-results',
      'cron:weekly',
      'tf:fmt',
      'tf:validate',
      'tf:init',
      'tf:plan',
      'tf:apply',
      'tf:output',
      'deploy',
      'deploy:staging',
      'deploy:prod',
      'deploy:app',
      'deploy:setup-gcp',
      'env:status',
      'env:pause',
      'env:resume',
      'cloud:logs',
      'cloud:migrate',
      'cloud:backup',
      'cloud:backups',
      'cloud:restore',
      'cloud:restore-test',
      'cloud:wipe',
      'cloud:maintenance:bypass-on',
      'cloud:maintenance:bypass-off',
    ]

    for (const task of expectedTasks) {
      expect(taskNames, `missing task "${task}"`).toContain(task)
    }
  })

  it('references only existing executable scripts under ./scripts/', () => {
    const scriptRefs = Array.from(
      new Set(Array.from(content.matchAll(/\.\/scripts\/([a-zA-Z0-9._-]+)/g), (m) => m[1]))
    )
    expect(scriptRefs.length).toBeGreaterThan(0)
    for (const scriptName of scriptRefs) {
      const fullPath = path.join(ROOT_DIR, 'scripts', scriptName)
      expect(existsSync(fullPath), `missing script ${scriptName}`).toBe(true)
      expect(() => accessSync(fullPath, constants.X_OK)).not.toThrow()
    }
  })

  it('references only existing npm scripts from package.json', () => {
    const npmRefs = Array.from(
      new Set(Array.from(content.matchAll(/\bnpm run ([a-zA-Z0-9:_-]+)/g), (m) => m[1]))
    )
    expect(npmRefs.length).toBeGreaterThan(0)
    for (const npmScript of npmRefs) {
      expect(
        Object.hasOwn(pkg.scripts, npmScript),
        `npm run "${npmScript}" missing from package.json`
      ).toBe(true)
    }
  })

  it('does not use eval, raw {{.ENV}} inside shell commands, or top-level sh: vars', () => {
    expect(content).not.toMatch(/\beval\b/)
    expect(content).not.toMatch(/^\s*-\s*.*\{\{\.ENV\}\}/m)

    const varsSection = content.match(/^vars:\s*\n([\s\S]*?)^tasks:/m)?.[1] ?? ''
    expect(varsSection).not.toMatch(/\bsh:/)
  })

  it('never passes sensitive tfvars keys to tfvar.sh', () => {
    const sensitiveKeys = [
      'supabase_access_token',
      'supabase_db_password',
      'nextauth_secret',
      'discord_id',
      'discord_secret',
      'discord_bot_token',
      'discord_guild_id',
      'iracing_username',
      'iracing_password',
      'iracing_client_id',
      'iracing_client_secret',
      'iraceplan_api_key',
      'cron_secret',
      'backup_encryption_key',
    ]
    for (const key of sensitiveKeys) {
      expect(content).not.toMatch(new RegExp(`tfvar\\.sh\\s+get\\s+\\S+\\s+${key}\\b`))
    }
  })
})
