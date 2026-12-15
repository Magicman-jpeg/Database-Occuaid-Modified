<?php
// Occuaid REST API (PHP 8.4, PDO, MySQL primary). Routed from php/router.php
// locally and deploy/vercel-php/index.php (not deployed). The dispatcher calls require_role() with the route's
// roles before any handler except /api/health and /api/auth/login.
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/validation.php';
require_once __DIR__ . '/allocation.php';
require_once __DIR__ . '/rooms.php';
require_once __DIR__ . '/patients.php';
require_once __DIR__ . '/staff.php';
require_once __DIR__ . '/demo.php';

function route_id(array $m, int $i = 1): int
{
    $id = v_positive_int($m[$i] ?? null);
    if (!$id) throw new HttpError(400, 'Invalid id.');
    return $id;
}

/**
 * [method, path regex, allowed roles or null for a public route, handler(PDO, array $m, array $body, ?array $user)].
 * The dispatcher checks the roles before the handler runs, so a handler cannot write for an unauthorised caller.
 */
function api_routes(): array
{
    $any = ALL_ROLES;
    $clinical = [ROLE_ADMITTING, ROLE_NURSE];
    $nurse = [ROLE_NURSE];
    $admin = [ROLE_ADMIN];
    return [
        ['GET', '#^/api/health$#', null, function (PDO $db) {
            q($db, 'SELECT 1')->fetch();
            return ['ok' => true];
        }],
        ['POST', '#^/api/auth/login$#', null, fn(PDO $db, $m, $body) => auth_login($db, $body)],
        ['POST', '#^/api/register$#', null, fn(PDO $db, $m, $body) => [201, staff_register($db, $body)]],
        ['POST', '#^/api/auth/badge$#', null, fn(PDO $db, $m, $body) => staff_badge_lookup($db, $body)],
        ['GET', '#^/api/auth/lockout$#', null, fn(PDO $db) => auth_lockout_status($db, $_GET)],
        ['POST', '#^/api/auth/logout$#', $any, fn(PDO $db, $m, $body, $user) => auth_logout($db, $user)],
        ['GET', '#^/api/auth/me$#', $any, fn(PDO $db, $m, $body, $user) => ['user' => auth_public_user($user)]],

        ['GET', '#^/api/summary$#', $any, fn(PDO $db) => rooms_summary($db)],
        ['GET', '#^/api/room-types$#', $any, fn(PDO $db) => room_types_list($db)],
        ['GET', '#^/api/rooms$#', $any, fn(PDO $db, $m, $body, $user) => rooms_list($db, $user['role'] === ROLE_NURSE, $_GET)],
        ['GET', '#^/api/rooms/eligible$#', $nurse, fn(PDO $db) => rooms_eligible($db, $_GET)],
        ['GET', '#^/api/rooms/([^/]+)/beds$#', $any, function (PDO $db, $m, $body, $user) {
            $rooms = rooms_load($db, $user['role'] === ROLE_NURSE, route_id($m));
            if (!$rooms) throw new HttpError(404, 'Room not found.');
            $room = rooms_strip($rooms[0]);
            return ['room' => $room, 'beds' => $room['beds']];
        }],
        ['POST', '#^/api/rooms$#', $admin, fn(PDO $db, $m, $body, $user) => [201, rooms_create($db, $user, $body)]],
        ['PATCH', '#^/api/rooms/([^/]+)$#', $admin, fn(PDO $db, $m, $body, $user) => rooms_rename($db, $user, route_id($m), $body)],
        ['PATCH', '#^/api/rooms/([^/]+)/amenities$#', $admin, fn(PDO $db, $m, $body, $user) => rooms_set_amenities($db, $user, route_id($m), $body)],
        ['PATCH', '#^/api/rooms/([^/]+)/status$#', $admin, fn(PDO $db, $m, $body, $user) => rooms_set_status($db, $user, route_id($m), $body)],
        ['DELETE', '#^/api/rooms/([^/]+)$#', $admin, fn(PDO $db, $m, $body, $user) => rooms_remove($db, $user, route_id($m))],

        // Audit log: read-only, visible to every signed-in role (all three), so the website can show who did what.
        // /api/admin/audit-log is the older administrator-only route and stays as it was.
        ['GET', '#^/api/audit-log$#', $any, fn(PDO $db) => audit_log_list($db, $_GET)],
        ['GET', '#^/api/admin/audit-log$#', $admin, fn(PDO $db) => audit_log_list($db, $_GET)],
        ['GET', '#^/api/admin/staff$#', $admin, fn(PDO $db) => staff_list($db, $_GET)],
        ['POST', '#^/api/admin/staff/([^/]+)/approve$#', $admin, fn(PDO $db, $m, $body, $user) => staff_approve($db, $user, route_id($m))],
        ['POST', '#^/api/admin/staff/([^/]+)/reject$#', $admin, fn(PDO $db, $m, $body, $user) => staff_reject($db, $user, route_id($m))],
        ['POST', '#^/api/admin/reset-demo$#', $admin, fn(PDO $db, $m, $body, $user) => demo_reset($db, $user)],
        ['POST', '#^/api/demo/load-sample$#', $any, fn(PDO $db, $m, $body, $user) => demo_load_sample($db, $user)],

        ['GET', '#^/api/patients$#', $clinical, fn(PDO $db) => patients_list($db, $_GET)],
        ['POST', '#^/api/patients$#', [ROLE_ADMITTING], fn(PDO $db, $m, $body, $user) => [201, patients_register($db, $user, $body)]],
        ['GET', '#^/api/patients/([^/]+)/history$#', $clinical, fn(PDO $db, $m) => patient_history($db, route_id($m))],
        ['GET', '#^/api/admissions$#', $clinical, fn(PDO $db) => admissions_list($db, $_GET)],
        ['GET', '#^/api/admissions/([^/]+)/placements$#', $clinical, fn(PDO $db, $m) => admission_placements($db, route_id($m))],
        ['POST', '#^/api/admissions/([^/]+)/assign$#', $nurse, fn(PDO $db, $m, $body, $user) => admissions_assign($db, $user, route_id($m), $body)],
        ['POST', '#^/api/admissions/([^/]+)/move$#', $nurse, fn(PDO $db, $m, $body, $user) => admissions_move($db, $user, route_id($m), $body)],
        ['POST', '#^/api/admissions/([^/]+)/discharge$#', $nurse, fn(PDO $db, $m, $body, $user) => admissions_discharge($db, $user, route_id($m))],
    ];
}

function handle(string $method, string $path): void
{
    $db = occuaid_db();
    $body = [];
    if (in_array($method, ['POST', 'PATCH', 'PUT', 'DELETE'], true)) {
        // CSRF defence: a custom header plus a JSON body cannot come from a plain cross-site form.
        if (request_header('X-Requested-With') !== 'occuaid') {
            throw new HttpError(403, 'Missing X-Requested-With header.');
        }
        if ($method !== 'DELETE') {
            if (stripos(request_header('Content-Type'), 'application/json') !== 0) {
                throw new HttpError(415, 'Send a JSON body with Content-Type: application/json.');
            }
            $raw = (string)file_get_contents('php://input');
            if (trim($raw) !== '') {
                $decoded = json_decode($raw, true);
                if (!is_array($decoded)) throw new HttpError(400, 'Request body must be a JSON object.');
                $body = $decoded;
            }
        }
    }

    foreach (api_routes() as [$verb, $pattern, $roles, $handler]) {
        if ($verb !== $method || !preg_match($pattern, $path, $m)) continue;
        $user = $roles === null ? null : require_role($db, $roles);
        $result = $handler($db, $m, $body, $user);
        if (is_array($result) && count($result) === 2 && isset($result[0]) && is_int($result[0])) {
            send_json($result[1], $result[0]);
        } else {
            send_json($result);
        }
        return;
    }
    throw new HttpError(404, 'Not found.');
}

try {
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    handle($_SERVER['REQUEST_METHOD'] ?? 'GET', rtrim($path, '/') ?: '/');
} catch (DatabaseNotConfigured $e) {
    send_json(['error' => 'database_not_configured'], 503);
} catch (HttpError $e) {
    foreach ($e->headers as $name => $value) header($name . ': ' . $value);
    send_json(array_merge(['error' => $e->getMessage()], $e->payload), $e->status);
} catch (Throwable $e) {
    error_log((string)$e);
    send_json(['error' => 'Server error.'], 500);
}
