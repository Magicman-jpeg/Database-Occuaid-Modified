<?php
// Occuaid REST API (PHP 8.4, PDO, MySQL primary). Routed from php/router.php
// locally and api/index.php on Vercel. Every endpoint except /api/health and
// /api/auth/login calls require_role() before doing anything else.
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/validation.php';
require_once __DIR__ . '/allocation.php';
require_once __DIR__ . '/rooms.php';
require_once __DIR__ . '/patients.php';

function route_id(array $m, int $i = 1): int
{
    $id = v_positive_int($m[$i] ?? null);
    if (!$id) throw new HttpError(400, 'Invalid id.');
    return $id;
}

/** [method, path regex, public?, handler(PDO, array $m, array $body): array|[status, data]] */
function api_routes(): array
{
    $any = ALL_ROLES;
    $clinical = [ROLE_ADMITTING, ROLE_NURSE];
    return [
        ['GET', '#^/api/health$#', true, function (PDO $db) {
            q($db, 'SELECT 1')->fetch();
            return ['ok' => true];
        }],
        ['POST', '#^/api/auth/login$#', true, fn(PDO $db, $m, $body) => auth_login($db, $body)],
        ['POST', '#^/api/auth/logout$#', false, function (PDO $db) use ($any) {
            require_role($db, $any);
            return auth_logout($db);
        }],
        ['GET', '#^/api/auth/me$#', false, function (PDO $db) use ($any) {
            return ['user' => auth_public_user(require_role($db, $any))];
        }],

        ['GET', '#^/api/summary$#', false, function (PDO $db) use ($any) {
            require_role($db, $any);
            return rooms_summary($db);
        }],
        ['GET', '#^/api/room-types$#', false, function (PDO $db) use ($any) {
            require_role($db, $any);
            return room_types_list($db);
        }],
        ['GET', '#^/api/rooms$#', false, function (PDO $db) use ($any) {
            $user = require_role($db, $any);
            return rooms_list($db, $user['role'] === ROLE_NURSE, $_GET);
        }],
        ['GET', '#^/api/rooms/eligible$#', false, function (PDO $db) {
            require_role($db, [ROLE_NURSE]);
            return rooms_eligible($db, $_GET);
        }],
        ['GET', '#^/api/rooms/([^/]+)/beds$#', false, function (PDO $db, $m) use ($any) {
            $user = require_role($db, $any);
            $rooms = rooms_load($db, $user['role'] === ROLE_NURSE, route_id($m));
            if (!$rooms) throw new HttpError(404, 'Room not found.');
            $room = rooms_strip($rooms[0]);
            return ['room' => $room, 'beds' => $room['beds']];
        }],
        ['POST', '#^/api/rooms$#', false, function (PDO $db, $m, $body) {
            require_role($db, [ROLE_ADMIN]);
            return [201, rooms_create($db, $body)];
        }],
        ['PATCH', '#^/api/rooms/([^/]+)/amenities$#', false, function (PDO $db, $m, $body) {
            require_role($db, [ROLE_ADMIN]);
            return rooms_set_amenities($db, route_id($m), $body);
        }],
        ['PATCH', '#^/api/rooms/([^/]+)/status$#', false, function (PDO $db, $m, $body) {
            require_role($db, [ROLE_ADMIN]);
            return rooms_set_status($db, route_id($m), $body);
        }],
        ['DELETE', '#^/api/rooms/([^/]+)$#', false, function (PDO $db, $m) {
            require_role($db, [ROLE_ADMIN]);
            return rooms_remove($db, route_id($m));
        }],

        ['GET', '#^/api/patients$#', false, function (PDO $db) use ($clinical) {
            require_role($db, $clinical);
            return patients_list($db, $_GET);
        }],
        ['POST', '#^/api/patients$#', false, function (PDO $db, $m, $body) {
            $user = require_role($db, [ROLE_ADMITTING]);
            return [201, patients_register($db, $user, $body)];
        }],
        ['GET', '#^/api/admissions$#', false, function (PDO $db) use ($clinical) {
            require_role($db, $clinical);
            return admissions_list($db, $_GET);
        }],
        ['GET', '#^/api/admissions/([^/]+)/placements$#', false, function (PDO $db, $m) use ($clinical) {
            require_role($db, $clinical);
            return admission_placements($db, route_id($m));
        }],
        ['POST', '#^/api/admissions/([^/]+)/assign$#', false, function (PDO $db, $m, $body) {
            $user = require_role($db, [ROLE_NURSE]);
            return admissions_assign($db, $user, route_id($m), $body);
        }],
        ['POST', '#^/api/admissions/([^/]+)/move$#', false, function (PDO $db, $m, $body) {
            $user = require_role($db, [ROLE_NURSE]);
            return admissions_move($db, $user, route_id($m), $body);
        }],
        ['POST', '#^/api/admissions/([^/]+)/discharge$#', false, function (PDO $db, $m) {
            require_role($db, [ROLE_NURSE]);
            return admissions_discharge($db, route_id($m));
        }],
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

    foreach (api_routes() as [$verb, $pattern, $public, $handler]) {
        if ($verb !== $method || !preg_match($pattern, $path, $m)) continue;
        $GLOBALS['occuaid_authz_done'] = false;
        $result = $handler($db, $m, $body);
        if (!$public && !$GLOBALS['occuaid_authz_done']) {
            throw new HttpError(500, 'Endpoint did not check the caller role.');
        }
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
    send_json(array_merge(['error' => $e->getMessage()], $e->payload), $e->status);
} catch (Throwable $e) {
    error_log((string)$e);
    send_json(['error' => 'Server error.'], 500);
}
