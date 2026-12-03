import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { SYNC_RECEIPT_SCHEMA_STATEMENTS, SCHEMA_STATEMENTS } from '../src/lib/setup-schema';

const squash = (value: string) => value.replace(/\s+/g, ' ').trim();

describe('migration 026 (sync receipts)', () => {
  it('deploy-init.js and drizzle/026_sync_receipts.sql carry every statement', () => {
    const deployInit = squash(fs.readFileSync(path.join(__dirname, '../scripts/deploy-init.js'), 'utf8'));
    const sqlFile = squash(fs.readFileSync(path.join(__dirname, '../drizzle/026_sync_receipts.sql'), 'utf8'));
    for (const statement of SYNC_RECEIPT_SCHEMA_STATEMENTS) {
      expect(deployInit).toContain(squash(statement));
      expect(sqlFile).toContain(squash(statement));
      expect(statement).toMatch(/^(CREATE TABLE IF NOT EXISTS|CREATE INDEX IF NOT EXISTS)/);
      expect(statement).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE|RENAME)\b/);
    }
    expect(deployInit).toContain("'026_sync_receipts'");
  });

  it('is applied after sessions exist', () => {
    const sessions = SCHEMA_STATEMENTS.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS sessions'));
    const receipts = SCHEMA_STATEMENTS.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS sync_receipts'));
    expect(receipts).toBeGreaterThan(sessions);
  });
});
