<?php
// Sincronização dos dados de cada utilizador.
// Pedido: { proto: 2, since: rev, full?: true, changes: [{ s: store, k: chave, t: ms, d: true | v: valor, f: { campo: ms }, a?: ms }] }
//   f diz quando mudou cada campo alterado; a, se existir, vale para os restantes campos (registo novo ou completo).
// Resposta: { rev, now, more, reset?, changes: [...] } com as alterações do servidor depois de "since".
//   reset: o dispositivo esteve sem sincronizar mais tempo do que se guardam os registos de apagados; recebe
//   tudo outra vez (repetindo os pedidos com full até more ser false) e apaga o que tem e não veio.
// Conflitos: em cada campo ganha a alteração mais recente (ver store.php).
// O conteúdo dos anexos vai por file.php; versões antigas da app (sem proto) continuam a mandá-lo e recebê-lo aqui.
declare(strict_types=1);
require __DIR__ . '/lib.php';
require __DIR__ . '/store.php';

const STORES = ['tasks', 'projects', 'contexts', 'files', 'meta'];
const MAX_OUT = 4 * 1024 * 1024; // tamanho aproximado máximo de uma resposta

$me = require_user();
require_post();
$body = read_body();
$new = (int) ($body['proto'] ?? 1) >= 2;
$since = max(0, (int) ($body['since'] ?? 0));
$full = !empty($body['full']);
$changes = is_array($body['changes'] ?? null) ? $body['changes'] : [];

$file = account_file($me['name']);
$filesDir = files_dir($me['name']);

$res = with_lock('u-' . $me['name'], function () use ($file, $filesDir, $since, $changes, $new, $full) {
  $db = read_json($file, ['rev' => 0, 'items' => []]);
  $now = now_ms();
  $mine = [];  // ficou igual ao que o cliente tem: não é preciso devolver
  $force = []; // ficou diferente do que o cliente mandou: devolve sempre
  $dirty = purge_deleted($db, $now);
  foreach ($changes as $c) {
    $s = $c['s'] ?? '';
    $k = $c['k'] ?? '';
    if (!in_array($s, STORES, true) || !is_string($k) || $k === '' || strlen($k) > 200) continue;
    $id = "$s/$k";
    $cur = $db['items'][$id] ?? null;
    $del = !empty($c['d']);
    if ($s === 'files' && !$del) {
      $v = $c['v'] ?? null;
      $t = min($now, max(0, (int) ($c['t'] ?? 0)));
      if (!is_array($v) || !isset($v['dataUrl']) || ($cur && $cur['t'] > $t)) continue;
      $item = store_file($filesDir, $k, (string) ($v['name'] ?? ''), (string) ($v['type'] ?? ''), data_url_bytes((string) $v['dataUrl']), $t);
      @unlink(file_base($filesDir, $k) . '.json');
    } else $item = merge_item($cur, $c, $now);
    if ($item) {
      if ($s === 'files' && $del) delete_file($filesDir, $k);
      $db['items'][$id] = ['rev' => ++$db['rev']] + $item;
      $dirty = true;
    }
    $it = $db['items'][$id];
    $same = $del ? !empty($it['d']) : empty($it['d']) && ($s === 'files' || canonical($it['v'] ?? null) === canonical($c['v'] ?? null));
    if ($same) { $mine[$id] = $it['rev']; unset($force[$id]); } else { $force[$id] = true; unset($mine[$id]); }
  }
  if ($dirty) write_json($file, $db);

  // Não se pode dizer a este dispositivo o que foi apagado: recebe tudo outra vez
  $reset = $new && !$full && $since > 0 && $since < ($db['purged'] ?? 0);
  if ($reset) $since = 0;

  // Alterações para o cliente, por ordem de revisão, em partes de tamanho limitado
  $list = array_filter($db['items'], fn($it, $id) => $it['rev'] > $since || isset($force[$id]), ARRAY_FILTER_USE_BOTH);
  uasort($list, fn($a, $b) => $a['rev'] <=> $b['rev']);
  $out = [];
  $size = 0;
  $rev = $since;
  $more = false;
  foreach ($list as $id => $it) {
    if ($size > MAX_OUT && $it['rev'] > $since) { $more = true; break; }
    $rev = max($rev, $it['rev']);
    if (($mine[$id] ?? null) === $it['rev']) continue; // acabou de vir deste cliente
    [$s, $k] = explode('/', $id, 2);
    $c = ['s' => $s, 'k' => $k, 't' => $it['t']];
    if (!empty($it['d'])) $c['d'] = true;
    elseif (!empty($it['f'])) {
      $c['v'] = file_meta($it, $filesDir, $k);
      if (!$new && $c['v']) $c['v']['dataUrl'] = 'data:' . $c['v']['type'] . ';base64,' . base64_encode((string) file_bytes($filesDir, $k));
    } else $c['v'] = $it['v'];
    $size += strlen(json_encode($c));
    $out[] = $c;
  }
  if (!$more) $rev = max($rev, $db['rev']);
  return ['rev' => $rev, 'now' => now_ms(), 'more' => $more, 'changes' => $out, 'empty' => !$db['items']] + ($reset ? ['reset' => true] : []);
});
json_out($res);
