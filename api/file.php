<?php
// Conteúdo dos anexos, à parte da sincronização das tarefas.
// GET  ?id=…                                devolve o ficheiro
// POST ?id=…&name=…&type=…&size=…&t=…&off=… recebe uma parte do ficheiro (corpo do pedido) a partir de "off".
//      Resposta: { have: bytes já recebidos } ou { done: true }. Se "off" não for o esperado, "have" diz onde continuar.
declare(strict_types=1);
require __DIR__ . '/lib.php';
require __DIR__ . '/store.php';

$me = require_user();
if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'gtd') fail('Pedido inválido');
$id = $_GET['id'] ?? '';
if (!is_string($id) || $id === '' || strlen($id) > 200) fail('Pedido inválido');
$file = account_file($me['name']);
$dir = files_dir($me['name']);

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
  $item = read_json($file, ['items' => []])['items']["files/$id"] ?? null;
  $bytes = $item && empty($item['d']) ? file_bytes($dir, $id) : null;
  if ($bytes === null) fail('Anexo não encontrado.', 404);
  header('Content-Type: application/octet-stream');
  header('Content-Disposition: attachment');
  header('X-Content-Type-Options: nosniff');
  header('Cache-Control: no-store');
  header('Content-Length: ' . strlen($bytes));
  echo $bytes;
  exit;
}

require_post();
$size = (int) ($_GET['size'] ?? -1);
$off = (int) ($_GET['off'] ?? 0);
if ($size < 0 || $off < 0) fail('Pedido inválido');
if ($size > MAX_FILE) fail('O anexo é demasiado grande (máx. 25 MB).', 413);
$str = fn(string $k, int $max) => mb_substr(is_string($_GET[$k] ?? null) ? $_GET[$k] : '', 0, $max);
$name = $str('name', 300);
$type = $str('type', 200);
$chunk = (string) file_get_contents('php://input');

json_out(with_lock('u-' . $me['name'], function () use ($file, $dir, $id, $name, $type, $size, $off, $chunk) {
  $now = now_ms();
  $t = min($now, max(0, (int) ($_GET['t'] ?? 0)));
  $db = read_json($file, ['rev' => 0, 'items' => []]);
  $cur = $db['items']["files/$id"] ?? null;
  if ($cur && !empty($cur['d']) && $cur['t'] > $t) return ['done' => true]; // entretanto apagado noutro dispositivo

  if (!is_dir($dir)) mkdir($dir, 0700);
  $part = file_base($dir, $id) . '.tmp-part';
  $have = is_file($part) ? (int) filesize($part) : 0;
  if ($have > $size) { unlink($part); $have = 0; }
  if ($off !== $have) return ['have' => $have];
  if ($have + strlen($chunk) > $size) fail('Pedido inválido');
  if ($chunk === '' && $have < $size) fail('Parte vazia');
  if (file_put_contents($part, $chunk, FILE_APPEND) !== strlen($chunk)) { @unlink($part); fail('Erro ao gravar o anexo', 500); }
  $have += strlen($chunk);
  if ($have < $size) return ['have' => $have];

  chmod($part, 0600);
  rename($part, file_base($dir, $id) . '.bin');
  @unlink(file_base($dir, $id) . '.json');
  $db['items']["files/$id"] = ['rev' => ++$db['rev'], 't' => $t, 'f' => true, 'v' => ['id' => $id, 'name' => $name, 'type' => $type, 'size' => $size]];
  write_json($file, $db);
  return ['done' => true];
}));
