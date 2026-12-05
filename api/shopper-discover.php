<?php
declare(strict_types=1);
// Compatibility bridge for clients still using the former PHP discovery host.
header('Cache-Control: no-store');
header('Access-Control-Allow-Origin: *');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('Content-Type: application/json; charset=utf-8');
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'GET required']);
    exit;
}
$lat = filter_var($_GET['lat'] ?? null, FILTER_VALIDATE_FLOAT);
$lon = filter_var($_GET['lon'] ?? null, FILTER_VALIDATE_FLOAT);
if ($lat === false || $lon === false || $lat < -35 || $lat > -22 || $lon < 16 || $lon > 34) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Choose a South African location.']);
    exit;
}
$query = ['lat' => $lat, 'lon' => $lon];
foreach (['category', 'radius', 'q', 'scope', 'cursor', 'limit'] as $key) {
    if (isset($_GET[$key]) && is_string($_GET[$key])) {
        $query[$key] = $_GET[$key];
    }
}
$directory = 'https://us-central1-business-lift-3c19c.cloudfunctions.net/teyzaPlaces/directory-search';
header('Location: ' . $directory . '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986), true, 307);
