<?php
// Importa emails para a Inbox do GTD.
// Lê por IMAP a caixa configurada (ex.: uma conta Gmail só para isto) e cria uma tarefa na Inbox
// do utilizador por cada email, com o texto na descrição e os anexos.
// Corre pela linha de comandos (cron), como o utilizador do servidor web (www-data):
//   php api/mail-import.php            importa os emails novos
//   php api/mail-import.php --test     só verifica a ligação e diz quantos emails estão à espera
//
// Configuração em api/config.local.php (não versionado):
//   return ['mail' => [
//     'user' => 'conta@gmail.com', 'password' => 'palavra-passe de app',
//     'owner' => 'csmnunes',                       // utilizador da app que recebe as tarefas
//     'allowed_from' => ['eu@exemplo.pt'],         // opcional: só aceita emails destes remetentes
//   ]];
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/lib.php';
date_default_timezone_set('Europe/Lisbon');

const MAIL_MAX_FILE = 25 * 1048576;   // igual ao limite dos anexos na app
const MAIL_MAX_TEXT = 30000;          // caracteres de texto guardados na descrição
const MAIL_DONE_FOLDER = 'GTD importados';
const MAIL_SKIP_FOLDER = 'GTD ignorados';

// ---------- Cliente IMAP mínimo ----------
final class Imap {
  private $s;
  private int $n = 0;
  public array $caps = [];

  public function __construct(string $host, int $port, bool $ssl) {
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $this->s = @stream_socket_client(($ssl ? 'ssl://' : 'tcp://') . "$host:$port", $errno, $err, 30, STREAM_CLIENT_CONNECT, $ctx);
    if (!$this->s) throw new RuntimeException("Sem ligação a $host:$port ($err)");
    stream_set_timeout($this->s, 120);
    $this->line(); // saudação
  }

  private function line(): string {
    $l = fgets($this->s);
    if ($l === false) throw new RuntimeException('Ligação IMAP terminada');
    return $l;
  }

  /** Envia um comando; devolve as respostas não marcadas (com os literais incluídos) */
  public function cmd(string $c, bool $mayFail = false): array {
    $tag = 'G' . (++$this->n);
    fwrite($this->s, "$tag $c\r\n");
    $out = [];
    while (true) {
      $l = $this->line();
      // Literais {n}: lê os n bytes e continua a mesma resposta
      while (preg_match('/\{(\d+)\}\r\n$/', $l, $m)) {
        $lit = '';
        $left = (int) $m[1];
        while ($left > 0) {
          $chunk = fread($this->s, min($left, 65536));
          if ($chunk === false || $chunk === '') throw new RuntimeException('Ligação IMAP terminada');
          $lit .= $chunk;
          $left -= strlen($chunk);
        }
        $l = substr($l, 0, -2) . "\0LIT\0" . base64_encode($lit) . "\0" . $this->line();
      }
      if (str_starts_with($l, "$tag ")) {
        if (!preg_match('/^\S+ OK/i', $l)) {
          if ($mayFail) return ['__error' => trim($l)];
          throw new RuntimeException('IMAP: ' . trim(substr($l, strlen($tag) + 1)));
        }
        return $out;
      }
      $out[] = $l;
    }
  }

  public static function q(string $s): string { return '"' . addcslashes($s, '\\"') . '"'; }

  public function login(string $user, string $pass): void {
    $this->cmd('LOGIN ' . self::q($user) . ' ' . self::q($pass));
    foreach ($this->cmd('CAPABILITY') as $l) if (preg_match('/^\* CAPABILITY (.*)$/i', trim($l), $m)) $this->caps = explode(' ', strtoupper($m[1]));
  }

  /** Seleciona a pasta; devolve UIDVALIDITY */
  public function select(string $box): string {
    $v = '';
    foreach ($this->cmd('SELECT ' . self::q($box)) as $l) if (preg_match('/UIDVALIDITY (\d+)/i', $l, $m)) $v = $m[1];
    return $v;
  }

  public function search(string $crit): array {
    foreach ($this->cmd("UID SEARCH $crit") as $l) {
      if (preg_match('/^\* SEARCH(.*)$/i', trim($l), $m)) return array_values(array_filter(array_map('intval', preg_split('/\s+/', trim($m[1])))));
    }
    return [];
  }

  /** Email completo (sem o marcar como lido) */
  public function fetch(int $uid): ?string {
    foreach ($this->cmd("UID FETCH $uid (BODY.PEEK[])") as $l) {
      if (preg_match("/\\0LIT\\0([^\\0]*)\\0/", $l, $m)) return base64_decode($m[1]);
    }
    return null;
  }

  /** Tira o email da Inbox para outra pasta (no Gmail: etiqueta) */
  public function move(int $uid, string $box): void {
    $this->cmd('CREATE ' . self::q($box), true); // pode já existir
    if (in_array('MOVE', $this->caps, true) && !isset($this->cmd("UID MOVE $uid " . self::q($box), true)['__error'])) return;
    $this->cmd("UID COPY $uid " . self::q($box), true);
    $this->cmd("UID STORE $uid +FLAGS (\\Seen \\Deleted)", true);
    $this->cmd('EXPUNGE', true);
  }

  public function logout(): void { try { $this->cmd('LOGOUT', true); } catch (Throwable) {} fclose($this->s); }
}

// ---------- Leitura de emails (MIME) ----------
/** Separa cabeçalhos e corpo; os cabeçalhos ficam em minúsculas, já desdobrados */
function mime_split(string $raw): array {
  $raw = str_replace("\r\n", "\n", $raw);
  $p = strpos($raw, "\n\n");
  $head = $p === false ? $raw : substr($raw, 0, $p);
  $body = $p === false ? '' : substr($raw, $p + 2);
  $headers = [];
  foreach (explode("\n", preg_replace("/\n[ \t]+/", ' ', $head)) as $line) {
    if (!str_contains($line, ':')) continue;
    [$k, $v] = explode(':', $line, 2);
    $k = strtolower(trim($k));
    $headers[$k] ??= trim($v);
  }
  return [$headers, $body];
}

function decode_header_value(string $v): string {
  if (!str_contains($v, '=?')) return to_utf8($v, 'UTF-8');
  // Junta palavras codificadas seguidas (o espaço entre elas não conta)
  $v = preg_replace('/(\?=)\s+(=\?)/', '$1$2', $v);
  $d = @iconv_mime_decode($v, ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8');
  return $d === false ? $v : $d;
}

/** "tipo/subtipo; a=b; c*=utf-8''x" → ['tipo/subtipo', ['a' => 'b', 'c' => 'x']] */
function header_params(string $v): array {
  $parts = preg_split('/;(?=(?:[^"]*"[^"]*")*[^"]*$)/', $v);
  $main = strtolower(trim(array_shift($parts)));
  $params = [];
  $cont = [];
  foreach ($parts as $p) {
    if (!str_contains($p, '=')) continue;
    [$k, $val] = explode('=', $p, 2);
    $k = strtolower(trim($k));
    $val = trim($val);
    if (strlen($val) > 1 && $val[0] === '"') $val = stripcslashes(substr($val, 1, -1));
    if (preg_match('/^(.+?)\*(\d+)?(\*)?$/', $k, $m)) {
      // RFC 2231: nome*=charset''valor%20codificado, possivelmente em partes nome*0*, nome*1*…
      $cont[$m[1]][(int) ($m[2] ?? 0)] = [$val, !empty($m[3]) || !isset($m[2])];
      continue;
    }
    $params[$k] = decode_header_value($val);
  }
  foreach ($cont as $k => $segs) {
    ksort($segs);
    $charset = 'UTF-8';
    $s = '';
    foreach ($segs as $i => [$val, $enc]) {
      if ($i === array_key_first($segs) && $enc && preg_match("/^([^']*)'[^']*'(.*)$/", $val, $m)) { $charset = $m[1] ?: 'UTF-8'; $val = $m[2]; }
      $s .= $enc ? rawurldecode($val) : $val;
    }
    $params[$k] = to_utf8($s, $charset);
  }
  return [$main, $params];
}

function to_utf8(string $s, ?string $charset): string {
  $charset = strtoupper(trim((string) $charset)) ?: 'UTF-8';
  if (in_array($charset, ['UTF-8', 'US-ASCII', 'ASCII'], true)) return mb_scrub($s, 'UTF-8');
  if ($charset === 'ISO-8859-1' || $charset === 'LATIN1') $charset = 'WINDOWS-1252';
  $r = @mb_convert_encoding($s, 'UTF-8', $charset);
  if ($r === false || $r === '') { $r = @iconv($charset, 'UTF-8//IGNORE', $s); }
  return $r === false ? mb_scrub($s, 'UTF-8') : $r;
}

function decode_body(string $body, string $cte): string {
  return match (strtolower(trim($cte))) {
    'base64' => (string) base64_decode(preg_replace('/[^A-Za-z0-9+\/=]/', '', $body)),
    'quoted-printable' => quoted_printable_decode(str_replace("\n", "\r\n", $body)),
    default => $body,
  };
}

/** Percorre o email: junta o texto (preferindo text/plain) e os anexos */
function mime_walk(string $raw, array &$acc, int $depth = 0): void {
  [$h, $body] = mime_split($raw);
  [$type, $tp] = header_params($h['content-type'] ?? 'text/plain');
  [$disp, $dp] = header_params($h['content-disposition'] ?? '');
  $name = $dp['filename'] ?? $tp['name'] ?? '';

  if (str_starts_with($type, 'multipart/') && !empty($tp['boundary']) && $depth < 20) {
    $b = preg_quote($tp['boundary'], '/');
    $chunks = preg_split("/^--$b(?:--)?[ \\t]*$/m", str_replace("\r\n", "\n", $body));
    array_shift($chunks); // preâmbulo
    array_pop($chunks);   // epílogo (depois do fecho)
    foreach ($chunks as $c) mime_walk(ltrim($c, "\n"), $acc, $depth + 1);
    return;
  }
  $data = decode_body($body, $h['content-transfer-encoding'] ?? '');

  if ($type === 'message/rfc822' && $disp !== 'attachment' && $depth < 20 && !$name) {
    // Email encaminhado "em linha": entra no texto
    [$fh] = mime_split($data);
    $acc['forwarded'][] = $fh;
    mime_walk($data, $acc, $depth + 1);
    return;
  }

  $isText = in_array($type, ['text/plain', 'text/html'], true);
  if ($isText && $disp !== 'attachment' && !$name) {
    $acc[$type][] = to_utf8($data, $tp['charset'] ?? 'UTF-8');
    return;
  }
  // Imagens pequenas em linha (logótipos, assinaturas) não contam como anexos
  if ($disp !== 'attachment' && !empty($h['content-id']) && strlen($data) < 20 * 1024) return;
  if (!$name && !($disp === 'attachment' || $type === 'message/rfc822')) {
    if ($disp !== 'attachment' && (str_starts_with($type, 'multipart/') || $type === 'text/calendar' || $type === 'application/pgp-signature' || $type === 'application/pkcs7-signature')) return;
  }
  if ($type === 'message/rfc822' && !$name) {
    [$fh] = mime_split($data);
    $name = trim(decode_header_value($fh['subject'] ?? '')) ?: 'email';
    $name .= '.eml';
  }
  if (!$name) $name = 'anexo' . (count($acc['files']) + 1) . mime_ext($type);
  $name = trim(preg_replace('/[\x00-\x1f\/\\\\]+/u', '_', $name)) ?: 'anexo';
  $acc['files'][] = ['name' => $name, 'type' => $type === 'application/octet-stream' ? guess_type($name) : $type, 'data' => $data];
}

function mime_ext(string $type): string {
  return ['image/jpeg' => '.jpg', 'image/png' => '.png', 'image/gif' => '.gif', 'application/pdf' => '.pdf',
    'text/plain' => '.txt', 'text/html' => '.html', 'text/calendar' => '.ics', 'message/rfc822' => '.eml'][$type] ?? '';
}
function guess_type(string $name): string {
  $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
  return ['pdf' => 'application/pdf', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'gif' => 'image/gif',
    'heic' => 'image/heic', 'txt' => 'text/plain', 'doc' => 'application/msword',
    'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xls' => 'application/vnd.ms-excel',
    'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'zip' => 'application/zip', 'eml' => 'message/rfc822', 'ics' => 'text/calendar'][$ext] ?? 'application/octet-stream';
}

function html_to_text(string $html): string {
  $html = preg_replace('#<(head|style|script|title)\b.*?</\1\s*>#is', '', $html);
  $html = preg_replace('#<br\s*/?>#i', "\n", $html);
  $html = preg_replace('#</(p|div|tr|h[1-6]|li|blockquote|table)\s*>#i', "\n", $html);
  $html = preg_replace('#<li\b[^>]*>#i', '• ', $html);
  // Ligações: mantém o endereço quando é diferente do texto
  $html = preg_replace_callback('#<a\b[^>]*href\s*=\s*["\']([^"\']+)["\'][^>]*>(.*?)</a>#is', function ($m) {
    $t = trim(strip_tags($m[2]));
    $u = html_entity_decode($m[1], ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return ($t === '' || $t === $u || !preg_match('#^https?://#i', $u)) ? ($t ?: $u) : "$t ($u)";
  }, $html);
  $text = html_entity_decode(strip_tags($html), ENT_QUOTES | ENT_HTML5, 'UTF-8');
  $text = preg_replace("/[ \t\x{00a0}]+/u", ' ', $text);
  $text = preg_replace("/ *\n */", "\n", $text);
  return trim(preg_replace("/\n{3,}/", "\n\n", $text));
}

/** Texto simples → HTML da descrição (ligações clicáveis, parágrafos) */
function text_to_html(string $text): string {
  $esc = htmlspecialchars($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
  $esc = preg_replace_callback('#\bhttps?://[^\s<>"\']+#i', function ($m) {
    $u = rtrim($m[0], '.,;:!?)');
    $rest = substr($m[0], strlen($u));
    return '<a href="' . $u . '">' . $u . '</a>' . $rest;
  }, $esc);
  $paras = preg_split("/\n{2,}/", trim($esc));
  return implode('', array_map(fn($p) => '<p>' . str_replace("\n", '<br>', $p) . '</p>', array_filter($paras, fn($p) => trim($p) !== '')));
}

/** Endereço de email de um cabeçalho From/To */
function address_of(string $v): string {
  if (preg_match('/<([^>]+)>/', $v, $m)) return strtolower(trim($m[1]));
  return strtolower(trim($v, " \t\"'"));
}

/** Converte um email numa tarefa (e nos anexos) */
function email_to_task(string $raw): array {
  [$h] = mime_split($raw);
  $acc = ['text/plain' => [], 'text/html' => [], 'files' => [], 'forwarded' => []];
  mime_walk($raw, $acc);

  $subject = trim(decode_header_value($h['subject'] ?? ''));
  $title = trim(preg_replace('/^\s*((fwd?|enc|tr|rv|wg|reencaminhada?)\s*:\s*)+/iu', '', $subject));
  $from = decode_header_value($h['from'] ?? '');

  $text = $acc['text/plain'] ? implode("\n\n", $acc['text/plain']) : implode("\n\n", array_map('html_to_text', $acc['text/html']));
  $text = trim(preg_replace("/\n{3,}/", "\n\n", str_replace("\r", '', $text)));
  if (mb_strlen($text) > MAIL_MAX_TEXT) $text = mb_substr($text, 0, MAIL_MAX_TEXT) . "\n\n[…] (texto cortado)";
  if ($title === '') $title = mb_substr(strtok($text ?: '', "\n") ?: '', 0, 120) ?: 'Email de ' . (address_of($from) ?: 'remetente desconhecido');

  $date = strtotime($h['date'] ?? '') ?: time();
  $meta = '<p><i>📧 Email de ' . htmlspecialchars($from, ENT_QUOTES | ENT_HTML5, 'UTF-8') . ', ' . date('d/m/Y H:i', $date) . '</i></p>';

  $files = [];
  $skipped = [];
  foreach ($acc['files'] as $f) {
    if (strlen($f['data']) > MAIL_MAX_FILE) { $skipped[] = $f['name']; continue; }
    $files[] = $f;
  }
  $note = $skipped ? '<p><i>Anexos demasiado grandes (máx. 25 MB), não importados: ' . htmlspecialchars(implode(', ', $skipped), ENT_QUOTES | ENT_HTML5, 'UTF-8') . '</i></p>' : '';

  return ['title' => mb_substr($title, 0, 300), 'descHtml' => $meta . text_to_html($text) . $note, 'files' => $files, 'from' => address_of($from), 'messageId' => trim($h['message-id'] ?? '')];
}

// ---------- Escrita na conta do utilizador (mesmo formato que api/sync.php) ----------
function uuid4(): string {
  $b = random_bytes(16);
  $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
  $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
  return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

/** Cria a tarefa na Inbox do utilizador; devolve o id */
function add_task_for(string $owner, array $mail): string {
  $dir = data_dir() . '/u';
  if (!is_dir($dir)) mkdir($dir, 0700);
  $file = "$dir/$owner.json";
  $filesDir = "$dir/$owner.files";
  return with_lock('u-' . $owner, function () use ($file, $filesDir, $mail) {
    $db = read_json($file, ['rev' => 0, 'items' => []]);
    $t = (int) round(microtime(true) * 1000);
    $put = function (string $id, array $item) use (&$db) { $db['rev']++; $db['items'][$id] = ['rev' => $db['rev']] + $item; };

    // Contextos por defeito de uma tarefa nova: @casa e @trabalho (como na app)
    $ctx = [];
    foreach ($db['items'] as $id => $it) {
      if (str_starts_with($id, 'contexts/') && empty($it['d']) && in_array(strtolower($it['v']['name'] ?? ''), ['@casa', '@trabalho'], true)) $ctx[] = $it['v']['id'];
    }
    $atts = [];
    foreach ($mail['files'] as $f) {
      $fid = uuid4();
      if (!is_dir($filesDir)) mkdir($filesDir, 0700);
      $v = ['id' => $fid, 'name' => $f['name'], 'type' => $f['type'], 'size' => strlen($f['data']),
        'dataUrl' => 'data:' . $f['type'] . ';base64,' . base64_encode($f['data'])];
      write_json("$filesDir/" . sha1($fid) . '.json', $v);
      $put("files/$fid", ['t' => $t, 'f' => true]);
      $atts[] = ['id' => $fid, 'name' => $f['name'], 'type' => $f['type'], 'size' => strlen($f['data'])];
    }
    $id = uuid4();
    $task = [
      'id' => $id, 'title' => $mail['title'], 'descHtml' => $mail['descHtml'], 'status' => 'inbox', 'prevStatus' => null,
      'execDate' => '', 'deadline' => '', 'notifyAt' => '', 'notifiedFor' => '', 'notifyOnLocation' => false,
      'contextIds' => $ctx, 'projectId' => null, 'waitingFor' => '', 'recurrence' => null, 'attachments' => $atts,
      'createdAt' => $t, 'updatedAt' => $t, 'completedAt' => null, 'trashedAt' => null, 'source' => 'email',
    ];
    $put("tasks/$id", ['t' => $t, 'v' => $task]);
    write_json($file, $db);
    return $id;
  });
}

// ---------- Programa ----------
function logmsg(string $m): void { fwrite(STDOUT, date('Y-m-d H:i:s') . " $m\n"); }

function main(array $argv): int {
  $cfg = gtd_config()['mail'] ?? null;
  if (!is_array($cfg) || empty($cfg['user']) || empty($cfg['password'])) {
    fwrite(STDERR, "Falta a configuração 'mail' em api/config.local.php (ver o início deste ficheiro).\n");
    return 2;
  }
  $owner = strtolower((string) ($cfg['owner'] ?? 'csmnunes'));
  if (!isset(load_users()[$owner])) { fwrite(STDERR, "O utilizador '$owner' não existe na app.\n"); return 2; }
  $allowed = array_map('strtolower', (array) ($cfg['allowed_from'] ?? []));
  $test = in_array('--test', $argv, true);

  // Só uma importação de cada vez
  $lock = fopen(data_dir() . '/mail-import.lock', 'c');
  if (!flock($lock, LOCK_EX | LOCK_NB)) return 0;

  $stateFile = data_dir() . '/mail-state.json';
  $state = read_json($stateFile, ['uidvalidity' => '', 'done' => []]);

  $imap = new Imap($cfg['host'] ?? 'imap.gmail.com', (int) ($cfg['port'] ?? 993), ($cfg['ssl'] ?? true) !== false);
  try {
    $imap->login((string) $cfg['user'], (string) $cfg['password']);
    $validity = $imap->select((string) ($cfg['folder'] ?? 'INBOX'));
    if ($validity !== $state['uidvalidity']) $state = ['uidvalidity' => $validity, 'done' => []];
    $uids = $imap->search('ALL');
    if ($test) { logmsg('Ligação OK. Emails à espera na caixa: ' . count($uids)); return 0; }

    foreach ($uids as $uid) {
      if (in_array($uid, $state['done'], true)) { $imap->move($uid, MAIL_DONE_FOLDER); continue; }
      $raw = $imap->fetch($uid);
      if ($raw === null) continue;
      $mail = email_to_task($raw);
      if ($allowed && !in_array($mail['from'], $allowed, true)) {
        logmsg("Ignorado (remetente não autorizado: {$mail['from']}): {$mail['title']}");
        $imap->move($uid, MAIL_SKIP_FOLDER);
        continue;
      }
      add_task_for($owner, $mail);
      // Regista antes de mover, para nunca criar a mesma tarefa duas vezes
      $state['done'][] = $uid;
      $state['done'] = array_slice($state['done'], -500);
      write_json($stateFile, $state);
      logmsg('Tarefa criada: ' . $mail['title'] . ($mail['files'] ? ' (' . count($mail['files']) . ' anexos)' : ''));
      $imap->move($uid, MAIL_DONE_FOLDER);
    }
  } finally {
    $imap->logout();
  }
  return 0;
}

try {
  exit(main($argv));
} catch (Throwable $e) {
  fwrite(STDERR, date('Y-m-d H:i:s') . ' Erro: ' . $e->getMessage() . "\n");
  exit(1);
}
