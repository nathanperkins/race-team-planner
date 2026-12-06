import { describe, expect, it } from 'vitest'
import { parseLocalTestDatabaseUrl } from './harness'

describe('parseLocalTestDatabaseUrl', () => {
  it('accepts localhost, 127.0.0.1, and ::1 PostgreSQL URLs', () => {
    expect(
      parseLocalTestDatabaseUrl('postgresql://postgres:password@localhost:5433/test_db').hostname
    ).toBe('localhost')
    expect(
      parseLocalTestDatabaseUrl('postgres://postgres:password@127.0.0.1:5433/test_db').hostname
    ).toBe('127.0.0.1')
    expect(
      parseLocalTestDatabaseUrl('postgresql://postgres:password@[::1]:5433/test_db').hostname
    ).toBe('[::1]')
  })

  it('rejects missing, invalid, non-postgres, or remote host URLs', () => {
    expect(() => parseLocalTestDatabaseUrl(undefined)).toThrow('DATABASE_URL_TEST is not set')
    expect(() => parseLocalTestDatabaseUrl('not-a-url')).toThrow('not a valid URL')
    expect(() => parseLocalTestDatabaseUrl('mysql://root:pass@localhost:3306/db')).toThrow(
      'postgres/postgresql protocol'
    )
    expect(() =>
      parseLocalTestDatabaseUrl('postgresql://postgres:secret@db.example.supabase.co:5432/postgres')
    ).toThrow('Refusing to run migration upgrade harness against non-local host')
  })
})
