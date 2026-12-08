<?php
// Admin-only "Reset Demo Data". Allowed only when OCCUAID_ENV=demo, so a production
// database can never be wiped from the UI or the API. Clears patients, admissions and
// placements; keeps rooms, room types, capacities, amenities, maintenance flags, users,
// sessions and the audit log. The audit entry is written in the same transaction.

function demo_env_is_demo(): bool
{
    return strtolower(trim((string)occuaid_env('OCCUAID_ENV'))) === 'demo';
}

function demo_audit_table_exists(PDO $db, string $driver): bool
{
    $sql = $driver === 'mysql'
        ? 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?'
        : "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?";
    return (int)q($db, $sql, ['audit_log'])->fetchColumn() > 0;
}

function demo_reset(PDO $db, array $user): array
{
    if (!demo_env_is_demo()) {
        throw new HttpError(403, 'Reset is disabled: this server is not a demo environment (OCCUAID_ENV is not "demo").');
    }
    // Older databases may predate audit_log. DDL cannot be part of the transaction on MySQL.
    // Skipped when the table exists, so a restricted DB user without CREATE still works.
    $driver = occuaid_driver();
    if (!demo_audit_table_exists($db, $driver)) $db->exec($driver === 'mysql'
        ? 'CREATE TABLE IF NOT EXISTS audit_log (id INT UNSIGNED NOT NULL AUTO_INCREMENT, action VARCHAR(60) NOT NULL, user_id INT UNSIGNED NULL, username VARCHAR(60) NOT NULL, detail VARCHAR(255) NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), KEY ix_audit_log_created (created_at), CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci'
        : 'CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, user_id INTEGER NULL REFERENCES users (id) ON DELETE SET NULL, username TEXT NOT NULL, detail TEXT NULL, created_at TEXT NOT NULL)');

    return occuaid_tx($db, function () use ($db, $user) {
        $counts = [];
        foreach (['placements', 'admissions', 'patients'] as $table) {
            $counts[$table] = (int)q($db, "SELECT COUNT(*) FROM $table")->fetchColumn();
            q($db, "DELETE FROM $table");
        }
        $at = occuaid_now();
        q($db, 'INSERT INTO audit_log (action, user_id, username, detail, created_at) VALUES (?, ?, ?, ?, ?)',
            ['reset_demo_data', $user['id'], $user['username'],
                sprintf('Cleared %d patients, %d admissions, %d placements.', $counts['patients'], $counts['admissions'], $counts['placements']), $at]);
        return ['ok' => true, 'cleared' => $counts, 'reset_at' => $at, 'reset_by' => $user['username']];
    });
}
