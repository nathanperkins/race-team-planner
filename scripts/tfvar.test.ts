// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const TFVAR_SCRIPT = path.resolve(__dirname, 'tfvar.sh')

interface RunResult {
  status: number | null
  stdout: string
  stderr: string
}

const SENSITIVE_KEYS = [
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

describe('scripts/tfvar.sh', () => {
  let tfvarsDir: string

  function runTfvar(args: string[], extraEnv: Record<string, string | undefined> = {}): RunResult {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TFVARS_DIR: tfvarsDir,
    }
    delete env.PROJECT_ID
    delete env.REGION
    delete env.APP_NAME
    for (const [k, v] of Object.entries(extraEnv)) {
      if (v === undefined) {
        delete env[k]
      } else {
        env[k] = v
      }
    }
    const res = spawnSync('bash', [TFVAR_SCRIPT, ...args], {
      encoding: 'utf8',
      env,
    })
    return {
      status: res.status,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
    }
  }

  beforeEach(() => {
    tfvarsDir = mkdtempSync(path.join(tmpdir(), 'tfvar-sh-test-'))
    writeFileSync(
      path.join(tfvarsDir, 'staging.tfvars'),
      [
        '# project_id = "commented-hash-project"',
        '// project_id = "commented-slash-project"',
        'environment      = "staging"',
        'project_id       = "rtp-staging-123" # trailing hash comment',
        'region           = "us-west1" // trailing slash comment',
        'app_name         = "custom-planner"',
        'domain_name      = ""',
        'hash_in_value    = "prefix#suffix"',
        'slash_in_value   = "https://example.com"',
        'escaped_quote    = "say \\"hi\\" \\\\ ok"',
        'secrets_version  = 4 # unquoted int',
        'supabase_region  = "us-west-2"',
        'nextauth_url     = "https://staging.example.com"',
        'discord_bot_token = "super-secret-bot-token"',
        'supabase_db_password = "super-secret-db-password"',
        'nextauth_secret  = "super-secret-nextauth"',
      ].join('\r\n') + '\r\n'
    )
    writeFileSync(
      path.join(tfvarsDir, 'prod.tfvars'),
      ['environment = "prod"', 'project_id  = "rtp-prod-456"', 'region      = "us-central1"'].join(
        '\n'
      ) + '\n'
    )
  })

  afterEach(() => {
    rmSync(tfvarsDir, { recursive: true, force: true })
  })

  describe('list', () => {
    it('lists available environments sorted alphabetically without .tfvars extension', () => {
      const res = runTfvar(['list'])
      expect(res.status).toBe(0)
      expect(res.stdout.trim().split('\n')).toEqual(['prod', 'staging'])
    })

    it('exits 0 with empty output when no .tfvars files exist', () => {
      const emptyDir = mkdtempSync(path.join(tmpdir(), 'tfvar-empty-'))
      try {
        const res = spawnSync('bash', [TFVAR_SCRIPT, 'list'], {
          encoding: 'utf8',
          env: { ...process.env, TFVARS_DIR: emptyDir },
        })
        expect(res.status).toBe(0)
        expect(res.stdout).toBe('')
      } finally {
        rmSync(emptyDir, { recursive: true, force: true })
      }
    })
  })

  describe('get', () => {
    it('parses quoted values, ignores commented lines, and handles CRLF endings', () => {
      expect(runTfvar(['get', 'staging', 'project_id']).stdout.trim()).toBe('rtp-staging-123')
      expect(runTfvar(['get', 'staging', 'region']).stdout.trim()).toBe('us-west1')
      expect(runTfvar(['get', 'staging', 'app_name']).stdout.trim()).toBe('custom-planner')
    })

    it('preserves # and // inside double quotes and unescapes quotes and backslashes', () => {
      expect(runTfvar(['get', 'staging', 'hash_in_value']).stdout.trim()).toBe('prefix#suffix')
      expect(runTfvar(['get', 'staging', 'slash_in_value']).stdout.trim()).toBe(
        'https://example.com'
      )
      expect(runTfvar(['get', 'staging', 'escaped_quote']).stdout.trim()).toBe('say "hi" \\ ok')
    })

    it('parses unquoted scalars with inline comments', () => {
      const res = runTfvar(['get', 'staging', 'secrets_version'])
      expect(res.status).toBe(0)
      expect(res.stdout.trim()).toBe('4')
    })

    it('falls back to default for empty string or missing key', () => {
      const emptyRes = runTfvar(['get', 'staging', 'domain_name', 'fallback.example.com'])
      expect(emptyRes.status).toBe(0)
      expect(emptyRes.stdout.trim()).toBe('fallback.example.com')

      const missingRes = runTfvar(['get', 'prod', 'app_name', 'race-team-planner'])
      expect(missingRes.status).toBe(0)
      expect(missingRes.stdout.trim()).toBe('race-team-planner')

      const emptyDefaultRes = runTfvar(['get', 'prod', 'domain_name', ''])
      expect(emptyDefaultRes.status).toBe(0)
      expect(emptyDefaultRes.stdout).toBe('\n')
    })

    it('fails clearly when key is missing and no default is provided', () => {
      const res = runTfvar(['get', 'prod', 'nonexistent_key'])
      expect(res.status).toBe(1)
      expect(res.stderr).toContain("Error: 'nonexistent_key' not found")
    })

    it('fails with actionable message listing available environments when tfvars file is missing', () => {
      const res = runTfvar(['get', 'qa', 'project_id'])
      expect(res.status).toBe(1)
      expect(res.stderr).toContain('qa.tfvars not found')
      expect(res.stderr).toContain('staging')
      expect(res.stderr).toContain('prod')
      expect(res.stderr).toContain('cp terraform/terraform.tfvars.example terraform/qa.tfvars')
    })

    it('honors PROJECT_ID, REGION, and APP_NAME environment overrides', () => {
      expect(
        runTfvar(['get', 'staging', 'project_id'], { PROJECT_ID: 'override-proj' }).stdout.trim()
      ).toBe('override-proj')
      expect(runTfvar(['get', 'staging', 'region'], { REGION: 'europe-west1' }).stdout.trim()).toBe(
        'europe-west1'
      )
      expect(
        runTfvar(['get', 'staging', 'app_name'], { APP_NAME: 'override-app' }).stdout.trim()
      ).toBe('override-app')
      // Override works even when tfvars file does not exist
      expect(
        runTfvar(['get', 'missing', 'project_id'], { PROJECT_ID: 'env-only-proj' }).stdout.trim()
      ).toBe('env-only-proj')
    })

    it('rejects invalid environment names and path traversal attempts', () => {
      for (const badEnv of ['../prod', 'staging/../../etc/passwd', 'staging;ls', 'bad env']) {
        const res = runTfvar(['get', badEnv, 'project_id'])
        expect(res.status).toBe(1)
        expect(res.stderr).toContain('Invalid environment name')
      }
    })

    it('rejects invalid variable keys', () => {
      for (const badKey of ['123abc', 'project-id', 'project_id;id', 'a.b']) {
        const res = runTfvar(['get', 'staging', badKey])
        expect(res.status).toBe(1)
        expect(res.stderr).toContain('Invalid variable key')
      }
    })

    it('fails with exit 1 on unterminated quoted strings even when a default is provided', () => {
      writeFileSync(
        path.join(tfvarsDir, 'broken.tfvars'),
        ['project_id = "unterminated', 'app_name = "ok"'].join('\n') + '\n'
      )

      const withoutDefault = runTfvar(['get', 'broken', 'project_id'])
      expect(withoutDefault.status).toBe(1)
      expect(withoutDefault.stderr).toContain("Unterminated quoted string for 'project_id'")
      expect(withoutDefault.stderr).not.toContain('not found')

      const withDefault = runTfvar(['get', 'broken', 'project_id', 'fallback-proj'])
      expect(withDefault.status).toBe(1)
      expect(withDefault.stderr).toContain("Unterminated quoted string for 'project_id'")
      expect(withDefault.stdout).toBe('')
    })

    it('refuses to print any sensitive variable key', () => {
      for (const key of SENSITIVE_KEYS) {
        const res = runTfvar(['get', 'staging', key])
        expect(res.status).toBe(1)
        expect(res.stderr).toContain(`Refusing to print sensitive variable '${key}'`)
        expect(res.stdout).toBe('')
      }
    })
  })

  describe('info', () => {
    it('prints resolved non-sensitive variables and derived GCP targets without secrets', () => {
      const res = runTfvar(['info', 'staging'])
      expect(res.status).toBe(0)
      expect(res.stdout).toContain('staging')
      expect(res.stdout).toContain('rtp-staging-123')
      expect(res.stdout).toContain('us-west1')
      expect(res.stdout).toContain('custom-planner')
      expect(res.stdout).toContain('rtp-staging-123-tf-state')
      expect(res.stdout).toContain('terraform/state/staging')
      expect(res.stdout).toContain('rtp-staging-123-db-backups')
      expect(res.stdout).toContain('us-west1-docker.pkg.dev/rtp-staging-123/custom-planner')
      expect(res.stdout).toContain('https://staging.example.com')
      expect(res.stdout).toContain('us-west-2')

      // Must never leak secrets
      expect(res.stdout).not.toContain('super-secret-bot-token')
      expect(res.stdout).not.toContain('super-secret-db-password')
      expect(res.stdout).not.toContain('super-secret-nextauth')
    })

    it('defaults app_name when omitted in tfvars', () => {
      const res = runTfvar(['info', 'prod'])
      expect(res.status).toBe(0)
      expect(res.stdout).toContain('race-team-planner')
      expect(res.stdout).toContain('us-central1-docker.pkg.dev/rtp-prod-456/race-team-planner')
    })
  })
})
