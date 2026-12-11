import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isSkippedPushRef,
  listTerraformFiles,
  parseNameOnlyZ,
  parseNameStatusZ,
  parsePrePushLines,
  planPreCommitChecks,
  planPrePushChecks,
  toSafeFileArg,
} from './git-hooks.mjs'

describe('git-hooks helpers & parsers', () => {
  it('prefixes leading-dash filenames with ./ to prevent CLI option injection', () => {
    expect(toSafeFileArg('--write.ts')).toBe('./--write.ts')
    expect(toSafeFileArg('-file.tsx')).toBe('./-file.tsx')
    expect(toSafeFileArg('app/events/[id]/page.tsx')).toBe('app/events/[id]/page.tsx')
  })

  it('parses NUL-delimited git diff --name-status -z output including paths with spaces', () => {
    const raw = 'M\0app/events/page.tsx\0A\0docs/My Guide.md\0D\0old/file.ts\0'
    expect(parseNameStatusZ(raw)).toEqual([
      { status: 'M', path: 'app/events/page.tsx' },
      { status: 'A', path: 'docs/My Guide.md' },
      { status: 'D', path: 'old/file.ts' },
    ])
    expect(parseNameStatusZ('')).toEqual([])
  })

  it('parses NUL-delimited git diff --name-only -z output', () => {
    expect(parseNameOnlyZ('README.md\0CHANGELOG.md\0')).toEqual(['README.md', 'CHANGELOG.md'])
    expect(parseNameOnlyZ('')).toEqual([])
  })

  it('parses standard pre-push stdin ref lines and rejects invalid/flag-like SHAs', () => {
    const validA = '1111111111111111111111111111111111111111'
    const zero = '0000000000000000000000000000000000000000'
    const stdin = [
      `refs/heads/feat/test ${validA} refs/heads/feat/test ${zero}`,
      `refs/heads/evil --exec=id refs/heads/main ${zero}`,
      `refs/heads/evil2 ${validA} refs/heads/main --flag`,
    ].join('\n')

    expect(parsePrePushLines(stdin)).toEqual([
      {
        localRef: 'refs/heads/feat/test',
        localSha: validA,
        remoteRef: 'refs/heads/feat/test',
        remoteSha: zero,
      },
    ])
  })

  it('evaluates skipped push refs strictly by remoteRef (preventing pr-screenshots:main bypass)', () => {
    const sha = '1111111111111111111111111111111111111111'
    const zero = '0000000000000000000000000000000000000000'

    expect(isSkippedPushRef({ localSha: zero, remoteRef: 'refs/heads/main' })).toBe(true)
    expect(isSkippedPushRef({ localSha: sha, remoteRef: 'refs/tags/v1.10.0' })).toBe(true)
    expect(isSkippedPushRef({ localSha: sha, remoteRef: 'refs/heads/pr-screenshots' })).toBe(true)
    // Pushing pr-screenshots or a tag into main MUST NOT skip!
    expect(isSkippedPushRef({ localSha: sha, remoteRef: 'refs/heads/main' })).toBe(false)
  })
})

describe('planPreCommitChecks', () => {
  const alwaysFile = () => true

  it('runs full checks when nothing is staged (manual git hook run pre-commit)', () => {
    const plan = planPreCommitChecks([], { isFile: alwaysFile, hasTerraform: true })
    expect(plan).toEqual({
      mode: 'full-manual',
      docsOnly: false,
      prettier: { scope: 'all', files: [] },
      terraform: { scope: 'all', files: [] },
      lint: { scope: 'all', files: [] },
      typecheck: true,
      tests: { scope: 'all', files: [] },
    })
  })

  it('skips lint, typecheck, and tests on docs-only (*.md) commits', () => {
    const plan = planPreCommitChecks(
      [
        { status: 'M', path: 'CHANGELOG.md' },
        { status: 'M', path: 'AGENTS.md' },
      ],
      { isFile: alwaysFile, hasTerraform: true }
    )
    expect(plan).toEqual({
      mode: 'docs-only',
      docsOnly: true,
      prettier: { scope: 'files', files: ['CHANGELOG.md', 'AGENTS.md'] },
      terraform: null,
      lint: null,
      typecheck: false,
      tests: null,
    })
  })

  it('runs fast staged prettier, staged eslint, incremental typecheck, and vitest related for code commits', () => {
    const plan = planPreCommitChecks(
      [
        { status: 'M', path: 'app/events/[id]/page.tsx' },
        { status: 'M', path: 'app/components/EventDetailModal.module.css' },
      ],
      { isFile: alwaysFile, hasTerraform: true }
    )
    expect(plan).toEqual({
      mode: 'staged',
      docsOnly: false,
      prettier: {
        scope: 'files',
        files: ['app/events/[id]/page.tsx', 'app/components/EventDetailModal.module.css'],
      },
      terraform: null,
      lint: { scope: 'files', files: ['app/events/[id]/page.tsx'] },
      typecheck: true,
      tests: {
        scope: 'related',
        files: ['app/events/[id]/page.tsx', 'app/components/EventDetailModal.module.css'],
      },
    })
  })

  it('escalates to full lint and full tests when global config or schema files are staged', () => {
    const schemaPlan = planPreCommitChecks([{ status: 'M', path: 'prisma/schema.prisma' }], {
      isFile: alwaysFile,
      hasTerraform: false,
    })
    expect(schemaPlan.typecheck).toBe(true)
    expect(schemaPlan.tests).toEqual({ scope: 'all', files: [] })

    const pkgPlan = planPreCommitChecks([{ status: 'M', path: 'package.json' }], {
      isFile: alwaysFile,
      hasTerraform: false,
    })
    expect(pkgPlan.prettier).toEqual({ scope: 'all', files: [] })
    expect(pkgPlan.lint).toEqual({ scope: 'all', files: [] })
    expect(pkgPlan.typecheck).toBe(true)
    expect(pkgPlan.tests).toEqual({ scope: 'all', files: [] })
  })

  it('includes companion scripts/<name>.test.ts for shell scripts and git-hooks.test.ts for hooks', () => {
    const existing = new Set(['scripts/deploy.sh', 'scripts/deploy.test.ts'])
    const shPlan = planPreCommitChecks([{ status: 'M', path: 'scripts/deploy.sh' }], {
      isFile: (p) => existing.has(p),
      hasTerraform: false,
    })
    expect(shPlan.lint).toBeNull()
    expect(shPlan.typecheck).toBe(false)
    expect(shPlan.tests).toEqual({ scope: 'related', files: ['scripts/deploy.test.ts'] })

    const hookExisting = new Set(['.husky/pre-commit', 'scripts/git-hooks.test.ts'])
    const hookPlan = planPreCommitChecks([{ status: 'M', path: '.husky/pre-commit' }], {
      isFile: (p) => hookExisting.has(p),
      hasTerraform: false,
    })
    expect(hookPlan.tests).toEqual({ scope: 'related', files: ['scripts/git-hooks.test.ts'] })
  })

  it('excludes deleted files and non-regular files (symlinks) from prettier/eslint/vitest lists', () => {
    const regularFiles = new Set(['terraform/main.tf'])
    const plan = planPreCommitChecks(
      [
        { status: 'M', path: 'terraform/main.tf' },
        { status: 'A', path: '.codex/skills' },
        { status: 'D', path: 'lib/obsolete.ts' },
      ],
      {
        isFile: (p) => regularFiles.has(p),
        hasTerraform: true,
      }
    )
    expect(plan.prettier).toEqual({ scope: 'files', files: ['terraform/main.tf'] })
    expect(plan.terraform).toEqual({ scope: 'files', files: ['terraform/main.tf'] })
    expect(plan.lint).toBeNull()
    expect(plan.typecheck).toBe(true)
    expect(plan.tests).toBeNull()
  })
})

describe('planPrePushChecks', () => {
  const shaA = '1111111111111111111111111111111111111111'
  const zero = '0000000000000000000000000000000000000000'

  it('skips branch deletions, tags, and HEAD pushed to pr-screenshots', () => {
    const plan = planPrePushChecks([
      { localRef: '(delete)', localSha: zero, remoteRef: 'refs/heads/old', remoteSha: shaA },
      {
        localRef: 'refs/tags/v1.10.0',
        localSha: shaA,
        remoteRef: 'refs/tags/v1.10.0',
        remoteSha: zero,
      },
      {
        localRef: 'HEAD',
        localSha: shaA,
        remoteRef: 'refs/heads/pr-screenshots',
        remoteSha: zero,
      },
    ])
    expect(plan.skip).toBe(true)
    expect(plan.build).toBe(false)
    expect(plan.tests).toBe(false)
  })

  it('does NOT skip when local pr-screenshots or a tag is pushed to remote main', () => {
    const plan = planPrePushChecks(
      [
        {
          localRef: 'refs/heads/pr-screenshots',
          localSha: shaA,
          remoteRef: 'refs/heads/main',
          remoteSha: zero,
        },
      ],
      { changedFiles: null, hasTerraform: true }
    )
    expect(plan.skip).toBe(false)
    expect(plan.lint).toBe(true)
    expect(plan.build).toBe(true)
    expect(plan.tests).toBe(true)
  })

  it('runs full checks when refLines is empty (manual git hook run pre-push) or changedFiles is empty/null', () => {
    const manualPlan = planPrePushChecks([], { changedFiles: null, hasTerraform: false })
    expect(manualPlan.skip).toBe(false)
    expect(manualPlan.build).toBe(true)
    expect(manualPlan.tests).toBe(true)

    const emptyDiffPlan = planPrePushChecks(
      [
        {
          localRef: 'refs/heads/feat/x',
          localSha: shaA,
          remoteRef: 'refs/heads/feat/x',
          remoteSha: zero,
        },
      ],
      { changedFiles: [], hasTerraform: false }
    )
    expect(emptyDiffPlan.docsOnly).toBe(false)
    expect(emptyDiffPlan.build).toBe(true)
  })

  it('checks prettier only on docs-only (*.md) pushes and full checks on mixed code pushes', () => {
    const docsPlan = planPrePushChecks(
      [
        {
          localRef: 'refs/heads/docs/readme',
          localSha: shaA,
          remoteRef: 'refs/heads/docs/readme',
          remoteSha: zero,
        },
      ],
      { changedFiles: ['README.md', 'CHANGELOG.md'], hasTerraform: true }
    )
    expect(docsPlan.skip).toBe(false)
    expect(docsPlan.docsOnly).toBe(true)
    expect(docsPlan.prettier).toEqual({ scope: 'all' })
    expect(docsPlan.build).toBe(false)

    const codePlan = planPrePushChecks(
      [
        {
          localRef: 'refs/heads/feat/new',
          localSha: shaA,
          remoteRef: 'refs/heads/feat/new',
          remoteSha: zero,
        },
      ],
      { changedFiles: ['app/events/page.tsx', 'CHANGELOG.md'], hasTerraform: true }
    )
    expect(codePlan.docsOnly).toBe(false)
    expect(codePlan.terraform).toEqual({ scope: 'all' })
    expect(codePlan.lint).toBe(true)
    expect(codePlan.build).toBe(true)
    expect(codePlan.tests).toBe(true)
  })
})

function createTestRepoFixture() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rtp-git-hooks-'))
  const logFile = path.join(tmpDir, 'invocations.jsonl')
  const binDir = path.join(tmpDir, 'node_modules', '.bin')
  const fakePathDir = path.join(tmpDir, 'fake-bin')
  fs.mkdirSync(binDir, { recursive: true })
  fs.mkdirSync(fakePathDir, { recursive: true })

  const makeNodeShim = (dir: string, name: string, exitCode = 0) => {
    const shimPath = path.join(dir, name)
    const script = [
      `#!${process.execPath}`,
      `const fs = require('node:fs');`,
      `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ cmd: ${JSON.stringify(name)}, argv: process.argv.slice(2) }) + '\\n');`,
      `process.exit(${exitCode});`,
    ].join('\n')
    fs.writeFileSync(shimPath, script, { mode: 0o755 })
  }

  makeNodeShim(binDir, 'prettier')
  makeNodeShim(binDir, 'eslint')
  makeNodeShim(binDir, 'vitest')
  makeNodeShim(fakePathDir, 'npm')
  makeNodeShim(fakePathDir, 'terraform')

  execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpDir })

  const readInvocations = (): Array<{ cmd: string; argv: string[] }> => {
    if (!fs.existsSync(logFile)) return []
    const content = fs.readFileSync(logFile, 'utf8').trim()
    if (!content) return []
    return content.split('\n').map((line) => JSON.parse(line))
  }

  return { tmpDir, logFile, binDir, fakePathDir, makeNodeShim, readInvocations }
}

describe('git-hooks CLI end-to-end with shimmed binaries', () => {
  const scriptPath = path.resolve(process.cwd(), 'scripts/git-hooks.mjs')

  it('safely handles leading-dash filenames, spaces, bracket routes, symlinks, and .tf-only terraform files in pre-commit', () => {
    const { tmpDir, fakePathDir, readInvocations } = createTestRepoFixture()
    try {
      fs.mkdirSync(path.join(tmpDir, 'app/events/[id]'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'terraform'), { recursive: true })
      fs.writeFileSync(path.join(tmpDir, 'app/events/[id]/page.tsx'), 'export default null\n')
      fs.writeFileSync(path.join(tmpDir, '-flag-file.ts'), 'export const a = 1\n')
      fs.writeFileSync(path.join(tmpDir, 'terraform/main.tf'), 'terraform {}\n')
      fs.writeFileSync(path.join(tmpDir, 'terraform/staging.tfvars'), 'env = "staging"\n')
      fs.symlinkSync('app/events/[id]/page.tsx', path.join(tmpDir, 'linked.tsx'))

      // listTerraformFiles excludes .tfvars!
      expect(listTerraformFiles(tmpDir)).toEqual(['terraform/main.tf'])

      execFileSync(
        'git',
        [
          'add',
          '--',
          'app/events/[id]/page.tsx',
          '-flag-file.ts',
          'terraform/main.tf',
          'linked.tsx',
        ],
        { cwd: tmpDir }
      )

      execFileSync(process.execPath, [scriptPath, 'pre-commit'], {
        cwd: tmpDir,
        env: { ...process.env, PATH: `${fakePathDir}:${process.env.PATH}` },
        stdio: 'pipe',
      })

      expect(readInvocations()).toEqual([
        {
          cmd: 'prettier',
          argv: [
            '--check',
            '--ignore-unknown',
            '--no-error-on-unmatched-pattern',
            '--',
            './-flag-file.ts',
            'app/events/[id]/page.tsx',
            'terraform/main.tf',
          ],
        },
        {
          cmd: 'terraform',
          argv: ['fmt', '-check', '-diff', 'terraform/main.tf'],
        },
        {
          cmd: 'eslint',
          argv: [
            '--max-warnings=0',
            '--no-warn-ignored',
            '--',
            './-flag-file.ts',
            'app/events/[id]/page.tsx',
          ],
        },
        {
          cmd: 'npm',
          argv: ['run', 'typecheck'],
        },
        {
          cmd: 'vitest',
          argv: [
            'related',
            '--run',
            '--passWithNoTests',
            './-flag-file.ts',
            'app/events/[id]/page.tsx',
          ],
        },
      ])
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('runs pre-push docs-only shortcut, full branch push (excluding .tfvars), and skips pr-screenshots', () => {
    const { tmpDir, logFile, fakePathDir, readInvocations } = createTestRepoFixture()
    const zero = '0000000000000000000000000000000000000000'
    try {
      fs.mkdirSync(path.join(tmpDir, 'terraform'), { recursive: true })
      fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Init\n')
      fs.writeFileSync(path.join(tmpDir, 'terraform/main.tf'), 'terraform {}\n')
      fs.writeFileSync(path.join(tmpDir, 'terraform/prod.tfvars'), 'secret = "local"\n')
      execFileSync('git', ['add', 'README.md', 'terraform/main.tf'], { cwd: tmpDir })
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' })
      const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: tmpDir,
        encoding: 'utf8',
      }).trim()

      // 1. Docs-only branch push -> Prettier only!
      execFileSync('git', ['checkout', '-b', 'docs/only'], { cwd: tmpDir, stdio: 'ignore' })
      fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Updated\n')
      execFileSync('git', ['add', 'README.md'], { cwd: tmpDir })
      execFileSync('git', ['commit', '-m', 'docs update'], { cwd: tmpDir, stdio: 'ignore' })
      const docsSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: tmpDir,
        encoding: 'utf8',
      }).trim()

      execFileSync(process.execPath, [scriptPath, 'pre-push'], {
        cwd: tmpDir,
        input: `refs/heads/docs/only ${docsSha} refs/heads/docs/only ${zero}\n`,
        env: { ...process.env, PATH: `${fakePathDir}:${process.env.PATH}` },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      expect(readInvocations()).toEqual([{ cmd: 'prettier', argv: ['--check', '.'] }])

      // 2. Code push -> full prettier, terraform (.tf only!), lint, build, test
      fs.rmSync(logFile, { force: true })
      fs.writeFileSync(path.join(tmpDir, 'index.ts'), 'export const ok = true\n')
      execFileSync('git', ['add', 'index.ts'], { cwd: tmpDir })
      execFileSync('git', ['commit', '-m', 'code update'], { cwd: tmpDir, stdio: 'ignore' })
      const codeSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: tmpDir,
        encoding: 'utf8',
      }).trim()

      execFileSync(process.execPath, [scriptPath, 'pre-push'], {
        cwd: tmpDir,
        input: `refs/heads/feat/code ${codeSha} refs/heads/feat/code ${baseSha}\n`,
        env: { ...process.env, PATH: `${fakePathDir}:${process.env.PATH}` },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      expect(readInvocations()).toEqual([
        { cmd: 'prettier', argv: ['--check', '.'] },
        { cmd: 'terraform', argv: ['fmt', '-check', '-diff', 'terraform/main.tf'] },
        { cmd: 'npm', argv: ['run', 'lint'] },
        { cmd: 'npm', argv: ['run', 'build'] },
        { cmd: 'npm', argv: ['test', '--', '--run'] },
      ])

      // 3. Detached HEAD push to pr-screenshots -> skipped completely
      fs.rmSync(logFile, { force: true })
      execFileSync(process.execPath, [scriptPath, 'pre-push'], {
        cwd: tmpDir,
        input: `HEAD ${codeSha} refs/heads/pr-screenshots ${zero}\n`,
        env: { ...process.env, PATH: `${fakePathDir}:${process.env.PATH}` },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      expect(readInvocations()).toEqual([])
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('propagates failing tool exit codes cleanly without dumping Node stack traces', () => {
    const { tmpDir, binDir, fakePathDir, makeNodeShim } = createTestRepoFixture()
    try {
      makeNodeShim(binDir, 'eslint', 2)
      fs.writeFileSync(path.join(tmpDir, 'broken.ts'), 'export const bad = 1\n')
      execFileSync('git', ['add', 'broken.ts'], { cwd: tmpDir })

      let caught: { status?: number; stderr?: string } | null = null
      try {
        execFileSync(process.execPath, [scriptPath, 'pre-commit'], {
          cwd: tmpDir,
          env: { ...process.env, PATH: `${fakePathDir}:${process.env.PATH}` },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch (err) {
        caught = err as { status?: number; stderr?: string }
      }

      expect(caught).not.toBeNull()
      expect(caught?.status).toBe(2)
      expect(caught?.stderr ?? '').not.toContain('execFileSync')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
