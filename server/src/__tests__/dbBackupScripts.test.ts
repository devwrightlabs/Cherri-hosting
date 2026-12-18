/**
 * backup-db.sh / restore-db.sh safety checks.
 * pg_dump and psql are fakes. The scripts must not require a live database.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import zlib from 'node:zlib';

const ROOT = path.resolve(__dirname, '../..');
const BACKUP = path.join(ROOT, 'scripts/backup-db.sh');
const RESTORE = path.join(ROOT, 'scripts/restore-db.sh');
const PASSWORD = 'backup-secret-password';

function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function writeFake(dir: string, name: string, body: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, { mode: 0o755 });
  return file;
}

function fixtureDump(dir: string, name = 'cherri-fixture.sql.gz'): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, zlib.gzipSync('-- fixture\nSELECT 1;\n'));
  const hash = spawnSync('sha256sum', [file], { encoding: 'utf8' }).stdout.split(/\s+/)[0];
  fs.writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`);
  return file;
}

test('backup and restore scripts parse', () => {
  assert.equal(spawnSync('bash', ['-n', BACKUP]).status, 0);
  assert.equal(spawnSync('bash', ['-n', RESTORE]).status, 0);
});

test('backup refuses a missing DATABASE_URL', () => {
  const result = run(BACKUP, [], { DATABASE_URL: '' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /DATABASE_URL is required/);
});

test('backup writes a checksummed dump, prunes retention, and hides the password', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-backup-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-bin-'));
  const pgDump = writeFake(
    bin,
    'pg_dump',
    '#!/bin/bash\necho "-- cherri backup fixture"\necho "SELECT 1;"\n',
  );
  const env = {
    DATABASE_URL: `postgres://cherri:${PASSWORD}@127.0.0.1:5432/cherri`,
    BACKUP_DIR: dir,
    BACKUP_RETENTION_COUNT: '2',
    PG_DUMP_BIN: pgDump,
  };
  fs.writeFileSync(path.join(dir, 'keep-me.txt'), 'unrelated');
  fs.writeFileSync(path.join(dir, 'other.sql.gz'), 'not ours');

  const runs = [run(BACKUP, [], env), run(BACKUP, [], env), run(BACKUP, [], env)];
  for (const result of runs) {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(`${result.stdout}${result.stderr}`.includes(PASSWORD), false);
  }

  const dumps = fs.readdirSync(dir).filter((name) => name.startsWith('cherri-') && name.endsWith('.sql.gz'));
  assert.equal(dumps.length, 2);
  assert.equal(fs.existsSync(path.join(dir, 'keep-me.txt')), true);
  assert.equal(fs.existsSync(path.join(dir, 'other.sql.gz')), true);
  for (const name of dumps) {
    const file = path.join(dir, name);
    const sidecar = fs.readFileSync(`${file}.sha256`, 'utf8').trim().split(/\s+/)[0];
    const actual = spawnSync('sha256sum', [file], { encoding: 'utf8' }).stdout.split(/\s+/)[0];
    assert.equal(sidecar, actual);
    assert.equal(spawnSync('gzip', ['-t', file]).status, 0);
  }
});

test('restore --check and --drill do not touch the source database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-restore-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-psql-'));
  const marker = path.join(dir, 'psql-was-called');
  const psql = writeFake(
    bin,
    'psql',
    `#!/bin/bash\necho "$@" > ${JSON.stringify(path.join(dir, 'psql-args'))}\ncat > ${JSON.stringify(path.join(dir, 'psql-stdin'))}\ntouch ${JSON.stringify(marker)}\nexit 0\n`,
  );
  const dump = fixtureDump(dir);
  const source = `postgres://cherri:${PASSWORD}@127.0.0.1:5432/cherri`;

  const check = run(RESTORE, ['--check', dump], { DATABASE_URL: source, PSQL_BIN: psql });
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /integrity ok/);
  assert.equal(fs.existsSync(marker), false);

  const drill = run(RESTORE, ['--drill', dump], { DATABASE_URL: source, PSQL_BIN: psql });
  assert.equal(drill.status, 0, drill.stderr);
  assert.match(drill.stdout, /nothing was restored/);
  assert.equal(fs.existsSync(marker), false);
  assert.equal(`${drill.stdout}${drill.stderr}`.includes(PASSWORD), false);

  const sameDb = run(RESTORE, ['--drill', dump], {
    DATABASE_URL: source,
    DRILL_DATABASE_URL: `postgres://other:different-secret@127.0.0.1:5432/cherri`,
    PSQL_BIN: psql,
  });
  assert.equal(sameDb.status, 3);
  assert.match(sameDb.stderr, /refusing to drill/);
  assert.equal(fs.existsSync(marker), false);

  const scratch = run(RESTORE, [dump], {
    DATABASE_URL: source,
    DRILL_DATABASE_URL: 'postgres://cherri:drill-secret@127.0.0.1:5432/cherri_drill',
    PSQL_BIN: psql,
  });
  assert.equal(scratch.status, 0, scratch.stderr);
  assert.match(scratch.stdout, /drill database only/);
  assert.equal(fs.existsSync(marker), true);
  const stdin = fs.readFileSync(path.join(dir, 'psql-stdin'), 'utf8');
  assert.match(stdin, /SELECT 1/);
  const args = fs.readFileSync(path.join(dir, 'psql-args'), 'utf8');
  assert.match(args, /cherri_drill/);
  assert.doesNotMatch(args, /\/cherri["\s]/);
});

test('restore rejects a bad checksum and refuses to overwrite the source', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cherri-bad-'));
  const dump = fixtureDump(dir);
  const bytes = fs.readFileSync(dump);
  bytes[bytes.length - 1] ^= 0xff;
  fs.writeFileSync(dump, bytes);
  const bad = run(RESTORE, ['--check', dump], {});
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /checksum mismatch/);

  const fresh = fixtureDump(dir, 'cherri-fresh.sql.gz');
  const source = `postgres://cherri:${PASSWORD}@127.0.0.1:5432/cherri`;
  const overwrite = run(RESTORE, ['--restore', fresh, '--target-url', source, '--confirm'], {
    DATABASE_URL: `postgres://cherri:${PASSWORD}@127.0.0.1:5432/cherri`,
    PSQL_BIN: '/bin/false',
  });
  assert.equal(overwrite.status, 3);
  assert.match(overwrite.stderr, /refusing to overwrite/);
  assert.equal(`${overwrite.stdout}${overwrite.stderr}`.includes(PASSWORD), false);
});
