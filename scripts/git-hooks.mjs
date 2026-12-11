#!/usr/bin/env node
/**
 * Fast, portable Git hook runner for Husky (`pre-commit` and `pre-push`).
 *
 * - `pre-commit`: Runs staged-aware Prettier, Terraform fmt, ESLint,
 *   incremental `tsc --noEmit`, and `vitest related --run` (~15-25s typical).
 *   Automatically escalates to full-repo checks when global config files
 *   (or nothing, e.g. manual `git hook run pre-commit`) are staged.
 * - `pre-push`: Runs full-repo Prettier, Terraform fmt, ESLint, `next build`,
 *   and full `vitest --run` once before code leaves your machine (skipping
 *   tags, deletions, and `pr-screenshots`; docs-only pushes check Prettier only).
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const GIT_SHA_RE = /^[0-9a-f]{40,64}$/i
const ZERO_SHA_RE = /^0{40,64}$/

const PRETTIER_GLOBAL_RE =
  /^(?:\.prettierrc(?:\..*)?|\.prettierignore|package\.json|package-lock\.json)$/
const LINT_GLOBAL_RE =
  /^(?:eslint\.config\..*|package\.json|package-lock\.json|tsconfig\.json|next\.config\..*)$/
const TYPECHECK_TRIGGER_RE =
  /(?:\.(?:[cm]?ts|tsx)$|^(?:tsconfig\.json|package\.json|package-lock\.json|prisma\/schema\.prisma|next\.config\..*)$)/
const TEST_GLOBAL_RE =
  /^(?:vitest\.config\..*|vitest\.setup\..*|package\.json|package-lock\.json|prisma\/schema\.prisma|next\.config\..*|tsconfig\.json)$/
const LINTABLE_FILE_RE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/
const TEST_RELATED_FILE_RE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx|css)$/
const TERRAFORM_FILE_RE = /^terraform\/.*\.tf$/
const MARKDOWN_FILE_RE = /\.md$/i

/**
 * Prefix paths starting with `-` with `./` so CLIs never parse filenames as flags.
 * Works safely with tools that reject `--` before positional file args (like Vitest `cac`).
 * @param {string} filePath
 * @returns {string}
 */
export function toSafeFileArg(filePath) {
  return filePath.startsWith('-') ? `./${filePath}` : filePath
}

/**
 * Check whether a path is an existing regular file (excluding symlinks and directories).
 * @param {string} absPath
 * @returns {boolean}
 */
export function isRegularFile(absPath) {
  try {
    return fs.lstatSync(absPath).isFile()
  } catch {
    return false
  }
}

/**
 * Check whether a pre-push ref update should be skipped (branch deletion, tag, or pr-screenshots).
 * Always inspects `remoteRef` (the ref actually being updated on the remote).
 * @param {{ localSha: string, remoteRef: string }} refLine
 * @returns {boolean}
 */
export function isSkippedPushRef({ localSha, remoteRef }) {
  return (
    ZERO_SHA_RE.test(localSha) ||
    remoteRef.startsWith('refs/tags/') ||
    remoteRef === 'refs/heads/pr-screenshots'
  )
}

/**
 * Parse `git diff --cached --no-renames --name-status -z` output.
 * @param {string} raw
 * @returns {Array<{ status: string, path: string }>}
 */
export function parseNameStatusZ(raw) {
  if (!raw) return []
  const tokens = raw.split('\0').filter((t) => t.length > 0)
  const entries = []
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    entries.push({ status: tokens[i], path: tokens[i + 1] })
  }
  return entries
}

/**
 * Parse `git diff --name-only -z` output.
 * @param {string} raw
 * @returns {string[]}
 */
export function parseNameOnlyZ(raw) {
  if (!raw) return []
  return raw.split('\0').filter((t) => t.length > 0)
}

/**
 * Parse `pre-push` stdin lines (`<local_ref> <local_sha> <remote_ref> <remote_sha>`).
 * Validates SHAs strictly so untrusted input is never passed as git flags.
 * @param {string} stdinText
 * @returns {Array<{ localRef: string, localSha: string, remoteRef: string, remoteSha: string }>}
 */
export function parsePrePushLines(stdinText) {
  if (!stdinText) return []
  return stdinText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [localRef = '', localSha = '', remoteRef = '', remoteSha = ''] = line.split(/\s+/)
      return { localRef, localSha, remoteRef, remoteSha }
    })
    .filter(
      (entry) =>
        Boolean(entry.localRef && entry.remoteRef) &&
        GIT_SHA_RE.test(entry.localSha) &&
        GIT_SHA_RE.test(entry.remoteSha)
    )
}

/**
 * Pure planner for `pre-commit` checks given staged file entries.
 *
 * @param {Array<{ status: string, path: string }>} stagedEntries
 * @param {{ isFile?: (p: string) => boolean, hasTerraform?: boolean }} [options]
 */
export function planPreCommitChecks(stagedEntries, options = {}) {
  const isFile = options.isFile ?? ((p) => isRegularFile(p))
  const hasTerraform = options.hasTerraform ?? false

  const allPaths = stagedEntries.map((e) => e.path)
  const existingPaths = stagedEntries
    .filter((e) => !e.status.startsWith('D') && isFile(e.path))
    .map((e) => e.path)

  // Manual `git hook run pre-commit` with nothing staged -> run full repo verification.
  if (allPaths.length === 0) {
    return {
      mode: 'full-manual',
      docsOnly: false,
      prettier: { scope: 'all', files: [] },
      terraform: hasTerraform ? { scope: 'all', files: [] } : null,
      lint: { scope: 'all', files: [] },
      typecheck: true,
      tests: { scope: 'all', files: [] },
    }
  }

  const prettierGlobal = allPaths.some((p) => PRETTIER_GLOBAL_RE.test(p))
  const prettier = prettierGlobal
    ? { scope: 'all', files: [] }
    : existingPaths.length > 0
      ? { scope: 'files', files: existingPaths }
      : null

  const stagedTf = existingPaths.filter((p) => TERRAFORM_FILE_RE.test(p))
  const terraform = hasTerraform && stagedTf.length > 0 ? { scope: 'files', files: stagedTf } : null

  if (allPaths.every((p) => MARKDOWN_FILE_RE.test(p))) {
    return {
      mode: 'docs-only',
      docsOnly: true,
      prettier,
      terraform: null,
      lint: null,
      typecheck: false,
      tests: null,
    }
  }

  const lintGlobal = allPaths.some((p) => LINT_GLOBAL_RE.test(p))
  const lintFiles = existingPaths.filter((p) => LINTABLE_FILE_RE.test(p))
  const lint = lintGlobal
    ? { scope: 'all', files: [] }
    : lintFiles.length > 0
      ? { scope: 'files', files: lintFiles }
      : null

  const typecheck = allPaths.some((p) => TYPECHECK_TRIGGER_RE.test(p))

  const testGlobal = allPaths.some((p) => TEST_GLOBAL_RE.test(p))
  let tests = null
  if (testGlobal) {
    tests = { scope: 'all', files: [] }
  } else {
    const relatedSet = new Set(existingPaths.filter((p) => TEST_RELATED_FILE_RE.test(p)))
    for (const p of allPaths) {
      const shMatch = /^scripts\/([^/]+)\.sh$/.exec(p)
      if (shMatch) {
        const companionTest = `scripts/${shMatch[1]}.test.ts`
        if (isFile(companionTest)) {
          relatedSet.add(companionTest)
        }
      }
      if (p.startsWith('.husky/') || p === 'scripts/git-hooks.mjs') {
        if (isFile('scripts/git-hooks.test.ts')) {
          relatedSet.add('scripts/git-hooks.test.ts')
        }
      }
    }
    const relatedFiles = Array.from(relatedSet)
    if (relatedFiles.length > 0) {
      tests = { scope: 'related', files: relatedFiles }
    }
  }

  return {
    mode: 'staged',
    docsOnly: false,
    prettier,
    terraform,
    lint,
    typecheck,
    tests,
  }
}

/**
 * Pure planner for `pre-push` checks given push refs and changed files.
 *
 * @param {Array<{ localRef: string, localSha: string, remoteRef: string, remoteSha: string }>} refLines
 * @param {{ changedFiles?: string[] | null, hasTerraform?: boolean }} [options]
 */
export function planPrePushChecks(refLines, options = {}) {
  const hasTerraform = options.hasTerraform ?? false
  const changedFiles = options.changedFiles ?? null

  if (refLines.length > 0) {
    const activeCodeRefs = refLines.filter((ref) => !isSkippedPushRef(ref))

    if (activeCodeRefs.length === 0) {
      return {
        skip: true,
        reason:
          'Only branch deletions, tags, or pr-screenshots being pushed; skipping pre-push checks.',
        docsOnly: false,
        prettier: null,
        terraform: null,
        lint: false,
        build: false,
        tests: false,
      }
    }
  }

  if (
    Array.isArray(changedFiles) &&
    changedFiles.length > 0 &&
    changedFiles.every((p) => MARKDOWN_FILE_RE.test(p))
  ) {
    return {
      skip: false,
      reason: 'Docs-only push (*.md); checking Prettier formatting only.',
      docsOnly: true,
      prettier: { scope: 'all' },
      terraform: null,
      lint: false,
      build: false,
      tests: false,
    }
  }

  return {
    skip: false,
    reason: null,
    docsOnly: false,
    prettier: { scope: 'all' },
    terraform: hasTerraform ? { scope: 'all' } : null,
    lint: true,
    build: true,
    tests: true,
  }
}

/**
 * Pure-Node portable executable lookup on PATH (avoids non-POSIX `which`).
 * @param {string} cmd
 * @returns {boolean}
 */
export function commandExists(cmd) {
  const pathEnv = process.env.PATH || ''
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, cmd)
    try {
      if (fs.statSync(candidate).isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK)
        return true
      }
    } catch {
      // Keep scanning PATH
    }
  }
  return false
}

/**
 * Enumerate tracked/present `.tf` files inside `terraform/` (excluding local gitignored `.tfvars`).
 * @param {string} cwd
 * @returns {string[]}
 */
export function listTerraformFiles(cwd) {
  const tfDir = path.join(cwd, 'terraform')
  try {
    return fs
      .readdirSync(tfDir)
      .filter((name) => name.endsWith('.tf') && isRegularFile(path.join(tfDir, name)))
      .sort()
      .map((name) => path.posix.join('terraform', name))
  } catch {
    return []
  }
}

function resolveBin(name, cwd) {
  const localBin = path.join(cwd, 'node_modules', '.bin', name)
  if (fs.existsSync(localBin)) {
    return { cmd: localBin, prefixArgs: [] }
  }
  return { cmd: 'npx', prefixArgs: [name] }
}

function runCommand(cmd, args, cwd) {
  execFileSync(cmd, args, { cwd, stdio: 'inherit' })
}

function runBin(name, args, cwd) {
  const { cmd, prefixArgs } = resolveBin(name, cwd)
  runCommand(cmd, [...prefixArgs, ...args], cwd)
}

function getStagedEntries(cwd) {
  const out = execFileSync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--cached', '--no-renames', '--name-status', '-z'],
    { cwd, encoding: 'utf8' }
  )
  return parseNameStatusZ(out)
}

export function getChangedFilesForPush(refLines, cwd) {
  const files = new Set()
  for (const ref of refLines) {
    if (isSkippedPushRef(ref)) {
      continue
    }

    const { localSha, remoteSha } = ref
    if (!GIT_SHA_RE.test(localSha) || !GIT_SHA_RE.test(remoteSha)) {
      return null
    }

    let rangeBase = null
    if (!ZERO_SHA_RE.test(remoteSha)) {
      rangeBase = remoteSha
    } else {
      for (const candidate of ['origin/main', 'main']) {
        try {
          const base = execFileSync('git', ['merge-base', candidate, localSha], {
            cwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }).trim()
          if (GIT_SHA_RE.test(base)) {
            rangeBase = base
            break
          }
        } catch {
          // Try next candidate
        }
      }
    }

    if (!rangeBase) {
      // Cannot reliably determine minimal diff (e.g. initial/orphan branch push) -> run full checks
      return null
    }

    try {
      const out = execFileSync(
        'git',
        [
          '-c',
          'core.quotepath=false',
          'diff',
          '--no-renames',
          '--name-only',
          '-z',
          `${rangeBase}..${localSha}`,
        ],
        { cwd, encoding: 'utf8' }
      )
      for (const f of parseNameOnlyZ(out)) {
        files.add(f)
      }
    } catch {
      return null
    }
  }
  return Array.from(files)
}

function runTerraformCheck(scope, files, cwd) {
  const targets = scope === 'all' ? listTerraformFiles(cwd) : files
  if (targets.length === 0) return
  runCommand('terraform', ['fmt', '-check', '-diff', ...targets.map(toSafeFileArg)], cwd)
}

export function runPreCommit(cwd = process.cwd()) {
  const stagedEntries = getStagedEntries(cwd)
  const hasTerraform = commandExists('terraform') && listTerraformFiles(cwd).length > 0
  const plan = planPreCommitChecks(stagedEntries, {
    isFile: (p) => isRegularFile(path.join(cwd, p)),
    hasTerraform,
  })

  if (plan.prettier) {
    if (plan.prettier.scope === 'all') {
      runBin('prettier', ['--check', '.'], cwd)
    } else {
      runBin(
        'prettier',
        [
          '--check',
          '--ignore-unknown',
          '--no-error-on-unmatched-pattern',
          '--',
          ...plan.prettier.files.map(toSafeFileArg),
        ],
        cwd
      )
    }
  }

  if (plan.terraform) {
    runTerraformCheck(plan.terraform.scope, plan.terraform.files, cwd)
  }

  if (plan.docsOnly) {
    process.stdout.write('Docs-only commit (*.md); skipping lint, typecheck, and tests.\n')
    return
  }

  if (plan.lint) {
    if (plan.lint.scope === 'all') {
      runCommand('npm', ['run', 'lint'], cwd)
    } else {
      runBin(
        'eslint',
        ['--max-warnings=0', '--no-warn-ignored', '--', ...plan.lint.files.map(toSafeFileArg)],
        cwd
      )
    }
  }

  if (plan.typecheck) {
    runCommand('npm', ['run', 'typecheck'], cwd)
  }

  if (plan.tests) {
    if (plan.tests.scope === 'all') {
      runCommand('npm', ['test', '--', '--run'], cwd)
    } else {
      // Note: Do NOT pass `--` before paths here; Vitest's `cac` parser places args after `--`
      // into `options['--']` instead of `relatedFiles`, silently skipping related tests.
      // Prefixing leading `-` filenames via `toSafeFileArg` safely prevents flag injection.
      runBin(
        'vitest',
        ['related', '--run', '--passWithNoTests', ...plan.tests.files.map(toSafeFileArg)],
        cwd
      )
    }
  }
}

export function runPrePush(cwd = process.cwd(), stdinText = '') {
  const refLines = parsePrePushLines(stdinText)
  const changedFiles = refLines.length > 0 ? getChangedFilesForPush(refLines, cwd) : null
  const hasTerraform = commandExists('terraform') && listTerraformFiles(cwd).length > 0
  const plan = planPrePushChecks(refLines, { changedFiles, hasTerraform })

  if (plan.skip) {
    if (plan.reason) {
      process.stdout.write(`${plan.reason}\n`)
    }
    return
  }

  if (plan.prettier) {
    runBin('prettier', ['--check', '.'], cwd)
  }

  if (plan.docsOnly) {
    if (plan.reason) {
      process.stdout.write(`${plan.reason}\n`)
    }
    return
  }

  if (plan.terraform) {
    runTerraformCheck('all', [], cwd)
  }

  if (plan.lint) {
    runCommand('npm', ['run', 'lint'], cwd)
  }

  if (plan.build) {
    runCommand('npm', ['run', 'build'], cwd)
  }

  if (plan.tests) {
    runCommand('npm', ['test', '--', '--run'], cwd)
  }
}

function readStdinSync() {
  if (process.stdin.isTTY) return ''
  try {
    return fs.readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function resolveRealPath(p) {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  resolveRealPath(process.argv[1]) === resolveRealPath(fileURLToPath(import.meta.url))

if (isMain) {
  const mode = process.argv[2]
  try {
    if (mode === 'pre-commit') {
      runPreCommit(process.cwd())
    } else if (mode === 'pre-push') {
      runPrePush(process.cwd(), readStdinSync())
    } else {
      process.stderr.write('Usage: node scripts/git-hooks.mjs <pre-commit|pre-push>\n')
      process.exit(1)
    }
  } catch (err) {
    if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
      process.exit(err.status || 1)
    }
    const message = err instanceof Error ? err.message : String(err)
    process.stderr.write(`${message}\n`)
    process.exit(1)
  }
}
