// Ponte: serve o controle para o celular e repassa cada toque para a TV ou o Fire Stick.
import { createServer as criarHttp } from 'node:http';
import { createServer as criarHttps } from 'node:https';
import { createServer as criarTcp } from 'node:net';
import { readFile } from 'node:fs/promises';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadConfig, saveConfig, CONFIG_FILE } from './config.mjs';
import { discover, macOf } from './discover.mjs';
import { LgTv } from './lg.mjs';
import { FireTv, ADB } from './fire.mjs';
import { NetcastTv } from './netcast.mjs';
import { SamsungTv } from './samsung.mjs';
import { startMdns } from './mdns.mjs';
import { prepararCertificados } from './certificado.mjs';
import { Portaria, lerCookie, cookieSessao, cookieApagado } from './seguranca.mjs';
import { ipPrivado, ipsDaRede, nomeDoHost, ehLoopback } from './rede.mjs';

const PORT = Number(process.env.PORT ?? 8787);
// Nome na rede: https://controle.local:8787. CONTROLE_NOME=sala vira sala.local; vazio desliga.
const MDNS_NAME = process.env.CONTROLE_NOME ?? 'controle';
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const SUPPORTED = new Set(['lg', 'netcast', 'samsung', 'fire', 'android']);
const KIND_NAME = { lg: 'TV LG', netcast: 'TV LG', samsung: 'TV Samsung', fire: 'Fire Stick', android: 'Projetor' };
const isTv = (kind) => kind === 'lg' || kind === 'netcast' || kind === 'samsung';

const config = loadConfig();
/** @type {Map<string, LgTv | FireTv>} */
const drivers = new Map();

function persist() { saveConfig(config); }

function makeDriver(device) {
  const d = device.kind === 'lg' ? new LgTv(device, () => persist())
    : device.kind === 'netcast' ? new NetcastTv(device, () => persist())
    : device.kind === 'samsung' ? new SamsungTv(device, () => persist())
    : new FireTv(device, () => persist());
  d.on('status', async () => {
    broadcastDevices();
    if (isTv(device.kind) && d.state === 'conectada' && !device.mac) {
      const mac = await macOf(device.ip);
      if (mac) { device.mac = mac; persist(); }
    }
  });
  drivers.set(device.id, d);
  d.start();
  return d;
}

function deviceView(device) {
  const d = drivers.get(device.id);
  return { id: device.id, kind: device.kind, name: device.name, ip: device.ip, model: device.model, backMode: device.backMode, ...(d?.status ?? {}) };
}

// ---- descoberta: acha aparelhos novos e segue os que mudaram de IP ----
let discovering = null;
async function runDiscovery() {
  if (discovering) return discovering;
  discovering = (async () => {
    const found = await discover();
    let changed = false;
    for (const f of found) {
      if (!SUPPORTED.has(f.kind) || !ipPrivado(f.ip)) continue;
      const known = config.devices.find((d) => (f.udn && d.udn === f.udn) || (d.ip === f.ip && d.kind === f.kind));
      if (known) {
        if (known.ip !== f.ip) {
          known.ip = f.ip;
          changed = true;
          const drv = drivers.get(known.id);
          drv?.stop();
          makeDriver(known);
        }
        if (!known.udn && f.udn) { known.udn = f.udn; changed = true; }
        continue;
      }
      // Só entra Samsung que responda ao controle remoto (soundbar e afins também falam SSDP).
      if (f.kind === 'samsung' && !(await answers(`http://${f.ip}:8001/api/v2/`))) continue;
      const device = {
        id: `${f.kind}-${(f.udn || f.ip).replace(/[^a-z0-9]/gi, '').slice(-8)}`,
        kind: f.kind,
        name: KIND_NAME[f.kind],
        ip: f.ip,
        udn: f.udn || undefined,
        model: f.model || undefined,
      };
      config.devices.push(device);
      makeDriver(device);
      changed = true;
    }
    if (changed) { persist(); broadcastDevices(); }
    return found;
  })().finally(() => { discovering = null; });
  return discovering;
}

async function answers(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
}

// ---- HTTPS, pareamento e o resto da segurança ----
const PASTA = dirname(CONFIG_FILE);
// A pasta tem chaves de pareamento, a chave do certificado e os celulares: só o dono abre.
mkdirSync(PASTA, { recursive: true, mode: 0o700 });
try { chmodSync(PASTA, 0o700); } catch { /* Windows */ }
const portaria = new Portaria(join(PASTA, 'pareados.json'));

/** Nomes pelos quais a ponte atende (e que vão no certificado). */
function nomes() {
  return { dns: [...(MDNS_NAME ? [`${MDNS_NAME}.local`] : []), 'localhost'], ips: [...ipsDaRede(), '127.0.0.1'] };
}
let certs = prepararCertificados(join(PASTA, 'https'), nomes());

// Só responde a quem chegou por um nome nosso: barra "DNS rebinding" (site
// malicioso que aponta o próprio domínio para o IP da ponte).
function hostValido(host) {
  const h = nomeDoHost(host);
  const n = nomes();
  return n.dns.includes(h) || n.ips.includes(h);
}
const mesmaOrigem = (req) => req.headers.origin === `https://${req.headers.host}`;
const sessaoDaReq = (req) => portaria.sessaoDe(lerCookie(req.headers.cookie));
const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

function cabecalhosSeguros(host, { http = false } = {}) {
  return {
    'content-security-policy': [
      "default-src 'self'", "script-src 'self'", "style-src 'self'",
      "img-src 'self' data: https://*.media-amazon.com",
      http ? `connect-src https://${host}` : `connect-src 'self' wss://${host}`,
      "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
    ].join('; '),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    // Microfone só para a própria página: o ditado do teclado. Quem transcreve é o
    // reconhecimento de voz do próprio celular; o áudio não passa pela ponte.
    'permissions-policy': 'camera=(), microphone=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()',
  };
}

function json(res, status, corpo, extra = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(JSON.stringify(corpo));
}

function lerCorpo(req, limite = 2048) {
  return new Promise((ok, falha) => {
    const partes = [];
    let tamanho = 0;
    req.on('data', (c) => {
      tamanho += c.length;
      if (tamanho > limite) { falha(erro(413, 'Pedido grande demais.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => {
      try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); } catch { falha(erro(400, 'Pedido inválido.')); }
    });
    req.on('error', falha);
  });
}

async function servirEstatico(res, caminho, cabecalhos) {
  if (caminho === '/') caminho = '/index.html';
  const file = normalize(join(PUBLIC, caminho));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', ...cabecalhos });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...cabecalhos }).end('Não achei.');
  }
}

function enviarAc(res) {
  res.writeHead(200, {
    'content-type': 'application/x-x509-ca-cert',
    'content-disposition': 'attachment; filename="controle-ca.crt"',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(certs.acDer);
}

/** Tira um celular da lista e derruba a conexão dele na hora. */
function derrubar(id) {
  const ok = portaria.revogar(id);
  for (const c of wss.clients) if (c.sessao === id) c.close(4401, 'removido');
  return ok;
}

async function api(req, res, rota) {
  if (rota === '/api/ping') { res.writeHead(204, { 'cache-control': 'no-store' }).end(); return; }
  if (rota === '/api/sessao' && req.method === 'GET') {
    const s = sessaoDaReq(req);
    if (!s) { json(res, 200, { pareado: false }); return; }
    // Renova o prazo do cookie a cada abertura: celular em uso nunca é deslogado.
    json(res, 200, { pareado: true, nome: s.nome }, { 'set-cookie': cookieSessao(lerCookie(req.headers.cookie)) });
    return;
  }
  if (req.method !== 'POST') throw erro(405, 'Método não aceito.');

  // Código novo pelo terminal do próprio computador ("npm run parear").
  // Sem Origin e com cabeçalho próprio: navegador nenhum consegue pedir isso por outro site.
  if (rota === '/api/codigo') {
    if (!ehLoopback(req.socket.remoteAddress) || req.headers.origin || req.headers['x-controle'] !== 'parear') {
      throw erro(403, 'Só pelo próprio computador.');
    }
    json(res, 200, { ...portaria.novoCodigo(), impressao: certs.impressao });
    return;
  }

  if (!mesmaOrigem(req) || !String(req.headers['content-type'] ?? '').startsWith('application/json')) throw erro(403, 'Origem não aceita.');
  if (rota === '/api/parear') {
    const corpo = await lerCorpo(req);
    const { token, sessao } = portaria.parear(corpo.codigo, corpo.nome);
    console.log(`[${String(req.socket.remoteAddress).replace(/^::ffff:/, '')}] Celular pareado: ${sessao.nome}`);
    json(res, 200, { ok: true, nome: sessao.nome }, { 'set-cookie': cookieSessao(token) });
    return;
  }
  if (rota === '/api/sair') {
    const s = sessaoDaReq(req);
    if (s) derrubar(s.id);
    json(res, 200, { ok: true }, { 'set-cookie': cookieApagado() });
    return;
  }
  throw erro(404, 'Não achei.');
}

async function aoPedirHttps(req, res) {
  const host = req.headers.host;
  if (!hostValido(host)) { nota(req.socket.remoteAddress, `usou um endereço que a ponte não reconhece: ${String(host).slice(0, 60)}`); res.writeHead(421, { 'content-type': 'text/plain; charset=utf-8' }).end('Endereço não reconhecido.'); return; }
  const url = new URL(req.url ?? '/', 'https://x');
  let caminho;
  try { caminho = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
  if (caminho.startsWith('/api/')) {
    try { await api(req, res, caminho); } catch (e) {
      if (caminho === '/api/parear') nota(req.socket.remoteAddress, `pareamento recusado: ${e.message}`);
      json(res, e.status ?? 500, { erro: e.status ? e.message : 'Erro na ponte.' });
    }
    return;
  }
  if (caminho === '/controle-ca.crt') { enviarAc(res); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  await servirEstatico(res, caminho, cabecalhosSeguros(host));
}

// HTTP comum só faz três coisas: entrega o certificado, mostra como instalar e
// manda o resto para o HTTPS (o link antigo http://controle.local:8787 continua valendo).
// Diário do pareamento: mostra em que passo cada aparelho parou (sem repetir a mesma linha toda hora).
const ultimaNota = new Map();
function nota(ip, texto) {
  const quem = String(ip ?? '?').replace(/^::ffff:/, '');
  const chave = `${quem} ${texto}`;
  const agora = Date.now();
  if (agora - (ultimaNota.get(chave) ?? 0) < 60_000) return;
  ultimaNota.set(chave, agora);
  if (ultimaNota.size > 500) ultimaNota.clear();
  console.log(`[${quem}] ${texto}`);
}

const LIVRES_NO_HTTP = new Set(['/entrada.js', '/style.css', '/icon.svg']);
async function aoPedirHttp(req, res) {
  const host = req.headers.host;
  if (!hostValido(host)) { nota(req.socket.remoteAddress, `usou um endereço que a ponte não reconhece: ${String(host).slice(0, 60)}`); res.writeHead(421, { 'content-type': 'text/plain; charset=utf-8' }).end('Endereço não reconhecido.'); return; }
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/controle-ca.crt') { nota(req.socket.remoteAddress, 'baixou o certificado'); enviarAc(res); return; }
  const cab = cabecalhosSeguros(host, { http: true });
  if (url.pathname === '/' || url.pathname === '/certificado') {
    nota(req.socket.remoteAddress, 'abriu a página de entrada (HTTP)');
    try {
      const html = (await readFile(join(PUBLIC, 'entrada.html'), 'utf8')).replaceAll('{{IMPRESSAO}}', certs.impressao);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...cab });
      res.end(html);
    } catch { res.writeHead(500).end(); }
    return;
  }
  if (LIVRES_NO_HTTP.has(url.pathname)) { await servirEstatico(res, url.pathname, cab); return; }
  res.writeHead(301, { location: `https://${host}${url.pathname}${url.search}` }).end();
}

const httpsServer = criarHttps({ key: certs.key, cert: certs.cert, minVersion: 'TLSv1.2' }, aoPedirHttps);
const httpServer = criarHttp(aoPedirHttp);
for (const s of [httpsServer, httpServer]) { s.headersTimeout = 15_000; s.requestTimeout = 30_000; }
// Celular que ainda não instalou o certificado recusa a conexão: é esperado, não é erro.
httpsServer.on('tlsClientError', (e, sock) => {
  const motivo = /unknown ca|bad certificate|certificate unknown/i.test(e.message) ? 'recusou o certificado (ainda não instalado ou não confiado)' : `falhou no HTTPS: ${e.code ?? e.message}`;
  nota(sock?.remoteAddress, motivo);
});

// HTTP e HTTPS na mesma porta: o primeiro byte de uma conexão TLS é sempre 0x16.
const porta = criarTcp(aoConectar);
function aoConectar(sock) {
  sock.on('error', () => {});
  sock.setTimeout(15_000, () => sock.destroy());
  sock.once('data', (primeiro) => {
    sock.setTimeout(0);
    sock.pause();
    sock.unshift(primeiro);
    (primeiro[0] === 0x16 ? httpsServer : httpServer).emit('connection', sock);
    process.nextTick(() => sock.resume());
  });
}

// Endereço curto: com as portas padrão (443 e 80) também abertas, basta digitar
// controle.local. No Linux elas pedem uma liberação única (sysctl); sem ela, segue na 8787.
const PORTAS_CURTAS = (process.env.CONTROLE_PORTAS_CURTAS ?? '443,80').split(',').map(Number).filter((n) => n > 0);
const extras = [];
function ouvirTambem(numero) {
  return new Promise((resolve) => {
    const s = criarTcp(aoConectar);
    s.once('error', (e) => resolve(e.code ?? 'erro'));
    s.listen(numero, '0.0.0.0', () => { s.on('error', () => {}); extras.push(s); resolve(null); });
  });
}
async function abrirPortasCurtas() {
  for (const numero of PORTAS_CURTAS) {
    const falha = await ouvirTambem(numero);
    if (!falha) continue;
    for (const s of extras.splice(0)) s.close();
    if (falha === 'EACCES') {
      console.log('Para abrir só com "controle.local" (sem :8787), libere as portas 80 e 443 uma vez, no terminal:');
      console.log("  echo 'net.ipv4.ip_unprivileged_port_start=80' | sudo tee /etc/sysctl.d/60-controle.conf && sudo sysctl --system && systemctl --user restart controle");
    } else console.log(`A porta ${numero} já está em uso por outro programa: o controle segue só na ${PORT}.`);
    return false;
  }
  return PORTAS_CURTAS.length > 0;
}

// ---- WebSocket com o celular (só pareado, só da própria página) ----
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

httpsServer.on('upgrade', (req, socket, head) => {
  const recusar = (linha) => { socket.end(`HTTP/1.1 ${linha}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
  if (new URL(req.url ?? '/', 'https://x').pathname !== '/ws') return recusar('404 Not Found');
  if (!hostValido(req.headers.host)) return recusar('421 Misdirected Request');
  // WebSocket não passa pelo CORS: sem esta checagem, qualquer site aberto no
  // celular de uma visita conseguiria mandar comandos para a TV.
  if (!mesmaOrigem(req)) return recusar('403 Forbidden');
  const sessao = sessaoDaReq(req);
  if (!sessao) return recusar('401 Unauthorized');
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.sessao = sessao.id;
    wss.emit('connection', ws, req);
  });
});

function broadcastDevices() {
  const msg = JSON.stringify({ type: 'devices', devices: config.devices.map(deviceView) });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}

/** Volume no controle do Fire vai para a TV LG quando ela estiver ligada (é a TV que tem o som). */
function volumeTarget(device, args) {
  if (device.kind !== 'fire' || !['volumeUp', 'volumeDown', 'mute'].includes(args?.key)) return null;
  const tv = config.devices.find((d) => isTv(d.kind) && drivers.get(d.id)?.state === 'conectada');
  return tv ? drivers.get(tv.id) : null;
}

// O projetor Android não tem arte dos apps; pega emprestada a arte oficial que o Fire entrega.
const iconByTitle = new Map();
async function withIcons(apps) {
  if (!iconByTitle.size) {
    const fire = config.devices.find((d) => d.kind === 'fire' && drivers.get(d.id)?.state === 'conectada');
    if (fire) await drivers.get(fire.id).run('apps').then(rememberIcons).catch(() => {});
  }
  return apps.map((a) => ({ ...a, icon: a.icon ?? iconByTitle.get(a.title) }));
}
function rememberIcons(apps) {
  for (const a of apps ?? []) if (a.icon) iconByTitle.set(a.title, a.icon);
  return apps;
}

// Toque que demorou para chegar fica no diário (journalctl --user -u controle), uma linha
// por aparelho a cada 30 s no máximo: é o rastro para saber de onde vem a demora.
const ACOES_DE_TECLA = new Set(['power', 'volumeUp', 'volumeDown', 'mute', 'channelUp', 'channelDown', 'enter', 'screenOff']);
const DEMORA_MS = 700;
const ultimaDemora = new Map();
function anotarDemora(device, tecla, ms) {
  if (ms < DEMORA_MS) return;
  const agora = Date.now();
  if (agora - (ultimaDemora.get(device.id) ?? 0) < 30_000) return;
  ultimaDemora.set(device.id, agora);
  console.log(`[${device.name}] o toque "${tecla}" levou ${ms} ms para chegar`);
}

async function handle(msg) {
  switch (msg.op) {
    case 'discover': {
      const found = await runDiscovery();
      return found.map((f) => ({ ip: f.ip, kind: f.kind, name: f.name, model: f.model }));
    }
    case 'add': {
      const kind = String(msg.kind);
      const ip = String(msg.ip ?? '').trim();
      if (!SUPPORTED.has(kind)) throw new Error('Por enquanto: TV LG, TV Samsung, Fire Stick ou Android com ADB.');
      if (!ipPrivado(ip)) throw new Error('IP inválido (precisa ser da rede de casa, ex.: 192.168.x.x)');
      if (config.devices.some((d) => d.ip === ip && d.kind === kind)) throw new Error('Esse aparelho já está na lista');
      const device = { id: `${kind}-${ip.replace(/\./g, '')}`, kind, name: KIND_NAME[kind], ip };
      config.devices.push(device);
      persist();
      makeDriver(device);
      broadcastDevices();
      return deviceView(device);
    }
    case 'rename': {
      const device = config.devices.find((d) => d.id === msg.device);
      if (!device) throw new Error('Aparelho não encontrado');
      device.name = String(msg.name ?? '').trim().slice(0, 30) || device.name;
      persist();
      broadcastDevices();
      return;
    }
    case 'option': {
      // Ajustes por aparelho. Hoje: como a Samsung recebe o "voltar".
      const device = config.devices.find((d) => d.id === msg.device);
      if (!device) throw new Error('Aparelho não encontrado');
      if (msg.key !== 'backMode' || !['click', 'press'].includes(msg.value)) throw new Error('Ajuste inválido');
      device.backMode = msg.value;
      persist();
      broadcastDevices();
      return;
    }
    case 'remove': {
      const i = config.devices.findIndex((d) => d.id === msg.device);
      if (i < 0) throw new Error('Aparelho não encontrado');
      drivers.get(msg.device)?.stop();
      drivers.delete(msg.device);
      config.devices.splice(i, 1);
      persist();
      broadcastDevices();
      return;
    }
    case 'reconnect': {
      const drv = drivers.get(msg.device);
      if (!drv) throw new Error('Aparelho não encontrado');
      clearTimeout(drv.retry);
      return drv.connect();
    }
    // O celular confere se a conexão está viva (ao voltar para a tela, por exemplo).
    case 'ping': return 'pong';
    case 'aquecer': {
      // Acorda o aparelho (e a TV, que recebe o volume do Fire) antes do primeiro toque.
      // Responde na hora: o celular usa a resposta também para saber que a conexão está viva.
      const device = config.devices.find((d) => d.id === msg.device);
      const alvos = [device && drivers.get(device.id), device?.kind === 'fire' ? volumeTarget(device, { key: 'mute' }) : null];
      for (const drv of alvos) Promise.resolve().then(() => drv?.aquecer?.()).catch(() => {});
      return null;
    }
    default: {
      const device = config.devices.find((d) => d.id === msg.device);
      const drv = device && drivers.get(device.id);
      if (!drv) throw new Error('Aparelho não encontrado');
      const inicio = Date.now();
      const tv = volumeTarget(device, msg.args);
      const data = tv
        ? await tv.run(msg.args.key === 'mute' ? 'mute' : msg.args.key)
        : await drv.run(String(msg.action), msg.args ?? {});
      if (msg.action === 'key' || ACOES_DE_TECLA.has(msg.action)) anotarDemora(device, msg.args?.key ?? msg.action, Date.now() - inicio);
      if (msg.action === 'apps' && device.kind === 'fire') return rememberIcons(data);
      if (msg.action === 'apps' && device.kind === 'android') return withIcons(data);
      return data;
    }
  }
}

/** Pedidos sobre os próprios celulares pareados. */
function seguranca(msg, ws) {
  switch (msg.op) {
    case 'sessoes': return portaria.lista().map((s) => ({ ...s, atual: s.id === ws.sessao }));
    case 'codigo': return portaria.novoCodigo();
    case 'revogar': {
      if (!derrubar(String(msg.sessao ?? ''))) throw new Error('Celular não encontrado');
      return;
    }
    default: return undefined;
  }
}
const OPS_SEGURANCA = new Set(['sessoes', 'codigo', 'revogar']);

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'devices', devices: config.devices.map(deviceView) }));
  // Freio: segurar uma tecla manda ~10 por segundo; mais de 40 é abuso.
  let janela = 0, contagem = 0;
  ws.on('message', async (raw) => {
    const agora = Date.now();
    if (agora - janela > 1000) { janela = agora; contagem = 0; }
    if (++contagem > 40) return;
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    // Celular removido enquanto estava conectado não manda mais nada.
    if (!portaria.sessoes.some((s) => s.id === ws.sessao)) { ws.close(4401, 'removido'); return; }
    try {
      const data = OPS_SEGURANCA.has(msg.op) ? seguranca(msg, ws) : await handle(msg);
      if (msg.id) ws.send(JSON.stringify({ type: 'reply', id: msg.id, ok: true, data: data ?? null }));
    } catch (e) {
      if (msg.id) ws.send(JSON.stringify({ type: 'reply', id: msg.id, ok: false, error: e.message }));
    }
  });
});

// ---- partida ----
for (const device of config.devices) if (SUPPORTED.has(device.kind)) makeDriver(device);

let stopMdns = () => {};
porta.listen(PORT, '0.0.0.0', () => {
  console.log(`Controle no ar: ${ipsDaRede().map((ip) => `https://${ip}:${PORT}`).join('  ')}`);
  if (MDNS_NAME) {
    const mdns = startMdns(MDNS_NAME);
    console.log(`Também em: https://${mdns.name}:${PORT}`);
    stopMdns = mdns.stop;
  }
  console.log(`Celular novo: abra http://${MDNS_NAME ? `${MDNS_NAME}.local` : ipsDaRede()[0]}:${PORT} para instalar o certificado`);
  abrirPortasCurtas().then((ok) => { if (ok && MDNS_NAME) console.log(`Endereço curto no ar: https://${MDNS_NAME}.local`); });
  console.log('e rode "npm run parear" aqui no computador para pegar o código.');
  console.log(`Impressão digital do certificado: ${certs.impressao}`);
  console.log(`Celulares pareados: ${portaria.sessoes.length}. Aparelhos salvos em ${CONFIG_FILE}; adb: ${ADB}`);
  runDiscovery().catch(() => {});
});

// IP do computador mudou ou o certificado está para vencer: refaz sem reiniciar.
setInterval(() => {
  try {
    const novo = prepararCertificados(join(PASTA, 'https'), nomes());
    if (novo.renovado) {
      certs = novo;
      httpsServer.setSecureContext({ key: novo.key, cert: novo.cert, minVersion: 'TLSv1.2' });
      console.log('Certificado do HTTPS refeito (IP novo ou perto de vencer).');
    }
  } catch (e) { console.error('Não consegui refazer o certificado:', e.message); }
}, 5 * 60_000);

// Procura de novo a cada 30 s: acha a TV quando ela é ligada e segue quem trocou de IP.
setInterval(() => { runDiscovery().catch(() => {}); }, 30_000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const d of drivers.values()) d.stop();
    stopMdns();
    porta.close();
    for (const s of extras) s.close();
    process.exit(0);
  });
}
