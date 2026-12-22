# GTD — Gestão de tarefas

Web app (PWA) para gerir tarefas com o método **GTD (Getting Things Done)**. Pensada primeiro para o telemóvel, também funciona bem no desktop. Interface em Português de Portugal.

Cada utilizador entra com a sua conta e as tarefas ficam associadas à conta, em qualquer dispositivo. Os dados também ficam no próprio dispositivo (IndexedDB), por isso a app funciona offline e sincroniza quando há rede.

## Funcionalidades

- **Inbox** para capturar tudo rapidamente ("O que tens em mente?").
- **Processar** cada item da Inbox com um assistente que segue o diagrama GTD:
  - É acionável? **Não** → Eliminar (Lixo), Incubar (Um dia/talvez) ou Arquivar.
  - **Sim** → Tem vários passos? → associar/criar **Projeto**.
  - Menos de 2 minutos? → **fazer agora** (fica concluída).
  - Próxima ação: **Delegar** (lista *Em espera*), **Data/hora específica** (*Agenda*), **Agora** (tão rápido quanto possível) ou **Depois**.
- Estados: Inbox, Agora, Depois, Incubado, Arquivado, Concluídas e Lixo.
- Ecrã inicial com Inbox, Agora, Depois, Projetos e Outras (Contextos, Em espera, Agenda, Incubado, Arquivo, Concluídas, Lixo). **Cada secção só aparece se tiver tarefas** (Contextos aparece sempre).
- Ao abrir a app (ou ao voltar a ela depois de mais de 5 minutos noutra), vê-se a Inbox se tiver tarefas; senão o Agora; senão o ecrã inicial com as Outras. Não muda de ecrã a meio de uma edição, pesquisa ou revisão semanal.
- No Agora, por baixo da última tarefa, **Ver próximos 3 dias** mostra as tarefas com execução de amanhã a daqui a 3 dias, exceto as que se repetem todos os dias.
- Arquivo: cada tarefa tem um botão para arquivar e cada projeto também pode ser arquivado (com as suas tarefas por fazer). A secção Arquivo mostra os projetos e as tarefas arquivados e permite tirá-los do arquivo.
- Adiar: as tarefas em Agora, Depois e Incubado têm um botão (despertador) para adiar o dia de execução 1, 2 ou 3 dias ou 1 semana, sem mudar o prazo. Conta a partir de hoje (ou do dia de execução, se for futuro); uma notificação marcada para antes do novo dia avança o mesmo. Pode ser desfeito no aviso.
- **Gestos** (toque): deslizar uma tarefa para a direita conclui-a; para a esquerda abre as opções de adiar (nos estados que têm o botão Adiar). Os botões continuam disponíveis.
- **Partilhar para a Inbox** (Android, com a app instalada pelo Chrome): em qualquer app, *Partilhar → GTD* cria uma tarefa na Inbox com o título, o texto, a ligação e os ficheiros (até 25 MB cada). Funciona sem rede. No iPhone, o Safari não permite que uma app web receba partilhas.
- **Lixo**: cada tarefa é apagada de vez 30 dias depois de ir para o Lixo (verificado com a app aberta e com ligação ao servidor). Até lá pode ser restaurada.
- Cada tarefa tem nome e, opcionalmente: descrição em texto rico (negrito, itálico, títulos, listas, ligações e **caixas de verificação clicáveis**), anexos, dia de execução, prazo, momento da notificação, contextos (vários), projeto, pessoa a quem foi delegada e recorrência (diária/semanal/mensal/anual, a cada N).
- Na edição escolhe-se um projeto/contexto existente ou cria-se um novo. Contextos iniciais: `@todos`, `@casa` e `@trabalho`. `@todos` é exclusivo: escolhê-lo desmarca os restantes e escolher outro desmarca-o. Cada contexto pode ter uma localização (ponto + raio).
- Nas listas: concluir (círculo), editar (lápis), apagar (lixo), processar (funil, só na Inbox).
  Indicadores: 📄 folha = tem descrição; ☑ caixa com visto = tem lista de verificação; 📎 anexos; 🔁 recorrente; 📍 lembrete por localização.
  Tocar na tarefa mostra a descrição, onde se podem marcar as caixas.
- Ordenação **por data de execução** (por defeito) ou **manual** (arrastar pela pega ⠿; funciona com toque e rato). A ordem manual é guardada por lista.
- **Pesquisa e filtros**: a lupa à direita da ordenação abre uma caixa que pesquisa nos títulos e nas notas (sem distinguir maiúsculas nem acentos). Os resultados aparecem divididos entre a lista atual e as **restantes listas**. Os filtros (data de execução, prazo, projeto, contexto, estado, em espera, com anexos, com lista de verificação, recorrentes) aplicam-se a ambos; sem texto, filtram só a lista atual. Fechar a pesquisa limpa-a.
- Cores: **laranja** quando o dia de execução já passou; **vermelho** a partir de 2 dias antes do prazo; **vermelho a piscar** quando o prazo foi ultrapassado.
- Concluir uma tarefa recorrente guarda uma cópia em Concluídas e avança as datas para a próxima ocorrência.
- Tarefas novas vêm com `@todos` escolhido (ou só com o contexto em cuja lista são criadas) e com dia de execução **hoje** (estado Agora); tocar numa tarefa da Inbox abre a edição.
- **O estado segue o dia de execução**: hoje ou passado → Agora; outra data → Depois; a 3 meses ou mais → Incubado. Na edição o estado aparece à direita da data. A lista Agora inclui também as tarefas de Depois/Incubado cuja data já chegou.
- A notificação não tem data por defeito; ao escolher uma, é sugerido as **8:00 do dia anterior** à execução (ou ao prazo).
- Recorrência diária, semanal (com escolha dos dias da semana), mensal ou anual, a cada N. Uma tarefa recorrente nunca se duplica: enquanto não for concluída continua a mesma; ao concluí-la passa para a próxima data.
- **Revisão semanal guiada** (Mais → Revisão semanal): 9 passos, um de cada vez — recolher, esvaziar a Inbox, rever Agora e Depois, agenda das próximas 2 semanas, projetos sem próxima ação, Em espera e Incubado. A data da última revisão é sincronizada; passados 7 dias aparece um aviso no ecrã inicial.
- **Resumo diário às 8:00** com as tarefas em Agora (pode ser desligado nas Definições).
- Exportar/importar cópia de segurança (JSON, com anexos) nas Definições.
- Atalho no desktop: tecla **N** para nova tarefa.

## Notificações e localização: o que esperar

Sem servidor de notificações push, os browsers impõem limites:

| | Android (Chrome, app instalada) | iPhone (Safari, app instalada, iOS 16.4+) | Desktop |
|---|---|---|---|
| Data/hora com a app aberta ou em segundo plano recente | ✅ | ✅ | ✅ |
| Data/hora com a app fechada | ⚠️ Verificação periódica em segundo plano (*Periodic Background Sync*), sem hora exata — o Chrome decide quando (tipicamente várias vezes por dia, conforme o uso) | ❌ | ⚠️ Só com o browser aberto |
| Localização | Só com a app aberta | Só com a app aberta | Só com a app aberta |

- Ao abrir a app, as notificações em atraso são disparadas de imediato.
- **Geofences**: a Web não tem API de geofencing em segundo plano. A app usa `watchPosition` enquanto está aberta e avisa quando entras no raio de um contexto com tarefas marcadas "Notificar quando chegar ao local". Para lembretes exatos com a app fechada seria preciso uma app nativa ou um servidor de push (evolução possível).

## Correr localmente

Não há passo de build — são ficheiros estáticos. É preciso servi-los por HTTP (o service worker não funciona com `file://`):

```bash
python3 -m http.server 8080
# ou: npx serve .
```

Abre <http://localhost:8080>.

## Instalar no telemóvel

O telemóvel precisa de aceder à app por **HTTPS** (requisito para service worker, notificações e localização). A forma mais simples é o **GitHub Pages** (gratuito):

1. No GitHub: *Settings → Pages → Build and deployment → Source: Deploy from a branch*, escolhe o ramo `main` e a pasta `/ (root)`, e guarda.
2. Ao fim de 1–2 minutos a app fica em `https://<utilizador>.github.io/gtd/`.
3. No telemóvel, abre esse endereço:
   - **Android (Chrome):** menu ⋮ → *Instalar aplicação*.
   - **iPhone (Safari):** botão Partilhar → *Adicionar ao ecrã principal*. No iOS as notificações só funcionam depois de instalada.
4. Abre a app instalada → ⚙️ Definições → *Ativar notificações* e, se quiseres, *Lembretes por localização*.

Qualquer outro alojamento estático com HTTPS (Netlify, Cloudflare Pages, Vercel…) também serve.

### Num servidor próprio (VPS), numa subpasta

Todos os caminhos da app são relativos, por isso funciona em qualquer subpasta (ex.: `https://exemplo.pt/gtd/`) sem alterações. Basta copiar os ficheiros para essa pasta do servidor web:

```bash
cd /var/www/html            # raiz do site (ajusta ao teu servidor)
git clone https://github.com/carlosnunes-dev/gtd.git gtd
# para atualizar mais tarde:
cd gtd && git pull
```

Cuidados:

- O endereço tem de terminar em `/` (`/gtd/`). Faz um redirecionamento de `/gtd` para `/gtd/`.
- O `sw.js` não deve ficar em cache no browser, para as atualizações chegarem.
- O `manifest.webmanifest` deve ser servido como `application/manifest+json`.
- Bloqueia o acesso à pasta `.git`.

**nginx** (dentro do bloco `server` do site com HTTPS):

```nginx
location = /gtd { return 301 /gtd/; }
location /gtd/ {
    alias /var/www/html/gtd/;
    index index.html;
    location ~ /\.git { deny all; }
    location = /gtd/sw.js { add_header Cache-Control "no-cache"; }
}
types { application/manifest+json webmanifest; }
```

**Apache**: o repositório já inclui um `.htaccess` que trata de tudo isto. Só precisa de `AllowOverride All` (ou pelo menos `FileInfo Indexes Options AuthConfig`) para a pasta e, para os cabeçalhos de cache, do módulo `headers` (`a2enmod headers`).

#### Publicação automática (GitHub Actions)

O workflow `.github/workflows/deploy.yml` faz `git pull` (só avanço rápido) no clone do servidor, por SSH, sempre que há alterações no `main`; também pode ser corrido à mão em *Actions → Publicar no VPS → Run workflow*. Como não copia nem apaga ficheiros, os que só existem no servidor (ex.: `api/config.local.php`) ficam intactos. Sem o segredo `VPS_SSH_KEY` o workflow termina sem fazer nada e publica-se à mão (`cd /var/www/html/site-apensarem/gtd && git pull`). Para o ligar:

1. No servidor (como root):
   ```bash
   ssh-keygen -t ed25519 -f /root/gtd_deploy -N "" -C "github-actions-gtd"
   cat /root/gtd_deploy.pub >> /root/.ssh/authorized_keys
   cat /root/gtd_deploy        # copiar todo o conteúdo
   rm /root/gtd_deploy /root/gtd_deploy.pub
   ```
2. No GitHub: *Settings → Secrets and variables → Actions → New repository secret*, nome `VPS_SSH_KEY`, valor = a chave privada copiada.
3. Por defeito usa o clone em `/var/www/html/site-apensarem/gtd`. Para outro, cria em *Variables* a variável `VPS_PATH`.

#### Cópias de segurança

Os dados das contas ficam em `/var/lib/gtd`. O script `scripts/backup.sh` guarda-os todos os dias no Google Drive, na pasta **Cópias de segurança de projetos / GTD**, através do `rclone` (ligação `gdrive:` já configurada no servidor):

| Pasta | Frequência | Ficam |
|---|---|---|
| `diarias/` | todos os dias | as últimas 7 |
| `semanais/` | uma por semana | as últimas 5 (cobre um mês) |
| `mensais/` | uma por mês | as últimas 12 |

As cópias retiradas vão para o lixo do Drive. O registo fica em `/var/log/gtd-backup.log`. Instalação (como root), uma única vez:

```bash
cp /var/www/html/site-apensarem/gtd/scripts/backup.sh /usr/local/bin/gtd-backup
chmod 755 /usr/local/bin/gtd-backup
echo 'GTD_BACKUP_FOLDER_ID=<ID da pasta GTD no Drive>' > /etc/gtd-backup.conf
echo '30 3 * * * root /usr/local/bin/gtd-backup >> /var/log/gtd-backup.log 2>&1' > /etc/cron.d/gtd-backup
/usr/local/bin/gtd-backup
```

Se o script mudar, é preciso voltar a copiá-lo para `/usr/local/bin/gtd-backup`.

#### Segurança do login

- Depois de 10 tentativas falhadas em 15 minutos (pelo mesmo IP ou para o mesmo utilizador), as entradas ficam bloqueadas até passarem os 15 minutos.
- O utilizador inicial `csmnunes` / `ola` só é criado numa instalação nova. Se o `users.json` desaparecer com dados já existentes, a API recusa-se a funcionar em vez de recriar a conta com a password conhecida: repõe-no da cópia de segurança.
- O `.htaccess` envia cabeçalhos de segurança (CSP que só permite código do próprio site, `nosniff`, sem iframes de outros sites).

## Contas e sincronização (PHP)

A pasta `api/` tem uma pequena API em PHP (≥ 8.1, sem extensões extra) que guarda utilizadores e dados em ficheiros JSON:

- `api/auth.php` — entrar, sair, alterar password (passwords com `password_hash`; sessão por cookie `HttpOnly` válido 1 ano).
- `api/sync.php` — envia/recebe alterações, juntas **campo a campo** (ver abaixo).
- `api/file.php` — envia (em partes de 2 MB) e descarrega o conteúdo dos anexos, à parte das tarefas.
- `api/store.php` — regras de junção, anexos e limpeza, usadas pelas anteriores e pela importação de emails.
- `api/users.php` — administradores criam utilizadores e repõem passwords (Definições → Conta → Utilizadores).

**Como se juntam as alterações.** Se a mesma tarefa for alterada em dois dispositivos, ficam as alterações dos dois. Só quando o mesmo campo muda nos dois é que ganha a mais recente. O estado, as datas de conclusão/lixo e o arquivo contam como um só campo, e mudar o dia de execução confirma também o estado. A descrição, a lista de contextos e a lista de anexos também contam como um campo cada. Editar uma tarefa depois de outro dispositivo a ter apagado de vez volta a criá-la.

**Anexos.** Ficam em `u/<conta>.files/`, um ficheiro por anexo. As tarefas sincronizam primeiro e os anexos seguem em segundo plano; se a ligação cair, o envio continua onde ficou. Os anexos guardados por versões anteriores (`.json`) continuam a ser lidos, sem conversão.

**Itens apagados.** O servidor guarda durante 90 dias o registo de cada item apagado, para avisar os outros dispositivos. Um dispositivo que fique mais tempo sem sincronizar recebe tudo outra vez e retira o que já não existe na conta; o que lá estiver por enviar não se perde.

**Indicador.** No topo da app aparece "Offline" quando não há ligação ao servidor e "N por enviar" quando há alterações que ainda não seguiram. Tocar nele tenta sincronizar.

Na primeira utilização é criado o utilizador **csmnunes** (administrador) com a password `ola`, que tem de ser alterada no primeiro acesso. O primeiro dispositivo onde uma conta vazia entra passa os dados que já lá tinha para essa conta; noutros dispositivos com dados antigos a app pergunta se os junta ou apaga.

A pasta de dados fica **fora do site**, por defeito `/var/lib/gtd`. Tem de existir e pertencer ao utilizador do Apache:

```bash
mkdir -p /var/lib/gtd && chown www-data:www-data /var/lib/gtd && chmod 700 /var/lib/gtd
```

Para outro caminho, cria `api/config.local.php` com `<?php return ['data_dir' => '/caminho'];` (ou a variável de ambiente `GTD_DATA_DIR`). Para correr localmente: `GTD_DATA_DIR=/tmp/gtd php -S localhost:8080`.

Cópia de segurança dos dados no servidor: ver [Cópias de segurança](#cópias-de-segurança).

## Tarefas a partir de emails

Cada email enviado ou reencaminhado para uma caixa própria (ex.: uma conta Gmail só para isto) passa a ser uma tarefa na **Inbox**: o assunto é o título (sem "Fwd:"/"Enc:"), o texto vai para a descrição e os anexos (até 25 MB cada) ficam anexados à tarefa. Logótipos e imagens pequenas das assinaturas são ignorados.

`api/mail-import.php` lê a caixa por IMAP (sem extensões extra do PHP), cria as tarefas na conta do utilizador e move cada email para a pasta/etiqueta **GTD importados** (ou **GTD ignorados**, se o remetente não estiver autorizado). Só corre pela linha de comandos; pela Web dá 404.

1. Na conta Gmail: ativar a verificação em 2 passos e criar uma **palavra-passe de app** (<https://myaccount.google.com/apppasswords>).
2. No servidor, em `api/config.local.php` (não versionado; dono `root`, grupo `www-data`, `chmod 640`):

   ```php
   <?php return ['mail' => [
     'user' => 'conta@gmail.com',
     'password' => 'xxxx xxxx xxxx xxxx',     // palavra-passe de app
     'owner' => 'csmnunes',                   // utilizador da app que recebe as tarefas
     'allowed_from' => ['eu@exemplo.pt'],     // opcional: remetentes aceites
   ]];
   ```

3. Testar: `sudo -u www-data php api/mail-import.php --test`
4. Correr de 5 em 5 minutos, como `www-data` (`/etc/cron.d/gtd-mail`):

   ```
   */5 * * * * www-data php /var/www/html/site-apensarem/gtd/api/mail-import.php >> /var/log/gtd-mail.log 2>&1
   ```

   (cria antes o registo: `touch /var/log/gtd-mail.log && chown www-data /var/log/gtd-mail.log`)

As tarefas aparecem na app na sincronização seguinte (ao abrir a app ou a cada minuto).

## Estrutura

```
index.html            esqueleto e metadados PWA
manifest.webmanifest  manifesto (nome, ícones, atalhos)
sw.js                 service worker: offline, clique em notificações, verificação periódica
css/app.css           estilos (mobile-first, modo escuro automático)
js/app.js             arranque, navegação (hash) e layout
js/store.js           modelo de dados, estados, listas, ordenação, urgência, cópias de segurança
js/db.js              acesso ao IndexedDB
js/views.js           ecrãs: início, listas, projetos, contextos, definições
js/editor.js          criar/editar tarefa
js/process.js         assistente de processamento GTD
js/share.js           partilhas de outras apps → Inbox
js/swipe.js           gestos de deslizar nas tarefas
js/richtext.js        editor de texto rico e caixas de verificação
js/notify.js, geo.js  notificações por data/hora e por localização
js/sync.js            sessão e sincronização com o servidor
js/auth.js            entrar, alterar password, conta e utilizadores
api/                  API em PHP (utilizadores e dados)
```
