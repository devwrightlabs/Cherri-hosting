# Postgres backups

Cherri's application database is the Postgres pointed at by `DATABASE_URL`.
These scripts dump and restore that database. They are separate from the
per-app snapshot lane (which is for customer backends and stays inert until
its own keys are set).

Scripts:

- `server/scripts/backup-db.sh`
- `server/scripts/restore-db.sh`

Both refuse to print the connection URL. Run them from a shell that already
has `DATABASE_URL` in the environment. `pg_dump` and `psql` must be installed
for a real dump or a drill that loads data; integrity checks need only
`gzip` and `sha256sum`.

## Backup

```bash
export DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/cherri"
export BACKUP_DIR="/var/backups/cherri"
export BACKUP_RETENTION_COUNT=14          # newest dumps to keep (default 14)
export BACKUP_RETENTION_DAYS=30           # optional extra age limit
./server/scripts/backup-db.sh
```

Each run writes:

- `cherri-<UTC timestamp>.sql.gz` — `pg_dump --format=plain`, gzipped
- `cherri-<UTC timestamp>.sql.gz.sha256` — `sha256sum` sidecar

The script recomputes the checksum before it exits and deletes the dump if
the checksum does not match. Dumps are created with `umask 077`.

Retention deletes only files named `cherri-*.sql.gz` (and their sidecars) in
`BACKUP_DIR`. A dump is removed when it is outside the newest
`BACKUP_RETENTION_COUNT` files, or older than `BACKUP_RETENTION_DAYS` when
that variable is set. Other files in the directory are left alone.

## Check and drill

`--check` and `--drill` do not write to `DATABASE_URL`.

```bash
# Checksum + gzip integrity. No database connection.
./server/scripts/restore-db.sh --check /var/backups/cherri/cherri-20261218T120000123456789.sql.gz

# Same checks. Does not call psql when DRILL_DATABASE_URL is unset.
./server/scripts/restore-db.sh --drill /var/backups/cherri/cherri-20261218T120000123456789.sql.gz

# Load the dump into a different database. Refused if the host, port, and
# database name match DATABASE_URL (password differences do not count).
export DRILL_DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/cherri_drill"
./server/scripts/restore-db.sh --drill /var/backups/cherri/cherri-20261218T120000123456789.sql.gz
```

Passing only the dump path is the same as `--drill`.

A drill that loads data replaces objects in the scratch database the same way
`psql` applies a plain SQL dump. Point it at an empty database you can throw
away. Create one with `createdb` (or your host's equivalent) before the drill.
Do not point `DRILL_DATABASE_URL` at production.

## Restore onto a chosen database

This path writes data. It is not the default.

```bash
./server/scripts/restore-db.sh \
  --restore /var/backups/cherri/cherri-20261218T120000123456789.sql.gz \
  --target-url "postgresql://USER:PASSWORD@HOST:5432/cherri_restore" \
  --confirm
```

If `--target-url` is the same host, port, and database as `DATABASE_URL`, the
script exits without running `psql` unless both of these are present:

- `RESTORE_OVERWRITE_SOURCE=yes`
- `--i-understand-this-overwrites-source`

Take a fresh backup before any overwrite. Stop the app so it is not writing
to the database you are replacing.

## What a failed check means

| Exit | Meaning |
| --- | --- |
| 0 | Check passed, or the dump/drill finished |
| 1 | Checksum mismatch, missing sidecar, or `pg_dump` / `gzip` failure |
| 2 | Missing arguments, missing `DATABASE_URL`, or missing client tool |
| 3 | Refused because the target is the source database |

A checksum mismatch means the file on disk is not the file that was dumped.
Do not restore it. Take a new backup from the live database.
