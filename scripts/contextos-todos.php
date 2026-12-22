<?php
// Passa para @todos as tarefas de uma conta que têm @casa e @trabalho ao mesmo tempo.
// Tarefas só com um deles ficam como estão. Se houver ainda outros contextos, ficam esses (sem @todos, que é exclusivo).
//   php scripts/contextos-todos.php <utilizador>            mostra o que mudaria
//   php scripts/contextos-todos.php <utilizador> --aplicar  guarda uma cópia (<conta>.json.antes-todos) e altera
// No servidor, correr como www-data (sudo -u www-data) para os ficheiros manterem o dono.
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
require __DIR__ . '/../api/lib.php';

$user = strtolower((string) ($argv[1] ?? ''));
$apply = in_array('--aplicar', $argv, true);
$file = data_dir() . "/u/$user.json";
if (!valid_username($user) || !is_file($file)) { fwrite(STDERR, "Conta sem dados: '$user'\n"); exit(2); }

with_lock('u-' . $user, function () use ($file, $apply) {
  $db = read_json($file, null);
  if (!$db || !isset($db['items'])) { fwrite(STDERR, "Ficheiro de dados inválido.\n"); exit(2); }
  $byName = ['@casa' => [], '@trabalho' => []];
  foreach ($db['items'] as $id => $it) {
    $n = strtolower($it['v']['name'] ?? '');
    if (str_starts_with((string) $id, 'contexts/') && empty($it['d']) && isset($byName[$n])) $byName[$n][] = $it['v']['id'];
  }
  $old = array_merge(...array_values($byName));
  $all = all_context_id($db);
  $t = (int) round(microtime(true) * 1000);
  $n = 0;
  $others = 0;
  foreach ($db['items'] as $id => $it) {
    if (!str_starts_with((string) $id, 'tasks/') || !empty($it['d'])) continue;
    $ctx = $it['v']['contextIds'] ?? [];
    if (!array_intersect($ctx, $byName['@casa']) || !array_intersect($ctx, $byName['@trabalho'])) continue;
    $rest = array_values(array_diff($ctx, $old, [$all]));
    if ($rest) $others++;
    $it['v']['contextIds'] = $rest ?: [$all];
    $db['items'][$id] = ['rev' => ++$db['rev'], 't' => max($t, $it['t'])] + $it;
    $n++;
  }
  echo ($apply ? 'Alteradas' : 'A alterar') . ": $n tarefas" . ($others ? " ($others com outros contextos, que se mantêm)" : '') . "\n";
  if (!$apply) return;
  if ($n && !copy($file, "$file.antes-todos")) { fwrite(STDERR, "Não foi possível guardar a cópia.\n"); exit(1); }
  if ($n) chmod("$file.antes-todos", 0600);
  if ($n) write_json($file, $db);
});
