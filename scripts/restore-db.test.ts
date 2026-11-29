// @vitest-environment node
import { execFileSync } from 'child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'

const START_SCRIPT = path.resolve(process.cwd(), 'scripts/start.sh')
const BACKUP_SCRIPT = path.resolve(process.cwd(), 'scripts/backup-db.sh')
const RESTORE_SCRIPT = path.resolve(process.cwd(), 'scripts/restore-db.sh')
const WIPE_SCRIPT = path.resolve(process.cwd(), 'scripts/wipe-db.sh')

describe('shell script security guards', () => {
  const tempDirs: string[] = []

  const makeTempDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rtp-script-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function createStubBin(
    dir: string,
    logs: {
      psqlArgs: string
      psqlEnv: string
      pgDumpArgs: string
      pgDumpEnv: string
      gpgArgs: string
      gpgFd3: string
      gcloudArgs: string
    }
  ) {
    const binDir = path.join(dir, 'bin')
    execFileSync('mkdir', ['-p', binDir])

    const writeStub = (name: string, content: string) => {
      const file = path.join(binDir, name)
      writeFileSync(file, `#!/bin/bash\n${content}\n`)
      chmodSync(file, 0o755)
    }

    writeStub(
      'gcloud',
      [
        `printf '%s\\n' "$*" >> "${logs.gcloudArgs}"`,
        `if [[ "$1" == "storage" && "$2" == "cp" ]]; then`,
        `  if [[ "$4" != gs://* ]]; then touch "$4"; fi`,
        `fi`,
      ].join('\n')
    )

    writeStub(
      'pg_dump',
      [
        `printf '%s\\n' "$*" >> "${logs.pgDumpArgs}"`,
        `printf '%s\\n' "\${PGPASSWORD:-}" >> "${logs.pgDumpEnv}"`,
        `printf 'SELECT 1;\\n'`,
      ].join('\n')
    )

    writeStub(
      'gpg',
      [
        `printf '%s\\n' "$*" >> "${logs.gpgArgs}"`,
        `if [ -e /dev/fd/3 ]; then cat <&3 >> "${logs.gpgFd3}"; fi`,
        `if [[ "$*" == *"--symmetric"* ]]; then`,
        `  out=""`,
        `  while [[ $# -gt 0 ]]; do`,
        `    if [[ "$1" == "--output" ]]; then out="$2"; shift 2; else shift; fi`,
        `  done`,
        `  cat > "$out"`,
        `else`,
        `  printf "SELECT 1;\\n" | gzip -c`,
        `fi`,
      ].join('\n')
    )

    writeStub(
      'psql',
      [
        `printf '%s\\n' "$*" >> "${logs.psqlArgs}"`,
        `printf '%s\\n' "\${PGPASSWORD:-}" >> "${logs.psqlEnv}"`,
        `if [[ "$*" == *"pg_tables"* ]]; then echo "User"; else echo "1"; fi`,
      ].join('\n')
    )

    return binDir
  }

  function makeLogs(dir: string) {
    return {
      psqlArgs: path.join(dir, 'psql-args.log'),
      psqlEnv: path.join(dir, 'psql-env.log'),
      pgDumpArgs: path.join(dir, 'pgdump-args.log'),
      pgDumpEnv: path.join(dir, 'pgdump-env.log'),
      gpgArgs: path.join(dir, 'gpg-args.log'),
      gpgFd3: path.join(dir, 'gpg-fd3.log'),
      gcloudArgs: path.join(dir, 'gcloud-args.log'),
    }
  }

  describe('start.sh', () => {
    it('parses KEY=VALUE lines literally without executing command substitutions or expanding variables', () => {
      const dir = makeTempDir()
      const marker = path.join(dir, 'pwned')
      const secretsFile = path.join(dir, 'secrets.env')

      writeFileSync(
        secretsFile,
        [
          '# Comment line',
          '',
          `CMD_SUB="$(touch ${marker})"`,
          `BACKTICK="\`touch ${marker}\`"`,
          'VAR_EXP="$HOME/literal"',
          'EQUALS_VAL="a=b=c"',
          "SINGLE_QUOTED='hello world'",
          'UNQUOTED=plain_value\r',
          '123INVALID=should_skip',
          'BAD;NAME=should_skip',
        ].join('\n')
      )

      const output = execFileSync(
        'sh',
        [
          START_SCRIPT,
          'node',
          '-e',
          'console.log(JSON.stringify({ CMD_SUB: process.env.CMD_SUB, BACKTICK: process.env.BACKTICK, VAR_EXP: process.env.VAR_EXP, EQUALS_VAL: process.env.EQUALS_VAL, SINGLE_QUOTED: process.env.SINGLE_QUOTED, UNQUOTED: process.env.UNQUOTED }))',
        ],
        {
          cwd: dir,
          env: {
            NODE_ENV: 'test',
            PATH: process.env.PATH,
            HOME: '/tmp/test-home',
            SECRETS_FILE: secretsFile,
          },
          encoding: 'utf8',
        }
      )

      expect(existsSync(marker)).toBe(false)

      const jsonLine = output.trim().split('\n').pop()!
      expect(JSON.parse(jsonLine)).toEqual({
        CMD_SUB: `$(touch ${marker})`,
        BACKTICK: `\`touch ${marker}\``,
        VAR_EXP: '$HOME/literal',
        EQUALS_VAL: 'a=b=c',
        SINGLE_QUOTED: 'hello world',
        UNQUOTED: 'plain_value',
      })
    })
  })

  describe('backup-db.sh', () => {
    it('passes DB password via PGPASSWORD and GPG passphrase via FD 3 with strong S2K', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

      const output = execFileSync('bash', [BACKUP_SCRIPT], {
        cwd: dir,
        env: {
          NODE_ENV: 'test',
          PATH: `${binDir}:/usr/bin:/bin`,
          DIRECT_URL:
            'postgresql://postgres:p%40ss%2Fword%251+plus@db.staging.supabase.co:5432/postgres?sslmode=require',
          BACKUP_BUCKET: 'test-backup-bucket',
          BACKUP_ENCRYPTION_KEY: 'super-secret-gpg-passphrase',
        },
        encoding: 'utf8',
      })

      expect(output).toContain('Encrypted backup completed successfully!')
      expect(output).not.toContain('super-secret-gpg-passphrase')
      expect(output).not.toContain('p@ss')

      const pgDumpArgs = readFileSync(logs.pgDumpArgs, 'utf8')
      expect(pgDumpArgs).toContain(
        'postgresql://postgres@db.staging.supabase.co:5432/postgres?sslmode=require'
      )
      expect(pgDumpArgs).not.toContain('p%40ss')
      expect(pgDumpArgs).not.toContain('p@ss')

      const pgDumpEnv = readFileSync(logs.pgDumpEnv, 'utf8').trim()
      expect(pgDumpEnv).toBe('p@ss/word%1+plus')

      const gpgArgs = readFileSync(logs.gpgArgs, 'utf8')
      expect(gpgArgs).toContain('--pinentry-mode loopback')
      expect(gpgArgs).toContain('--passphrase-fd 3')
      expect(gpgArgs).toContain('--s2k-mode 3')
      expect(gpgArgs).toContain('--s2k-digest-algo SHA512')
      expect(gpgArgs).toContain('--s2k-count 65011712')
      expect(gpgArgs).not.toContain('super-secret-gpg-passphrase')
      expect(gpgArgs).not.toContain('--passphrase ')

      const gpgFd3 = readFileSync(logs.gpgFd3, 'utf8').trim()
      expect(gpgFd3).toBe('super-secret-gpg-passphrase')
    })
  })

  describe('restore-db.sh', () => {
    it('does not overwrite caller DIRECT_URL, hides DB password and GPG passphrase from argv, and quotes tables via psql variables', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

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

      const psqlArgs = readFileSync(logs.psqlArgs, 'utf8').trim().split('\n')
      expect(psqlArgs.every((line) => line.includes('localhost:5433/restore_test'))).toBe(true)
      expect(psqlArgs.some((line) => line.includes('prod.supabase'))).toBe(false)
      expect(psqlArgs.some((line) => line.includes('LOCAL_SECRET_PW'))).toBe(false)
      expect(psqlArgs.some((line) => line.includes('-v tbl=User'))).toBe(true)

      const psqlEnv = readFileSync(logs.psqlEnv, 'utf8').trim().split('\n')
      expect(psqlEnv.every((pw) => pw === 'LOCAL_SECRET_PW')).toBe(true)

      const gpgArgs = readFileSync(logs.gpgArgs, 'utf8')
      expect(gpgArgs).toContain('--pinentry-mode loopback')
      expect(gpgArgs).toContain('--passphrase-fd 3')
      expect(gpgArgs).not.toContain('test-gpg-key')
      expect(readFileSync(logs.gpgFd3, 'utf8').trim()).toBe('test-gpg-key')

      // Must log only host/db, never credentials
      expect(output).toContain('Database host: localhost:5433/restore_test')
      expect(output).not.toContain('LOCAL_SECRET_PW')
      expect(output).not.toContain('SUPER_SECRET_PROD_PW')
      expect(output).not.toContain('test-gpg-key')
    })

    it('refuses remote DB URL and libpq host query overrides when SKIP_SECRET_LOAD=true', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

      for (const badUrl of [
        'postgresql://postgres:SECRET@db.prod.supabase.co:5432/postgres',
        'postgresql://postgres@localhost:5433/restore_test?host=db.prod.supabase.co',
      ]) {
        expect(() =>
          execFileSync('bash', [RESTORE_SCRIPT], {
            cwd: dir,
            env: {
              NODE_ENV: 'test',
              PATH: `${binDir}:/usr/bin:/bin`,
              SKIP_SECRET_LOAD: 'true',
              DIRECT_URL: badUrl,
              BACKUP_PATH: 'gs://test-bucket/hourly/backup-2026-11-28.sql.gz.gpg',
              BACKUP_ENCRYPTION_KEY: 'test-gpg-key',
            },
            encoding: 'utf8',
            stdio: 'pipe',
          })
        ).toThrow(/requires a localhost database URL/)
      }
    })

    it('rejects malformed or path-traversal BACKUP_PATH values', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

      for (const badPath of [
        'OVERRIDE_ME',
        'gs://test-bucket/../../etc/passwd.sql.gz.gpg',
        'https://evil.example.com/backup.sql.gz.gpg',
        'gs://test-bucket/hourly/backup;id.sql.gz.gpg',
      ]) {
        expect(() =>
          execFileSync('bash', [RESTORE_SCRIPT], {
            cwd: dir,
            env: {
              NODE_ENV: 'test',
              PATH: `${binDir}:/usr/bin:/bin`,
              SKIP_SECRET_LOAD: 'true',
              DIRECT_URL: 'postgresql://postgres@localhost:5433/restore_test',
              BACKUP_PATH: badPath,
              BACKUP_ENCRYPTION_KEY: 'test-gpg-key',
            },
            encoding: 'utf8',
            stdio: 'pipe',
          })
        ).toThrow(/Invalid BACKUP_PATH format/)
      }
    })
  })

  describe('wipe-db.sh', () => {
    it('refuses to run in production environments', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

      for (const envName of ['prod', 'production', 'PROD']) {
        expect(() =>
          execFileSync('bash', [WIPE_SCRIPT], {
            cwd: dir,
            env: {
              NODE_ENV: 'test',
              PATH: `${binDir}:/usr/bin:/bin`,
              ENVIRONMENT: envName,
              PROJECT_ID: 'my-prod-project',
              CONFIRM_WIPE_PROJECT: 'my-prod-project',
              DIRECT_URL: 'postgresql://postgres:SECRET@db.prod.supabase.co:5432/postgres',
            },
            encoding: 'utf8',
            stdio: 'pipe',
          })
        ).toThrow(/Refusing to run wipe-db\.sh in production/)
      }
    })

    it('refuses non-interactive wipe without matching CONFIRM_WIPE_PROJECT even if FORCE=true', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

      expect(() =>
        execFileSync('bash', [WIPE_SCRIPT], {
          cwd: dir,
          env: {
            NODE_ENV: 'test',
            PATH: `${binDir}:/usr/bin:/bin`,
            ENVIRONMENT: 'staging',
            PROJECT_ID: 'my-staging-project',
            FORCE: 'true',
            DIRECT_URL: 'postgresql://postgres:SECRET@db.staging.supabase.co:5432/postgres',
          },
          encoding: 'utf8',
          stdio: 'pipe',
        })
      ).toThrow(/Non-interactive wipe refused/)
    })

    it('succeeds in non-prod with matching CONFIRM_WIPE_PROJECT and never logs or passes DB password in argv', () => {
      const dir = makeTempDir()
      const logs = makeLogs(dir)
      const binDir = createStubBin(dir, logs)

      const output = execFileSync('bash', [WIPE_SCRIPT], {
        cwd: dir,
        env: {
          NODE_ENV: 'test',
          PATH: `${binDir}:/usr/bin:/bin`,
          ENVIRONMENT: 'staging',
          PROJECT_ID: 'my-staging-project',
          CONFIRM_WIPE_PROJECT: 'my-staging-project',
          DIRECT_URL:
            'postgresql://postgres:SUPER_SECRET_WIPE_PW@db.staging.supabase.co:5432/postgres',
        },
        encoding: 'utf8',
      })

      expect(output).toContain('Database host: db.staging.supabase.co:5432/postgres')
      expect(output).not.toContain('SUPER_SECRET_WIPE_PW')

      const psqlArgs = readFileSync(logs.psqlArgs, 'utf8')
      expect(psqlArgs).not.toContain('SUPER_SECRET_WIPE_PW')
      expect(readFileSync(logs.psqlEnv, 'utf8').trim()).toBe('SUPER_SECRET_WIPE_PW')
    })
  })
})
