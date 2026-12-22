<?php
// Funções comuns da API do GTD: configuração, utilizadores, sessão e respostas JSON.
// Os dados ficam em ficheiros JSON numa pasta fora do site (por defeito /var/lib/gtd).
declare(strict_types=1);

const GTD_TOKEN_COOKIE = 'gtd_token';
const GTD_TOKEN_DAYS = 365;

function gtd_config(): array {
  static $cfg;
  if ($cfg === null) {
    $cfg = ['data_dir' => getenv('GTD_DATA_DIR') ?: '/var/lib/gtd'];
    // Configuração local opcional (não versionada): api/config.local.php devolve um array
    $local = __DIR__ . '/config.local.php';
    if (is_file($local)) $cfg = array_merge($cfg, (array) require $local);
  }
  return $cfg;
}

function json_out($data, int $code = 200): never {
  http_response_code($code);
  header('Content-Type: application/json; charset=utf-8');
  header('Cache-Control: no-store');
  echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
  exit;
}

function fail(string $msg, int $code = 400, array $extra = []): never {
  json_out(['error' => $msg] + $extra, $code);
}

function data_dir(): string {
  $d = rtrim(gtd_config()['data_dir'], '/');
  if (!is_dir($d) && !@mkdir($d, 0700, true)) fail("A pasta de dados $d não existe e não pode ser criada.", 500);
  if (!is_writable($d)) fail("A pasta de dados $d não tem permissão de escrita para o servidor web.", 500);
  return $d;
}

function read_body(): array {
  $raw = file_get_contents('php://input');
  $data = json_decode($raw ?: '{}', true);
  if (!is_array($data)) fail('Pedido inválido');
  return $data;
}

/** Lê um ficheiro JSON (ou devolve $default) */
function read_json(string $file, $default) {
  if (!is_file($file)) return $default;
  $v = json_decode((string) file_get_contents($file), true);
  return is_array($v) ? $v : $default;
}

/** Escreve um ficheiro JSON de forma atómica */
function write_json(string $file, $data): void {
  $tmp = $file . '.tmp' . bin2hex(random_bytes(4));
  if (file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) === false) fail('Erro ao gravar dados', 500);
  chmod($tmp, 0600);
  rename($tmp, $file);
}

/** Executa $fn com um bloqueio exclusivo (um por nome) */
function with_lock(string $name, callable $fn) {
  $h = fopen(data_dir() . "/$name.lock", 'c');
  flock($h, LOCK_EX);
  try { return $fn(); } finally { flock($h, LOCK_UN); fclose($h); }
}

/** Id do contexto @todos de uma conta; cria-o (com o mesmo id fixo da app) se ainda não existir */
function all_context_id(array &$db): string {
  if (isset($db['items']['contexts/todos']) && empty($db['items']['contexts/todos']['d'])) return 'todos';
  foreach ($db['items'] as $id => $it) {
    if (str_starts_with((string) $id, 'contexts/') && empty($it['d']) && strtolower($it['v']['name'] ?? '') === '@todos') return $it['v']['id'];
  }
  $db['rev']++;
  $db['items']['contexts/todos'] = ['rev' => $db['rev'], 't' => (int) round(microtime(true) * 1000), 'v' => ['id' => 'todos', 'name' => '@todos', 'location' => null]];
  return 'todos';
}

function valid_username(string $u): bool {
  return (bool) preg_match('/^[a-z0-9][a-z0-9._-]{1,31}$/', $u);
}

// ---------- Utilizadores ----------
function users_file(): string { return data_dir() . '/users.json'; }

/**
 * Utilizadores. Só numa instalação nova (sem dados de contas) cria o utilizador inicial
 * csmnunes / ola (troca obrigatória). Se o ficheiro faltar mas já houver dados, não recria
 * a conta com a password conhecida: é preciso repor o users.json (ex.: da cópia de segurança).
 */
function load_users(): array {
  $users = read_json(users_file(), null);
  if ($users === null) {
    if (is_file(users_file()) || is_dir(data_dir() . '/u')) fail('O ficheiro de utilizadores está em falta ou danificado. Repõe-no a partir da cópia de segurança.', 500);
    $users = ['csmnunes' => [
      'hash' => password_hash('ola', PASSWORD_DEFAULT), 'mustChange' => true, 'admin' => true,
      'createdAt' => time(), 'tokens' => [],
    ]];
    write_json(users_file(), $users);
  }
  return $users;
}
function save_users(array $users): void { write_json(users_file(), $users); }

function public_user(string $name, array $u): array {
  return ['name' => $name, 'mustChange' => !empty($u['mustChange']), 'admin' => !empty($u['admin'])];
}

function cookie_path(): string {
  return rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/api/x.php'), '/') . '/';
}
function set_token_cookie(string $value, int $expires): void {
  setcookie(GTD_TOKEN_COOKIE, $value, [
    'expires' => $expires, 'path' => cookie_path(), 'httponly' => true, 'samesite' => 'Strict',
    'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
  ]);
}

/** Cria uma sessão (token aleatório; só o hash fica guardado) */
function issue_token(array &$users, string $name): void {
  $token = bin2hex(random_bytes(32));
  $exp = time() + GTD_TOKEN_DAYS * 86400;
  $tokens = array_filter($users[$name]['tokens'] ?? [], fn($t) => ($t['exp'] ?? 0) > time());
  $tokens[hash('sha256', $token)] = ['exp' => $exp, 'ua' => substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 120), 'at' => time()];
  $users[$name]['tokens'] = $tokens;
  set_token_cookie($token, $exp);
}

/** Utilizador da sessão atual ou null */
function current_user(?array $users = null): ?array {
  $token = $_COOKIE[GTD_TOKEN_COOKIE] ?? '';
  if (!is_string($token) || !preg_match('/^[a-f0-9]{64}$/', $token)) return null;
  $h = hash('sha256', $token);
  $users ??= load_users();
  foreach ($users as $name => $u) {
    $t = $u['tokens'][$h] ?? null;
    if ($t && $t['exp'] > time()) return ['name' => (string) $name, 'tokenHash' => $h] + $u;
  }
  return null;
}

/** Exige sessão válida (e, por defeito, password já alterada) */
function require_user(bool $allowMustChange = false): array {
  $u = current_user();
  if (!$u) fail('Sessão terminada. Entra de novo.', 401);
  if (!$allowMustChange && !empty($u['mustChange'])) fail('Tens de alterar a password.', 403, ['mustChange' => true]);
  return $u;
}

function require_post(): void {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Método não permitido', 405);
  // Proteção simples contra pedidos de outros sites
  if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'gtd') fail('Pedido inválido', 400);
}

function check_password_rules(string $p): void {
  if (mb_strlen($p) < 6) fail('A password tem de ter pelo menos 6 caracteres.');
  if (mb_strlen($p) > 200) fail('Password demasiado longa.');
}

// ---------- Limite de tentativas de entrada ----------
const GTD_THROTTLE_MAX = 10;         // tentativas falhadas permitidas…
const GTD_THROTTLE_WINDOW = 15 * 60; // …nesta janela (segundos); depois fica bloqueado até ela passar

function client_ip(): string { return (string) ($_SERVER['REMOTE_ADDR'] ?? '?'); }

/** Chaves a controlar num pedido de entrada: o IP e o nome de utilizador */
function throttle_keys(string $name): array {
  return ['ip:' . client_ip(), 'u:' . substr($name, 0, 64)];
}

/** Falha com 429 se alguma das chaves excedeu o limite */
function throttle_check(array $keys): void {
  $all = read_json(data_dir() . '/throttle.json', []);
  $now = time();
  foreach ($keys as $k) {
    $hits = array_filter($all[$k] ?? [], fn($t) => $t > $now - GTD_THROTTLE_WINDOW);
    if (count($hits) >= GTD_THROTTLE_MAX) {
      $wait = (int) ceil((min($hits) + GTD_THROTTLE_WINDOW - $now) / 60);
      fail("Demasiadas tentativas falhadas. Tenta de novo daqui a $wait min.", 429);
    }
  }
}

/** Regista uma tentativa falhada (ou limpa o registo do utilizador, se $ok) */
function throttle_record(array $keys, bool $ok): void {
  with_lock('throttle', function () use ($keys, $ok) {
    $file = data_dir() . '/throttle.json';
    $all = read_json($file, []);
    $now = time();
    foreach ($all as $k => $hits) {
      $all[$k] = array_values(array_filter((array) $hits, fn($t) => $t > $now - GTD_THROTTLE_WINDOW));
      if (!$all[$k]) unset($all[$k]);
    }
    if ($ok) unset($all[$keys[1]]);
    else foreach ($keys as $k) $all[$k][] = $now;
    write_json($file, $all);
  });
}
