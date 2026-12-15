<?php
// Sincronização dos dados de cada utilizador.
// Pedido: { since: rev, changes: [{ s: store, k: chave, t: ms, v: valor | d: true }] }
// Resposta: { rev, more, changes: [...] } com as alterações do servidor depois de "since".
// Conflitos: ganha a alteração mais recente (t); em empate, a que chega depois.
declare(strict_types=1);
require __DIR__ . '/lib.php';

const STORES = ['tasks', 'projects', 'contexts', 'files', 'meta'];
const MAX_OUT = 4 * 1024 * 1024; // tamanho aproximado máximo de uma resposta

$me = require_user();
require_post();
$body = read_body();
$since = max(0, (int) ($body['since'] ?? 0));
$changes = is_array($body['changes'] ?? null) ? $body['changes'] : [];

$dir = data_dir() . '/u';
if (!is_dir($dir)) mkdir($dir, 0700);
$file = "$dir/{$me['name']}.json";
$filesDir = "$dir/{$me['name']}.files";

$res = with_lock('u-' . $me['name'], function () use ($file, $filesDir, $since, $changes) {
  $db = read_json($file, ['rev' => 0, 'items' => []]);
  $mine = [];
  $dirty = false;
  foreach ($changes as $c) {
    $s = $c['s'] ?? '';
    $k = $c['k'] ?? '';
    if (!in_array($s, STORES, true) || !is_string($k) || $k === '' || strlen($k) > 200) continue;
    $t = (int) ($c['t'] ?? 0);
    $id = "$s/$k";
    $cur = $db['items'][$id] ?? null;
    if ($cur && $cur['t'] > $t) continue; // o servidor tem uma versão mais recente
    $del = !empty($c['d']);
    $db['rev']++;
    $item = ['rev' => $db['rev'], 't' => $t];
    if ($del) $item['d'] = true;
    elseif ($s === 'files') {
      // Os anexos ficam em ficheiros à parte para não pesarem no índice
      if (!is_dir($filesDir)) mkdir($filesDir, 0700);
      write_json("$filesDir/" . sha1($k) . '.json', $c['v'] ?? null);
      $item['f'] = true;
    } else $item['v'] = $c['v'] ?? null;
    if ($s === 'files' && $del) @unlink("$filesDir/" . sha1($k) . '.json');
    $db['items'][$id] = $item;
    $mine[$id] = $db['rev'];
    $dirty = true;
  }
  if ($dirty) write_json($file, $db);

  // Alterações para o cliente, por ordem de revisão, em partes de tamanho limitado
  $list = array_filter($db['items'], fn($it) => $it['rev'] > $since);
  uasort($list, fn($a, $b) => $a['rev'] <=> $b['rev']);
  $out = [];
  $size = 0;
  $rev = $since;
  $more = false;
  foreach ($list as $id => $it) {
    if ($size > MAX_OUT) { $more = true; break; }
    $rev = $it['rev'];
    if (($mine[$id] ?? null) === $it['rev']) continue; // acabou de vir deste cliente
    [$s, $k] = explode('/', $id, 2);
    $c = ['s' => $s, 'k' => $k, 't' => $it['t']];
    if (!empty($it['d'])) $c['d'] = true;
    elseif (!empty($it['f'])) $c['v'] = read_json("$filesDir/" . sha1($k) . '.json', null);
    else $c['v'] = $it['v'];
    $size += strlen(json_encode($c));
    $out[] = $c;
  }
  if (!$more) $rev = max($rev, $db['rev']);
  return ['rev' => $rev, 'more' => $more, 'changes' => $out, 'empty' => !$db['items']];
});
json_out($res);
