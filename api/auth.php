<?php
// Sessão: entrar, sair, estado e alterar password.
declare(strict_types=1);
require __DIR__ . '/lib.php';

$action = $_GET['action'] ?? '';

if ($action === 'me') {
  $u = current_user();
  if (!$u) fail('Sem sessão', 401);
  json_out(['user' => public_user($u['name'], $u)]);
}

require_post();
$body = read_body();

if ($action === 'login') {
  $name = strtolower(trim((string) ($body['username'] ?? '')));
  $pass = (string) ($body['password'] ?? '');
  $keys = throttle_keys($name);
  throttle_check($keys);
  $res = with_lock('users', function () use ($name, $pass) {
    $users = load_users();
    $u = $users[$name] ?? null;
    if (!$u || !password_verify($pass, $u['hash'])) return null;
    if (password_needs_rehash($u['hash'], PASSWORD_DEFAULT)) $users[$name]['hash'] = password_hash($pass, PASSWORD_DEFAULT);
    issue_token($users, $name);
    $users[$name]['lastLogin'] = time();
    save_users($users);
    return public_user($name, $users[$name]);
  });
  throttle_record($keys, (bool) $res);
  if (!$res) { sleep(1); fail('Utilizador ou password errados.', 401); }
  json_out(['user' => $res]);
}

if ($action === 'logout') {
  $u = current_user();
  if ($u) with_lock('users', function () use ($u) {
    $users = load_users();
    unset($users[$u['name']]['tokens'][$u['tokenHash']]);
    save_users($users);
  });
  set_token_cookie('', time() - 3600);
  json_out(['ok' => true]);
}

if ($action === 'password') {
  $u = require_user(true);
  $keys = throttle_keys($u['name']);
  throttle_check($keys);
  $old = (string) ($body['current'] ?? '');
  $new = (string) ($body['password'] ?? '');
  check_password_rules($new);
  $res = with_lock('users', function () use ($u, $old, $new) {
    $users = load_users();
    $me = &$users[$u['name']];
    if (!password_verify($old, $me['hash'])) return null;
    if (password_verify($new, $me['hash'])) fail('A nova password tem de ser diferente da atual.');
    $me['hash'] = password_hash($new, PASSWORD_DEFAULT);
    $me['mustChange'] = false;
    // Termina as outras sessões; mantém só esta
    $me['tokens'] = array_intersect_key($me['tokens'] ?? [], [$u['tokenHash'] => 1]);
    save_users($users);
    return public_user($u['name'], $me);
  });
  if (!$res) { throttle_record($keys, false); sleep(1); fail('A password atual está errada.', 400); }
  json_out(['user' => $res]);
}

fail('Ação desconhecida', 404);
