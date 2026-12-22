<?php
// Dados de cada conta: junção das alterações por campo, conteúdo dos anexos e limpeza do que foi apagado.
//
// u/<conta>.json = { rev, purged, items: { "loja/chave": item } }, em que cada item tem:
//   rev  revisão em que mudou          t   instante (ms) da última alteração
//   v    valor                         ft  { campo: instante } dos campos alterados à parte
//   b    instante dos campos que não estão em ft (se faltar, conta t)
//   f    true nos anexos (v tem só nome, tipo e tamanho; o conteúdo fica em u/<conta>.files/)
//   d    true se foi apagado, com "at" = instante em que o servidor soube
// "purged" é a maior revisão de um registo de apagado já retirado.
declare(strict_types=1);

const PURGE_DAYS = 90;              // os registos de itens apagados ficam este tempo
const MAX_FILE = 25 * 1024 * 1024;  // tamanho máximo de um anexo

function now_ms(): int { return (int) round(microtime(true) * 1000); }

function account_file(string $user): string {
  $dir = data_dir() . '/u';
  if (!is_dir($dir)) mkdir($dir, 0700);
  return "$dir/$user.json";
}
function files_dir(string $user): string { return data_dir() . "/u/$user.files"; }

/** Texto que identifica um valor, sem depender da ordem das chaves */
function canonical($v): string {
  $sort = function ($x) use (&$sort) {
    if (!is_array($x)) return $x;
    if (!array_is_list($x)) ksort($x, SORT_STRING);
    return array_map($sort, $x);
  };
  return json_encode($sort($v), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

/** Um valor com campos (e não uma lista); o PHP lê {} como lista vazia */
function is_map($v): bool { return is_array($v) && (!$v || !array_is_list($v)); }

/**
 * Aplica uma alteração a um item. Devolve o item novo, ou null se ficar tudo na mesma.
 * Em cada campo ganha a alteração mais recente; em empate, a que chega depois.
 * $c: v = valor completo; f = { campo: instante }; a = instante de todos os restantes campos (se foram alterados).
 */
function merge_item(?array $cur, array $c, int $now): ?array {
  $at = fn($t) => min($now, max(0, (int) $t)); // um relógio adiantado não ganha a alterações futuras
  $t = $at($c['t'] ?? 0);
  if (!empty($c['d'])) {
    if ($cur && (!empty($cur['d']) || $cur['t'] > $t)) return null;
    return ['t' => $t, 'd' => true, 'at' => $now];
  }
  $v = $c['v'] ?? null;
  // Versões antigas da app mandam o registo completo sem dizer o que mudou
  $all = isset($c['a']) ? $at($c['a']) : (isset($c['f']) ? null : $t);
  $f = array_map($at, is_array($c['f'] ?? null) ? $c['f'] : []);
  if (!$cur || !empty($cur['d']) || !is_map($v) || !is_map($cur['v'] ?? null)) {
    if ($cur && $cur['t'] > $t) return null;
    return ['t' => $t, 'v' => $v];
  }
  $old = !isset($c['a']) && !isset($c['f']);
  if ($old && $cur['t'] > $t) return null;
  $times = $all === null ? $f : $f + array_fill_keys(array_keys($cur['v'] + $v), $all);
  $base = $cur['b'] ?? $cur['t'];
  $new = ['t' => $cur['t'], 'b' => $base, 'v' => $cur['v'], 'ft' => $cur['ft'] ?? []];
  $applied = false;
  foreach ($times as $k => $tf) {
    if (($new['ft'][$k] ?? $base) > $tf) continue;
    if (array_key_exists($k, $v)) $new['v'][$k] = $v[$k]; else unset($new['v'][$k]);
    $new['ft'][$k] = $tf;
    $new['t'] = max($new['t'], $tf);
    $applied = true;
  }
  return $applied ? $new : null;
}

/** Retira os registos de itens apagados há mais de PURGE_DAYS dias. Devolve true se retirou algum. */
function purge_deleted(array &$db, int $now): bool {
  $limit = $now - PURGE_DAYS * 86400 * 1000;
  $any = false;
  foreach ($db['items'] as $id => $it) {
    if (empty($it['d']) || ($it['at'] ?? $it['t']) > $limit) continue;
    $db['purged'] = max($db['purged'] ?? 0, $it['rev']);
    unset($db['items'][$id]);
    $any = true;
  }
  return $any;
}

// ---------- Conteúdo dos anexos ----------
function file_base(string $dir, string $id): string { return "$dir/" . sha1($id); }

function delete_file(string $dir, string $id): void {
  foreach (['.bin', '.json', '.tmp-part'] as $ext) @unlink(file_base($dir, $id) . $ext);
}

/** Anexos guardados por versões antigas: JSON com o conteúdo em base64 */
function old_file(string $dir, string $id): ?array { return read_json(file_base($dir, $id) . '.json', null); }
function data_url_bytes(string $u): string {
  $p = strpos($u, ',');
  return $p === false ? '' : (string) base64_decode(substr($u, $p + 1));
}

/** Nome, tipo e tamanho de um anexo */
function file_meta(array $item, string $dir, string $id): ?array {
  if (isset($item['v'])) return $item['v'];
  $v = old_file($dir, $id);
  if ($v) unset($v['dataUrl']);
  return $v;
}
function file_bytes(string $dir, string $id): ?string {
  $bin = file_base($dir, $id) . '.bin';
  if (is_file($bin)) return (string) file_get_contents($bin);
  $v = old_file($dir, $id);
  return $v ? data_url_bytes($v['dataUrl'] ?? '') : null;
}
/** Guarda o conteúdo de um anexo e devolve o item para o índice (sem rev) */
function store_file(string $dir, string $id, string $name, string $type, string $bytes, int $t): array {
  if (!is_dir($dir)) mkdir($dir, 0700);
  $tmp = file_base($dir, $id) . '.tmp' . bin2hex(random_bytes(4));
  if (file_put_contents($tmp, $bytes) !== strlen($bytes)) { @unlink($tmp); fail('Erro ao gravar o anexo', 500); }
  chmod($tmp, 0600);
  rename($tmp, file_base($dir, $id) . '.bin');
  return ['t' => $t, 'f' => true, 'v' => ['id' => $id, 'name' => $name, 'type' => $type, 'size' => strlen($bytes)]];
}
