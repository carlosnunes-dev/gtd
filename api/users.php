<?php
// Gestão de utilizadores (só administradores): listar, criar e repor password.
declare(strict_types=1);
require __DIR__ . '/lib.php';

$me = require_user();
if (empty($me['admin'])) fail('Sem permissão', 403);
$action = $_GET['action'] ?? 'list';

if ($action === 'list') {
  $users = load_users();
  $out = [];
  foreach ($users as $name => $u) $out[] = public_user((string) $name, $u) + ['lastLogin' => $u['lastLogin'] ?? null];
  json_out(['users' => $out]);
}

require_post();
$body = read_body();
$name = strtolower(trim((string) ($body['username'] ?? '')));
$pass = (string) ($body['password'] ?? '');

if ($action === 'create' || $action === 'reset') {
  if (!valid_username($name)) fail('Nome de utilizador inválido (2 a 32 caracteres: letras minúsculas, números, ".", "_" ou "-").');
  check_password_rules($pass);
  with_lock('users', function () use ($action, $name, $pass, $me) {
    $users = load_users();
    if ($action === 'create' && isset($users[$name])) fail('Esse utilizador já existe.');
    if ($action === 'reset' && !isset($users[$name])) fail('Utilizador não encontrado.', 404);
    if ($action === 'reset' && $name === $me['name']) fail('Para mudar a tua password usa "Alterar password".');
    $users[$name] = array_merge($users[$name] ?? ['admin' => false, 'createdAt' => time()], [
      'hash' => password_hash($pass, PASSWORD_DEFAULT), 'mustChange' => true, 'tokens' => [],
    ]);
    save_users($users);
  });
  json_out(['ok' => true]);
}

fail('Ação desconhecida', 404);
