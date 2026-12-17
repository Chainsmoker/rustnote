use rusqlite::Connection;

use crate::error::StorageError;

struct Migration {
    version: i32,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[Migration {
    version: 1,
    sql: include_str!("../../../migrations/sqlite/0001_init.sql"),
}];

/// Highest schema version understood by this build.
pub const CURRENT_SCHEMA_VERSION: i32 = 1;

pub(crate) fn schema_version(conn: &Connection) -> Result<i32, StorageError> {
    let version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    Ok(version)
}

/// Applies every pending SQL migration, one transaction per migration.
///
/// Rejects databases created by a newer application version instead of silently
/// reading an unknown schema.
pub(crate) fn apply_migrations(conn: &mut Connection) -> Result<(), StorageError> {
    let current = schema_version(conn)?;
    if current > CURRENT_SCHEMA_VERSION {
        return Err(StorageError::UnsupportedSchemaVersion {
            found: current,
            supported: CURRENT_SCHEMA_VERSION,
        });
    }

    for migration in MIGRATIONS {
        if migration.version <= current {
            continue;
        }
        apply_single_migration(conn, migration.version, migration.sql)?;
    }
    Ok(())
}

pub(crate) fn apply_single_migration(
    conn: &mut Connection,
    version: i32,
    sql: &str,
) -> Result<(), StorageError> {
    let tx = conn.transaction()?;
    tx.execute_batch(sql)?;
    tx.pragma_update(None, "user_version", version)?;
    tx.commit()?;
    Ok(())
}
