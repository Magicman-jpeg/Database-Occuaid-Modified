<?php
// Test setup: boots a throwaway SQLite database (schema and seed) and adds an
// inactive account. Usage: OCCUAID_DB=/path/x.db php tests/prepare-db.php
require __DIR__ . '/../php/db.php';
$db = occuaid_db();
q($db, 'INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    ['inactive', 'inactive@occuaid.local', password_hash('Inactive2025!', PASSWORD_DEFAULT), 'Inactive User', 'supervisor_nurse', occuaid_now()]);
