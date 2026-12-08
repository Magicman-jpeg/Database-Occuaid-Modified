<?php
// Vercel entry point (vercel-php runtime). The database comes from the DB_*
// environment variables (MySQL). With DB_HOST unset every call answers 503
// database_not_configured; there is no local fallback storage on Vercel.
header('Cache-Control: no-store');

// Rewrites send /api/* here; recover the original path if REQUEST_URI was replaced.
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if (strpos($uriPath, '/api/index.php') === 0 && isset($_GET['route'])) {
    $_SERVER['REQUEST_URI'] = '/api/' . ltrim((string)$_GET['route'], '/');
    unset($_GET['route']);
}

require __DIR__ . '/../php/index.php';
