// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const DEPLOY_SCRIPT_SRC = path.resolve(__dirname, 'deploy.sh')

interface RunResult {
  status: number | null
  stdout: string
  stderr: string
  calls: string[]
}

describe('scripts/deploy.sh prod release tag guard and --app-only mode', () => {
  let repoDir: string
  let fakeBinDir: string
  let callLogPath: string

  function git(args: string[]) {
    return execFileSync('git', args, {
      cwd: repoDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    }).trim()
  }

  function runDeploy(...args: string[]): RunResult {
    writeFileSync(callLogPath, '')
    const res = spawnSync('bash', [path.join(repoDir, 'scripts', 'deploy.sh'), ...args], {
      cwd: repoDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${fakeBinDir}:${process.env.PATH ?? ''}`,
        CALL_LOG_PATH: callLogPath,
      },
    })
    const rawLog = readFileSync(callLogPath, 'utf8')
    const calls = rawLog
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    return {
      status: res.status,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
      calls,
    }
  }

  beforeEach(() => {
    repoDir = mkdtempSync(path.join(tmpdir(), 'deploy-sh-test-'))
    fakeBinDir = path.join(repoDir, 'fake-bin')
    callLogPath = path.join(repoDir, 'tool-calls.log')
    mkdirSync(path.join(repoDir, 'scripts'), { recursive: true })
    mkdirSync(path.join(repoDir, 'terraform'), { recursive: true })
    mkdirSync(fakeBinDir, { recursive: true })

    copyFileSync(DEPLOY_SCRIPT_SRC, path.join(repoDir, 'scripts', 'deploy.sh'))
    chmodSync(path.join(repoDir, 'scripts', 'deploy.sh'), 0o755)

    // Stub external tools so deploy.sh completes cleanly once validation passes
    for (const tool of ['terraform', 'gcloud', 'docker']) {
      const stubPath = path.join(fakeBinDir, tool)
      writeFileSync(
        stubPath,
        `#!/bin/bash\nif [ -n "$CALL_LOG_PATH" ]; then echo "${tool} $*" >> "$CALL_LOG_PATH"; fi\nexit 0\n`
      )
      chmodSync(stubPath, 0o755)
    }

    writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify({ name: 'test-app', version: '1.7.0' }, null, 2) + '\n'
    )
    writeFileSync(
      path.join(repoDir, 'terraform', 'prod.tfvars'),
      [
        'environment = "prod"',
        'project_id  = "test-prod-project"',
        'region      = "us-central1"',
        'app_name    = "race-team-planner"',
      ].join('\n') + '\n'
    )
    writeFileSync(
      path.join(repoDir, 'terraform', 'staging.tfvars'),
      [
        'environment = "staging"',
        'project_id  = "test-staging-project"',
        'region      = "us-west1"',
        'app_name    = "race-team-planner"',
      ].join('\n') + '\n'
    )
    writeFileSync(path.join(repoDir, '.gitignore'), 'fake-bin/\ntool-calls.log\n')

    git(['init'])
    git(['add', '.'])
    git(['commit', '-m', 'Initial commit'])
  })

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true })
  })

  it('rejects prod deploy when working tree is dirty', () => {
    git(['tag', '-a', 'v1.7.0', '-m', 'Release v1.7.0'])
    writeFileSync(path.join(repoDir, 'untracked.txt'), 'dirty')

    const res = runDeploy('prod')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain('Working tree has uncommitted or untracked changes')
  })

  it('rejects prod deploy when HEAD has no matching version tag', () => {
    const res = runDeploy('prod')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain("Production deploys require HEAD to be tagged with 'v1.7.0'")
  })

  it('rejects prod deploy when HEAD is tagged with a mismatched version', () => {
    git(['tag', '-a', 'v1.6.9', '-m', 'Release v1.6.9'])

    const res = runDeploy('prod')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain("Production deploys require HEAD to be tagged with 'v1.7.0'")
  })

  it('rejects prod deploy when the matching version tag is lightweight instead of annotated', () => {
    git(['tag', 'v1.7.0'])

    const res = runDeploy('prod')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain("Tag 'v1.7.0' must be an annotated git tag")
  })

  it('rejects prod deploy when package.json version is not valid X.Y.Z semver', () => {
    writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify({ name: 'test-app', version: '1.7.0-beta.1' }, null, 2) + '\n'
    )
    git(['add', 'package.json'])
    git(['commit', '-m', 'Pre-release version'])
    git(['tag', '-a', 'v1.7.0-beta.1', '-m', 'Pre-release'])

    const res = runDeploy('prod')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain('is not a valid semver release')
  })

  it('allows prod deploy when HEAD has an annotated tag matching package.json version', () => {
    git(['tag', '-a', 'v1.7.0', '-m', 'Release v1.7.0'])
    const shortSha = git(['rev-parse', '--short=7', 'HEAD'])

    const res = runDeploy('prod')
    expect(res.status).toBe(0)
    expect(res.stdout).toContain(`Image Tag: v1.7.0-${shortSha}`)
    expect(res.stdout).toContain('Deployment to prod complete')
    expect(res.calls.some((c) => c.startsWith('terraform apply'))).toBe(true)
    expect(res.calls.some((c) => c.includes('Dockerfile.migrate'))).toBe(true)
    expect(res.calls.some((c) => c.includes('Dockerfile.dbtools'))).toBe(true)
    expect(res.calls.some((c) => c.startsWith('gcloud run jobs execute'))).toBe(true)
    expect(res.calls.some((c) => c.startsWith('gcloud run services update'))).toBe(true)
  })

  it('allows staging deploy without a git tag', () => {
    const shortSha = git(['rev-parse', '--short=7', 'HEAD'])

    const res = runDeploy('staging')
    expect(res.status).toBe(0)
    expect(res.stdout).toContain(`Image Tag: ${shortSha}`)
    expect(res.stdout).toContain('Deployment to staging complete')
    expect(res.calls.some((c) => c.startsWith('terraform init'))).toBe(true)
    expect(
      res.calls.some((c) => c.startsWith('gcloud run jobs update race-team-planner-db-wipe'))
    ).toBe(true)
  })

  it('still enforces prod release tag guard with --app-only', () => {
    const res = runDeploy('prod', '--app-only')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain("Production deploys require HEAD to be tagged with 'v1.7.0'")
    expect(res.calls).toEqual([])
  })

  it('skips Terraform, migrate/dbtools images, and Cloud Run jobs in --app-only mode', () => {
    const shortSha = git(['rev-parse', '--short=7', 'HEAD'])

    const res = runDeploy('staging', '--app-only')
    expect(res.status).toBe(0)
    expect(res.stdout).toContain(`Image Tag: ${shortSha}`)
    expect(res.stdout).toContain('Mode: app-only')
    expect(res.stdout).toContain('App-only deployment to staging complete')

    expect(res.calls.some((c) => c.startsWith('terraform '))).toBe(false)
    expect(res.calls.some((c) => c.includes('Dockerfile.migrate'))).toBe(false)
    expect(res.calls.some((c) => c.includes('Dockerfile.dbtools'))).toBe(false)
    expect(res.calls.some((c) => c.startsWith('gcloud run jobs '))).toBe(false)

    expect(res.calls.some((c) => c.startsWith('gcloud auth configure-docker'))).toBe(true)
    expect(res.calls.filter((c) => c.startsWith('docker build ')).length).toBe(1)
    expect(res.calls.filter((c) => c.startsWith('docker push ')).length).toBe(2)
    expect(
      res.calls.some((c) => c.startsWith('gcloud run services update race-team-planner'))
    ).toBe(true)
  })

  it('rejects unknown CLI flags with exit 1', () => {
    const res = runDeploy('staging', '--bogus')
    expect(res.status).toBe(1)
    expect(res.stderr).toContain("Error: Unknown option '--bogus'")
    expect(res.calls).toEqual([])
  })
})
