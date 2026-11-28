// @vitest-environment node
import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'

const RESTORE_SCRIPT = path.resolve(process.cwd(), 'scripts/restore-db.sh')
const WIPE_SCRIPT = path.resolve(process.cwd(), 'scripts/wipe-db.sh')

describe('backup/restore shell script security guards', () => {
  const tempDirs: string[] = []

  const makeTempDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rtp-restore-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function createStubBin(dir: string, psqlLogPath: string) {
    const binDir = path.join(dir, 'bin')
    execFileSync('mkdir', ['-p', binDir])

    const writeStub = (name: string, content: string) => {
      const file = path.join(binDir, name)
      writeFileSync(file, `#!/bin/bash\n${content}\n`)
      chmodSync(file, 0o755)
    }

    writeStub('gcloud', 'touch "$4"')
    writeStub('gpg', 'printf "SELECT 1;\\n" | gzip -c')
    writeStub(
      'psql',
      `echo "$1" >> "${psqlLogPath}"\nif [[ "$*" == *"pg_tables"* ]]; then echo "User"; else echo "1"; fi`
    )
    return binDir
  }

  it('does not overwrite caller DIRECT_URL from .env and never logs DB password in restore-db.sh', () => {
    const dir = makeTempDir()
    const psqlLogPath = path.join(dir, 'psql-urls.log')
    const binDir = createStubBin(dir, psqlLogPath)

    writeFileSync(
      path.join(dir, '.env'),
      [
        'DIRECT_URL="postgresql://postgres:SUPER_SECRET_PROD_PW@db.prod.supabase.co:5432/postgres"',
        'DATABASE_URL="postgresql://postgres:SUPER_SECRET_PROD_PW@pooler.prod.supabase.com:6543/postgres"',
        'BACKUP_ENCRYPTION_KEY="test-gpg-key"',
      ].join('\n')
    )

    const output = execFileSync('bash', [RESTORE_SCRIPT], {
      cwd: dir,
      env: {
        NODE_ENV: 'test',
        PATH: `${binDir}:/usr/bin:/bin`,
        SKIP_SECRET_LOAD: 'true',
        DIRECT_URL: 'postgresql://postgres:LOCAL_SECRET_PW@localhost:5433/restore_test',
        BACKUP_PATH: 'gs://test-bucket/hourly/backup-2026-11-28.sql.gz.gpg',
        BACKUP_ENCRYPTION_KEY: 'test-gpg-key',
      },
      encoding: 'utf8',
    })

    const psqlUrls = readFileSync(psqlLogPath, 'utf8').trim().split('\n')
    expect(psqlUrls.every((url) => url.includes('localhost:5433/restore_test'))).toBe(true)
    expect(psqlUrls.some((url) => url.includes('prod.supabase'))).toBe(false)

    // Must log only host/db, never credentials
    expect(output).toContain('Database host: localhost:5433/restore_test')
    expect(output).not.toContain('LOCAL_SECRET_PW')
    expect(output).not.toContain('SUPER_SECRET_PROD_PW')
  })

  it('refuses remote DB URL when SKIP_SECRET_LOAD=true in restore-db.sh', () => {
    const dir = makeTempDir()
    const psqlLogPath = path.join(dir, 'psql-urls.log')
    const binDir = createStubBin(dir, psqlLogPath)

    expect(() =>
      execFileSync('bash', [RESTORE_SCRIPT], {
        cwd: dir,
        env: {
          NODE_ENV: 'test',
          PATH: `${binDir}:/usr/bin:/bin`,
          SKIP_SECRET_LOAD: 'true',
          DIRECT_URL: 'postgresql://postgres:SECRET@db.prod.supabase.co:5432/postgres',
          BACKUP_PATH: 'gs://test-bucket/hourly/backup-2026-11-28.sql.gz.gpg',
          BACKUP_ENCRYPTION_KEY: 'test-gpg-key',
        },
        encoding: 'utf8',
        stdio: 'pipe',
      })
    ).toThrow(/requires a localhost database URL/)
  })

  it('never logs the database password in wipe-db.sh', () => {
    const dir = makeTempDir()
    const psqlLogPath = path.join(dir, 'psql-urls.log')
    const binDir = createStubBin(dir, psqlLogPath)

    const output = execFileSync('bash', [WIPE_SCRIPT], {
      cwd: dir,
      env: {
        NODE_ENV: 'test',
        PATH: `${binDir}:/usr/bin:/bin`,
        DIRECT_URL:
          'postgresql://postgres:SUPER_SECRET_WIPE_PW@db.staging.supabase.co:5432/postgres',
        FORCE: 'true',
      },
      encoding: 'utf8',
    })

    expect(output).toContain('Database host: db.staging.supabase.co:5432/postgres')
    expect(output).not.toContain('SUPER_SECRET_WIPE_PW')
  })
})
