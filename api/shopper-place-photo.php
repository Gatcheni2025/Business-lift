<?php
declare(strict_types=1);
header('Cache-Control: no-store');
header('Access-Control-Allow-Origin: *');
header('Content-Type: application/json; charset=utf-8');
http_response_code(410);
echo json_encode(['ok' => false, 'error' => 'Public directory photos are unavailable.']);
