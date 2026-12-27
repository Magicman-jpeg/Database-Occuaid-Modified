<?php
// Router for PHP's built-in server. Run from the project root:
//   php -S localhost:8000 php/router.php
// Sends /api/* to php/index.php and serves docs/ (the static app) for everything else.
// /config.js is answered here with api mode, so the same UI talks to this PHP backend.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';

if (strpos($path, '/api/') === 0) {
    require __DIR__ . '/index.php';
    return true;
}

if ($path === '/config.js') {
    header('Content-Type: application/javascript');
    header('Cache-Control: no-store');
    // env mirrors OCCUAID_ENV so the UI only offers Reset Demo Data on a demo server. The API enforces it either way.
    $env = strtolower(trim((string)(getenv('OCCUAID_ENV') ?: '')));
    echo "window.OCCUAID_CONFIG = " . json_encode(['mode' => 'api', 'env' => $env === 'demo' ? 'demo' : 'other']) . ";\n";
    return true;
}

$public = realpath(__DIR__ . '/../docs');
$file = realpath($public . $path);
if ($file !== false && is_file($file) && strpos($file, $public . DIRECTORY_SEPARATOR) === 0) {
    $types = ['css' => 'text/css', 'js' => 'application/javascript', 'html' => 'text/html', 'svg' => 'image/svg+xml', 'json' => 'application/json', 'mp3' => 'audio/mpeg'];
    $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    header('Content-Type: ' . ($types[$ext] ?? 'application/octet-stream'));
    readfile($file);
    return true;
}

header('Content-Type: text/html');
readfile($public . '/index.html');
return true;
