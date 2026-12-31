# Controle

Controle remoto pelo Wi-Fi para TV e TV box, aberto no navegador do celular. Sem anúncio,
sem loja e sem conta.

Funciona com:

| Aparelho | Situação |
| --- | --- |
| TV LG antiga (NetCast, 2012–2013) | testado numa TV de verdade |
| Fire TV Stick (Amazon) | testado num de verdade |
| Projetor / TV box Android com ADB por rede | testado num projetor de verdade |
| TV LG webOS (2014 em diante) | testado só com TV simulada |
| TV Samsung Tizen (2016 em diante) | testado só com TV simulada |

Se alguma coisa não funcionar na sua TV, abra uma *issue* aqui no GitHub contando o modelo dela.

---

## Como funciona (em 1 minuto)

```
celular (navegador)  ──Wi-Fi──>  computador da casa (a "ponte")  ──>  TV LG / TV Samsung
                                                                 └──>  Fire Stick / Android
```

O celular sozinho não consegue achar a TV na rede nem falar a "língua" dela pelo navegador.
Por isso um **computador da sua casa** roda um programinha (a **ponte**). O celular abre uma
página servida por esse computador, e a ponte repassa cada toque para a TV.

Por isso:

- O computador precisa estar **ligado** e na **mesma rede** (mesmo roteador) que a TV.
  Pode ser por cabo ou Wi-Fi.
- O celular precisa estar no **Wi-Fi de casa**. Fora de casa não funciona, e é de propósito:
  ninguém de fora consegue mexer na sua TV.
- As chaves de pareamento das TVs ficam **só no seu computador**. Nada vai para a internet.

---

## Passo 1 — Instalar o Node.js (uma vez só)

A ponte é escrita em JavaScript e precisa do **Node.js versão 20 ou mais nova**.

- **Windows e Mac:** entre em <https://nodejs.org>, baixe a versão **LTS** e instale
  clicando em "Avançar" até o fim.
- **Linux (Ubuntu/Debian):** `sudo apt install nodejs npm`. Se a versão for menor que 20
  (confira com `node -v`), instale pelo site acima.

Para conferir, abra um terminal (no Windows: menu Iniciar → digite **cmd** → Enter) e rode:

```bash
node -v
```

Deve aparecer algo como `v22.11.0`.

## Passo 2 — Baixar o Controle

**Jeito fácil:** nesta página do GitHub, clique no botão verde **Code** → **Download ZIP**.
Descompacte numa pasta fácil de achar, por exemplo `Documentos\controle`.

**Com git** (se você usa):

```bash
git clone https://github.com/igorsfugiwara/controle.git
```

## Passo 3 — Instalar e ligar a ponte

Abra o terminal **dentro da pasta do Controle**:

- **Windows:** abra a pasta no Explorador, clique na barra de endereço, digite `cmd` e Enter.
- **Mac:** clique com o botão direito na pasta → **Novo Terminal na Pasta**.
- **Linux:** clique com o botão direito na pasta → **Abrir no terminal**.

Rode, um de cada vez:

```bash
npm install
```

```bash
npm start
```

Vai aparecer uma linha assim:

```
Controle no ar: https://192.168.0.12:8787
Também em: https://controle.local:8787
```

Esse é o **endereço do controle**: é ele que você vai abrir no celular. O mais fácil de
lembrar é **controle.local:8787**, que continua valendo mesmo se o IP do computador
mudar. Se o seu celular não abrir pelo nome (alguns Android mais antigos não entendem `.local`),
use o endereço com números.

**Avisos que podem aparecer:**

- **Windows:** o Firewall pergunta se o Node.js pode usar a rede. Marque **Redes privadas**
  e clique em **Permitir acesso**. Se a rede da sua casa estiver como "Pública" no Windows,
  troque para "Privada" (Configurações → Rede e Internet → sua rede → Perfil de rede: Privada),
  senão a ponte não acha a TV.
- **Mac:** aparece "Deseja que o node aceite conexões de entrada?". Clique em **Permitir**.

Enquanto essa janela do terminal estiver aberta, o controle funciona. Para deixar ligado
sempre, veja o [Passo 6](#passo-6--deixar-ligado-sozinho).

## Passo 4 — Abrir no celular (e parear)

O controle só funciona por conexão segura (HTTPS) e só para celular **pareado**. Assim, nem
uma visita no seu Wi-Fi nem um site malicioso aberto no celular de alguém conseguem mexer na
sua TV. Na primeira vez, em cada celular:

1. Conecte o celular no **Wi-Fi de casa**.
2. No navegador do celular, digite **`controle.local:8787`** (sem `https://`). Se não abrir,
   use o endereço com números que apareceu, por exemplo `192.168.0.12:8787`.
3. A página pede para **instalar o certificado** da ponte e mostra o passo a passo do seu
   celular (Android, iPhone ou computador). É uma vez só por aparelho. O certificado é
   restrito: só vale para endereços da sua casa (`.local` e IPs internos) e não consegue se
   passar por nenhum site da internet.
4. Toque em **Abrir o controle**. Vai pedir um **código de 6 dígitos**. Para gerar:
   - no computador da ponte, dentro da pasta do Controle: `npm run parear`
   - ou num celular que já está pareado: engrenagem → **Parear outro celular**.

   O código vale 10 minutos, serve uma vez só e morre depois de 5 erros.
5. Toque em **Procurar aparelhos**. A TV e o Fire precisam estar ligados.

Para tirar o acesso de um celular (perdeu, vendeu, era de visita): engrenagem →
**Celulares com acesso** → **Tirar**. Ele cai na hora.

**Ícone na tela inicial (Android):** no Chrome, toque nos **⋮** → **Adicionar à tela inicial**.
Se não achar no menu, role até o fim; em alguns celulares fica em **Compartilhar** →
**Adicionar à tela inicial**.

**iPhone:** no Safari, toque em **Compartilhar** → **Adicionar à Tela de Início**.

No topo da página há um botão de **tela cheia**, e a **engrenagem** abre a lista de aparelhos.

## Passo 5 — Primeira vez em cada aparelho

A ponte procura os aparelhos sozinha a cada 30 segundos. Se algum não aparecer, abra a
engrenagem → escolha o tipo → digite o IP do aparelho → **Adicionar**. O IP aparece nas
configurações de rede da TV ou na lista de aparelhos conectados do roteador.

### TV LG webOS (2014 em diante)

- Na primeira conexão aparece um aviso na TV pedindo permissão. Aceite com o controle da TV.
- **Para ligar a TV pelo celular:** na TV, Configurações → Geral → Dispositivos (ou Conexão) →
  ative **Ligar via Wi-Fi** / **LG Connect Apps**, e também **Quick Start+** se tiver. Depois
  ligue a TV uma vez com o controle conectado, para a ponte aprender o endereço físico dela.

### TV LG antiga (NetCast, 2012–2013)

- No celular aparece **Mostrar PIN na TV**. Toque, veja o número que aparece na TV e digite.
- Essas TVs **não ligam pela rede**: ligue no botão da TV (ou pelo Fire Stick, se ele estiver
  na TV). O resto funciona: volume, canais, números, entradas, cores, mídia e touchpad.

### TV Samsung (2016 em diante)

- Na primeira conexão a TV pergunta se permite o **Controle**. Escolha **Permitir**.
- **Para ligar a TV pelo celular:** Configurações → Geral → Rede → Configurações avançadas
  (ou Configurações de especialista) → ative **Ligar com dispositivo móvel**.
- **Botão voltar:** muitas Samsung ignoram o "voltar" dentro dos apps (Netflix, YouTube…)
  quando ele vem de app de controle. Aqui ele vai como apertar e soltar, do jeito do controle
  original. Se mesmo assim não voltar, abra a engrenagem e toque em **Voltar: modo 1** no
  cartão da TV para trocar para o modo 2.
- **Se a TV recusou** (alguém apertou "Negar"): na TV, Configurações → Geral → Gerenciador de
  dispositivos externos → Gerenciador de conexão de dispositivos → Lista de dispositivos →
  apague o "Controle" e toque em **Tentar de novo** no celular.

### Fire TV Stick

- No celular aparece **Mostrar PIN na TV**. Toque, veja o número na TV e digite. Pronto.
- Para **digitar**, abra antes a busca no Fire; escreva no celular e toque em **Enviar**.
- **Opcional (mais botões):** com a depuração ADB ligada aparecem também ajustes, guia, busca
  e legendas. No Fire: Configurações → Minha Fire TV → Sobre → clique 7 vezes no nome do
  aparelho → volte → Opções do desenvolvedor → **Depuração ADB** → Ativado. Na primeira
  conexão o Fire pergunta se permite: marque **Sempre permitir deste computador**. Precisa
  também do ADB no computador (veja abaixo).

### Projetor ou TV box Android

- Precisa da **depuração ADB por rede** ligada (muitos projetores genéricos já vêm assim).
  Se não vier: Configurações → Sobre → clique 7 vezes em **Número da versão** → volte →
  Opções do desenvolvedor → ative **Depuração USB** e **Depuração por rede/ADB pela rede**.
- Normalmente não aparece sozinho na busca: adicione pela engrenagem como
  **Android (projetor/TV box)**, com o IP dele.
- Precisa do **ADB no computador**:
  baixe o [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools)
  do Google, descompacte e:
  - **Linux/Mac:** coloque a pasta `platform-tools` em `~/.local/share/controle/`.
  - **Windows:** descompacte em `C:\platform-tools` e ligue a ponte com
    `set ADB=C:\platform-tools\adb.exe` antes do `npm start` (ou adicione a pasta ao PATH).

### Compressor de som (diálogo baixo, explosão alta)

No controle do Fire ou do projetor, o botão com os **faders** abre o compressor. É um fader só: em
0 está desligado; quanto mais alto, mais perto o diálogo e a explosão ficam um do outro.

- Precisa da **depuração ADB** (acima) e de **Android 9 ou mais novo**. Fire com Vega OS não serve.
- Na primeira vez a ponte instala sozinha um app pequeno no aparelho (sem tela e sem internet).
  O som é tratado lá dentro; nada passa pelo computador.
- **Testar** abaixa o som por 5 segundos. Se o filme abaixar junto, o fader funciona naquele app. Se
  não mudar nada, o app está mandando o som por fora (Dolby direto para a TV): nas configurações de
  áudio do aparelho, escolha **Estéreo** ou **PCM** e teste de novo. Alguns apps podem não deixar.
- O compressor abaixa a parte alta mais do que levanta a baixa, para nunca estourar. Aumente o
  volume da TV uma vez para compensar.
- Reiniciar o aparelho volta o fader para 0. Para tirar o app: `adb uninstall br.com.controle.som`.

**Dica:** no roteador, reserve um IP fixo (reserva de DHCP) para o **computador**. Se o IP
dele mudar, o endereço do controle no celular muda junto. A ponte já acompanha sozinha a TV e o
Fire quando eles trocam de IP.

## Passo 6 — Deixar ligado sozinho

Assim você não precisa abrir o terminal toda vez que ligar o computador.

### Windows

Jeito rápido: abra o **Prompt de Comando** (`cmd`) **dentro da pasta do Controle** e rode
uma vez:

```bat
echo call "%cd%\deploy\iniciar-windows.cmd" > "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\controle.cmd"
```

Para parar de ligar sozinho: `del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\controle.cmd"`.

Jeito com o mouse:

1. Aperte **Win + R**, digite `shell:startup` e Enter. Abre uma pasta.
2. Em outra janela, abra a pasta do Controle → `deploy`.
3. Clique com o botão direito em `iniciar-windows.cmd` → **Mostrar mais opções** →
   **Criar atalho**, e arraste o atalho para a pasta do passo 1.

Toda vez que você entrar no Windows, a ponte abre minimizada na barra de tarefas.

### Mac

```bash
npm install -g pm2
pm2 start src/server.mjs --name controle
pm2 save
pm2 startup
```

O último comando mostra uma linha começando com `sudo`. Copie, cole e rode essa linha.

### Linux (systemd) e Raspberry Pi

Dentro da pasta do Controle, um comando só:

```bash
bash deploy/instalar-linux.sh
```

Ele instala o Node.js se faltar (o do Raspberry Pi OS costuma ser velho), as dependências e o
`adb`, cria o serviço e deixa a ponte ligando sozinha, mesmo antes de alguém fazer login. Pode
rodar de novo depois de atualizar. Para ver o que está acontecendo:
`journalctl --user -u controle -f`.

### Raspberry Pi: a ponte sem precisar do computador ligado

Um **Raspberry Pi Zero 2 W** (gasta uns 2 W) faz o papel do computador o tempo todo. Precisa
dele, de uma fonte micro-USB de 5 V / 2,5 A e de um cartão microSD de 16 GB ou mais.

1. No computador, instale o [Raspberry Pi Imager](https://www.raspberrypi.com/software/) e grave
   o **Raspberry Pi OS Lite (64-bit)** no cartão. Na engrenagem do Imager, antes de gravar:
   nome do aparelho `controle-pi`, ative o **SSH**, crie usuário e senha e preencha o **Wi-Fi de casa**.
2. Coloque o cartão no Pi e ligue na tomada. Espere uns 2 minutos.
3. No computador, entre nele: `ssh SEU_USUARIO@controle-pi.local`.
4. Lá dentro:

   ```bash
   sudo apt-get update && sudo apt-get install -y git
   git clone https://github.com/igorsfugiwara/controle.git
   cd controle && bash deploy/instalar-linux.sh
   ```

5. Copie os pareamentos que já existem no computador para não parear de novo. Rode no computador:

   ```bash
   ssh SEU_USUARIO@controle-pi.local 'mkdir -p ~/.config/controle'
   scp ~/.config/controle/aparelhos.json SEU_USUARIO@controle-pi.local:~/.config/controle/
   ssh SEU_USUARIO@controle-pi.local 'systemctl --user restart controle'
   ```
6. Desligue a ponte do computador (`systemctl --user disable --now controle`) para as duas não
   brigarem pelo nome `controle.local`.

## Atualizar

- **Baixou o ZIP:** baixe de novo, descompacte por cima e rode `npm install` outra vez.
- **Com git:** `git pull` e `npm install`.

Depois reinicie a ponte. Os aparelhos pareados continuam salvos.

---

## Problemas comuns

**O celular não abre a página.**
O celular está no Wi-Fi de casa (não no 4G nem na rede de convidados)? O terminal da ponte
está aberto? No Windows, o Firewall liberou o Node.js em **Redes privadas**?

**"Procurar aparelhos" não acha nada.**
A TV está ligada e na mesma rede? Muitos roteadores têm uma rede separada para convidados ou
para 5 GHz que não conversa com a outra: computador e TV precisam estar na mesma. Se não
achar mesmo, adicione pelo IP na engrenagem.

**A TV aparece, mas fica "Desconectado".**
TV desligada ou em standby profundo. Ligue no botão da TV. Na LG webOS e na Samsung, ative a
opção de ligar pela rede (Passo 5) para o botão vermelho do celular ligar a TV.

**Digitar não funciona.**
Abra antes o campo de texto na TV (a lupa da busca, por exemplo) e depois escreva no celular.

**Mudou o endereço do controle.**
O IP do computador mudou. Use `controle.local:8787`, que segue o computador, ou veja
o novo IP na janela da ponte e reserve um IP fixo no roteador. A ponte refaz o certificado
sozinha para o IP novo; o celular não precisa instalar de novo.

**O navegador avisa que a conexão "não é particular".**
Falta instalar o certificado neste aparelho: abra `controle.local:8787/certificado` e siga
os passos. Confira se a impressão digital mostrada é a mesma que o `npm run parear` mostra
no computador.

**Perdi o acesso em todos os celulares.**
No computador da ponte, rode `npm run parear` e pareie de novo.

**`controle.local` não abre.**
Alguns Android antigos e algumas redes não resolvem nomes `.local`. Use o endereço com números.
No Windows, confira se a rede está como **Privada** (o Firewall bloqueia a porta 5353 em rede
pública). Dois computadores com a ponte na mesma casa? Dê um nome diferente a um deles:
`CONTROLE_NOME=sala npm start` vira `sala.local`.

## Onde ficam os dados

Tudo fica no computador que roda a ponte, num arquivo **fora** desta pasta:

- Linux/Mac: `~/.config/controle/aparelhos.json`
- Windows: `C:\Users\SEU-USUARIO\.config\controle\aparelhos.json`

Lá estão os aparelhos e as chaves de pareamento. Apagar esse arquivo faz a ponte esquecer
tudo e parear de novo. Na mesma pasta ficam `pareados.json` (os celulares com acesso; só o
hash de cada um, não dá para entrar copiando o arquivo) e `https/` (o certificado e a chave
dele). Todos só podem ser lidos pelo seu usuário.

## Segurança

- **HTTPS** com um certificado próprio da ponte, restrito a endereços da casa (Name
  Constraints: `.local`, `localhost` e IPs 10/8, 172.16/12, 192.168/16). Mesmo que alguém
  roube a chave dele, não consegue se passar por nenhum site da internet.
- **Só celular pareado** com código de 6 dígitos (10 minutos, uso único, 5 erros e morre,
  10 tentativas por minuto). O celular guarda um cookie `__Host-` (só HTTPS, invisível para
  JavaScript, nunca enviado por outro site). Dá para tirar qualquer celular a qualquer hora.
- **Sites maliciosos barrados:** a ponte confere o nome pelo qual foi chamada (contra
  *DNS rebinding*) e a origem de cada conexão (WebSocket não passa pelo CORS, então isso é
  conferido à mão).
- **Página travada:** Content-Security-Policy sem script de fora, sem iframe, sem referrer.
- **Só endereços de casa:** a ponte não aceita cadastrar aparelho com IP de fora da rede
  doméstica.
- Nunca abra a porta 8787 no roteador para a internet. Para visitas, a rede de convidados
  do roteador continua sendo o melhor.
- **Projetor/TV box Android com ADB por rede:** o ADB desses aparelhos costuma vir aberto
  para qualquer um no Wi-Fi, sem senha. Isso é do aparelho, não da ponte: quem estiver na
  sua rede consegue mexer nele por fora do Controle.

---

## Para quem programa

- `src/server.mjs`: HTTP e HTTPS na mesma porta (o HTTP só entrega o certificado e redireciona),
  WebSocket (`/ws`) só para celular pareado, descoberta por SSDP a cada 30 s, roteia os comandos
  para os drivers.
- `src/certificado.mjs` (AC restrita + certificado do servidor, refeito sozinho quando o IP muda),
  `src/seguranca.mjs` (códigos e celulares pareados), `src/parear.mjs` (`npm run parear`).
- Um driver por marca em `src/` com `start()`, `stop()`, `run(action, args)` e `status`:
  `lg.mjs` (webOS, WebSocket 3001/3000), `netcast.mjs` (LG 2012–2013, HTTP/ROAP 8080),
  `samsung.mjs` (Tizen, WebSocket 8001/8002), `fire.mjs` (ADB 5555, e `fire-lightning.mjs`,
  o canal do app oficial da Amazon pareado por PIN), e o mesmo `fire.mjs` para Android via ADB.
- `src/som.mjs`: instala e comanda o compressor pelo ADB. O app fica em `som/app/` (Java, sem Gradle;
  `som/app/compilar.sh` refaz o `som/controle-som.apk`) e usa o `DynamicsProcessing` do Android no som
  geral. A curva do fader está em `Curva.java`. Mudou o app? Suba o `versionCode` e o `VERSAO_APK`.
- `public/`: a página do controle (HTML, CSS e JS puros, sem build).
- Porta: `PORT=8787` (padrão). Arquivo de aparelhos: `CONTROLE_CONFIG=/caminho/aparelhos.json`.
  ADB: `ADB=/caminho/adb`. Nome na rede: `CONTROLE_NOME=controle` (padrão; vazio desliga).
- `mdns.mjs`: responde por `<nome>.local` via mDNS (UDP 5353), sem dependência.

```bash
npm run dev   # reinicia sozinho a cada mudança
npm test      # TVs falsas (pareamento, comandos, apps, texto) + códigos, sessões e certificado
npm run parear  # gera o código para parear um celular (a ponte precisa estar rodando)
```

Faltam Android TV/Google TV sem ADB (protocolo de controle remoto do Google) e Roku
(HTTP 8060). A descoberta já identifica Roku.
