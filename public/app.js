// Controle no celular: fala com a ponte do PC por WebSocket.
const $ = (sel, root = document) => root.querySelector(sel);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
};
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

// ---------- conexão com a ponte ----------
// O celular derruba a conexão quando a tela apaga ou o app vai para o fundo, e às vezes
// nem avisa: a conexão parece aberta, mas está morta. Por isso, ao voltar para a tela,
// o controle confere na hora se ela responde e, se não, abre outra sem esperar.
let ws = null;
let seq = 0;
const waiting = new Map();
const pendentes = []; // toques feitos enquanto a conexão voltava
let devices = [];
let selectedId = store.get('controle.aparelho');
let tentativas = 0;
let religar = null;
let avisoSemConexao = null;
const PENDENTE_MS = 4000; // toque guardado por mais que isso não vale mais

function connect() {
  clearTimeout(religar);
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = sock;
  // Conexão que não abre em 4 s (Wi-Fi do celular ainda voltando): tenta outra.
  const prazo = setTimeout(() => { if (ws === sock && sock.readyState === WebSocket.CONNECTING) trocarSocket(); }, 4000);
  sock.onopen = () => {
    clearTimeout(prazo);
    tentativas = 0;
    clearTimeout(avisoSemConexao);
    $('#conn').hidden = true;
    esvaziarPendentes();
    aquecer();
  };
  sock.onclose = async (ev) => {
    clearTimeout(prazo);
    if (ws !== sock) return; // já foi trocada por outra
    ws = null;
    falharEsperas();
    // Recusado ou removido: volta para a tela de parear em vez de insistir.
    if (ev.code === 4401 || (await estadoSessao()) === 'nao') { mostrarPareamento(ev.code === 4401 ? 'Este celular foi removido. Peça um código novo.' : ''); return; }
    // O aviso só aparece se a volta demorar; a primeira tentativa é quase imediata.
    clearTimeout(avisoSemConexao);
    avisoSemConexao = setTimeout(() => { if (!ws || ws.readyState !== WebSocket.OPEN) $('#conn').hidden = false; }, 1200);
    religar = setTimeout(connect, [150, 700, 1500][tentativas++] ?? 3000);
  };
  sock.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'devices') { devices = msg.devices; render(); }
    if (msg.type === 'reply') {
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      msg.ok ? w.resolve(msg.data) : w.reject(new Error(msg.error));
    }
  };
}

function falharEsperas() {
  for (const w of waiting.values()) w.reject(new Error('Sem conexão com o computador'));
  waiting.clear();
}

/** Larga a conexão velha (talvez morta) sem esperar ela fechar e abre outra. */
function trocarSocket() {
  const velho = ws;
  ws = null;
  if (velho) {
    velho.onopen = velho.onclose = velho.onmessage = null;
    try { velho.close(); } catch {}
  }
  falharEsperas();
  connect();
}

let conferindo = false;
/** Chamado quando o celular volta para a tela: confere em 1,5 s se a conexão responde. */
async function garantirConexao() {
  if (document.body.classList.contains('sem-par')) return;
  if (!ws) { connect(); return; }
  if (ws.readyState === WebSocket.CONNECTING) return;
  if (ws.readyState !== WebSocket.OPEN) { trocarSocket(); return; }
  if (conferindo) return;
  // Enquanto confere, os toques esperam aqui em vez de irem para uma conexão talvez morta.
  conferindo = true;
  let viva = false;
  try { await enviar({ op: 'ping' }, 1200); viva = true; } catch { /* abaixo */ }
  conferindo = false;
  if (viva) esvaziarPendentes(); else trocarSocket();
}

/** Pede à ponte para acordar o aparelho escolhido antes do toque. */
function aquecer() {
  const d = selected();
  if (!d || !ws || ws.readyState !== WebSocket.OPEN) return;
  call({ op: 'aquecer', device: d.id }, { quiet: true, prazo: 3000 }).catch((e) => { if (e.message === 'Sem resposta') trocarSocket(); });
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { garantirConexao(); aquecer(); } });
window.addEventListener('pageshow', garantirConexao);
window.addEventListener('online', garantirConexao);
window.addEventListener('focus', garantirConexao);
// Enquanto o controle está na tela, mantém o aparelho acordado e a conexão conferida.
setInterval(() => { if (document.visibilityState === 'visible') aquecer(); }, 20_000);

function enviar(payload, prazo) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, ...payload }));
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    setTimeout(() => { if (waiting.delete(id)) reject(new Error('Sem resposta')); }, prazo);
  });
}

/** Toque feito com a conexão caída: espera ela voltar (até 4 s) em vez de se perder. */
function guardarParaDepois(payload) {
  garantirConexao();
  return new Promise((resolve, reject) => {
    if (pendentes.length >= 6) pendentes.shift().reject(new Error('Sem conexão com o computador'));
    const p = { payload, resolve, reject };
    pendentes.push(p);
    setTimeout(() => {
      const i = pendentes.indexOf(p);
      if (i >= 0) { pendentes.splice(i, 1); reject(new Error('Sem conexão com o computador')); }
    }, PENDENTE_MS);
  });
}
function esvaziarPendentes() {
  for (const p of pendentes.splice(0)) enviar(p.payload, 12000).then(p.resolve, p.reject);
}

function call(payload, { quiet = false, prazo = 12000, guardar = false } = {}) {
  let pedido;
  if (guardar && conferindo) pedido = guardarParaDepois(payload);
  else if (ws && ws.readyState === WebSocket.OPEN) pedido = enviar(payload, prazo);
  else if (guardar) pedido = guardarParaDepois(payload);
  else {
    if (!quiet) toast('Sem conexão com o computador');
    return Promise.reject(new Error('offline'));
  }
  return pedido.catch((e) => { if (!quiet && e.message !== 'offline') toast(e.message); throw e; });
}

const run = (device, action, args) => call({ device, action, args }).catch(() => {});

// ---------- pareamento (só celular com código mexe na TV) ----------
async function estadoSessao() {
  try {
    const r = await fetch('/api/sessao', { cache: 'no-store', credentials: 'same-origin' });
    return (await r.json()).pareado ? 'sim' : 'nao';
  } catch { return 'erro'; }
}

function palpiteNome() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Celular Android' : 'Tablet Android';
  return 'Computador';
}

function mostrarPareamento(motivo = '') {
  closeSheet();
  document.body.classList.add('sem-par');
  $('#conn').hidden = true;
  $('#tabs').replaceChildren();
  renderedKey = '';
  const codigo = h('input', { class: 'pair__code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', placeholder: '000 000', 'aria-label': 'Código de 6 dígitos', required: true });
  const nome = h('input', { class: 'pair__input', value: palpiteNome(), maxlength: '40', 'aria-label': 'Nome deste celular' });
  const aviso = h('p', { class: 'pair__err', role: 'alert' }, motivo);
  const botao = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Parear');
  const enviar = async () => {
    aviso.textContent = '';
    botao.disabled = true;
    try {
      const r = await fetch('/api/parear', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codigo: codigo.value, nome: nome.value }),
      });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(dados.erro || 'Não deu certo.');
      document.body.classList.remove('sem-par');
      $('#stage').replaceChildren();
      toast('Celular pareado');
      connect();
    } catch (e) {
      aviso.textContent = e.message === 'Failed to fetch' ? 'Sem conexão com o computador.' : e.message;
      codigo.select();
    } finally { botao.disabled = false; }
  };
  $('#stage').replaceChildren(h('form', { class: 'pair', onsubmit: (e) => { e.preventDefault(); enviar(); } },
    h('h1', { class: 'pair__title' }, 'Parear este celular'),
    h('p', { class: 'pair__text' }, 'Para ninguém de fora mexer na sua TV, cada celular entra uma vez com um código.'),
    h('label', { class: 'pair__label' }, 'Código', codigo),
    h('label', { class: 'pair__label' }, 'Nome deste celular', nome),
    botao,
    aviso,
    h('details', { class: 'help' }, h('summary', {}, 'Onde pego o código?'),
      h('ol', {},
        h('li', {}, 'Em outro celular já pareado: toque na engrenagem → “Parear outro celular”.'),
        h('li', {}, 'Ou no computador onde a ponte roda, na pasta do Controle: npm run parear')))));
  setTimeout(() => codigo.focus(), 50);
}

// ---------- utilidades ----------
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), 2600);
}
const buzz = (ms = 12) => { try { navigator.vibrate?.(ms); } catch {} };

const selected = () => devices.find((d) => d.id === selectedId) ?? devices[0];
const isTv = (d) => d && (d.kind === 'lg' || d.kind === 'netcast' || d.kind === 'samsung');
const lgDevice = () => devices.find(isTv);
const KIND_LABEL = { lg: 'TV LG', netcast: 'TV LG (2012–2013)', samsung: 'TV Samsung', fire: 'Fire Stick', android: 'Projetor Android' };
const usesFireApps = (d) => d.kind === 'fire' || d.kind === 'android';

const STATE_TEXT = {
  conectada: 'Conectado',
  conectando: 'Conectando…',
  'aguardando-permissao': 'Aceite o aviso na TV',
  'precisa-pin': 'Falta parear com PIN',
  recusada: 'A TV recusou',
  desconectada: 'Desconectado',
};

// ---------- desenho ----------
let renderedKey = '';
const devicesListeners = new Set();

function render() {
  renderMain();
  for (const f of devicesListeners) f();
}

function renderMain() {
  const cur = selected();
  if (cur) selectedId = cur.id;

  const tabs = $('#tabs');
  tabs.replaceChildren(...devices.map((d) => h('button', {
    class: 'tab', role: 'tab', 'aria-selected': String(d.id === selectedId),
    onclick: () => { selectedId = d.id; store.set('controle.aparelho', d.id); buzz(); render(); aquecer(); },
  }, h('span', { class: `dot dot--${d.state}` }), d.name)));

  const stage = $('#stage');
  if (!cur) {
    renderedKey = '';
    stage.replaceChildren(h('div', { class: 'notice' },
      h('b', {}, 'Nenhum aparelho ainda. '),
      'Ligue a TV e os aparelhos e toque em procurar.',
      h('div', { class: 'notice__actions' },
        h('button', { class: 'btn btn--primary btn--sm', onclick: () => openSettings(true) }, 'Procurar aparelhos'))));
    return;
  }

  // Só redesenha o controle quando muda de aparelho; status atualiza no lugar.
  const key = `${cur.id}`;
  if (renderedKey !== key) {
    renderedKey = key;
    const tpl = $(isTv(cur) ? '#tpl-lg' : '#tpl-fire').content.cloneNode(true);
    stage.replaceChildren(h('div', { id: 'notice-slot' }), tpl);
    bindRemote($('.remote', stage), cur);
    appsLoadedFor = null;
  }
  updateStatus(cur);
}

function updateStatus(cur) {
  const slot = $('#notice-slot');
  const remote = $('.remote');
  if (!slot || !remote) return;
  slot.replaceChildren(...(noticeFor(cur) ?? []));
  // TV desligada que liga pela rede: o controle fica ativo para o botão de ligar.
  const wakes = (cur.kind === 'lg' || cur.kind === 'samsung') && cur.state === 'desconectada';
  remote.classList.toggle('remote--offline', cur.state !== 'conectada' && !wakes);

  const vol = $('[data-vol]', remote);
  if (vol) vol.textContent = cur.volume ? (cur.volume.muted ? 'mudo' : cur.volume.level) : '';

  const lg = lgDevice();
  const note = $('[data-vol-note]', remote);
  if (note) note.textContent = cur.kind === 'fire' && lg?.state === 'conectada' ? `Volume e mudo vão para a ${lg.name}` : '';
  // O projetor tem entradas próprias (HDMI/AV); no Fire o botão troca a entrada da TV LG.
  for (const el of remote.querySelectorAll('[data-needs="lg"]')) el.hidden = cur.kind !== 'android' && !lg;
  // Pelo canal do PIN o Fire não tem essas teclas; a TV antiga não recebe texto.
  for (const el of remote.querySelectorAll('[data-adb]')) el.hidden = cur.kind === 'fire' && cur.mode === 'pin';
  for (const el of remote.querySelectorAll('[data-webos]')) el.hidden = cur.kind === 'netcast';
  for (const el of remote.querySelectorAll('[data-action="screenOff"]')) el.hidden = cur.kind === 'samsung';
  // Fileira sem nenhum botão visível (ex.: Fire pelo PIN, sem guia, busca e legendas) some.
  for (const row of remote.querySelectorAll('.row')) row.hidden = ![...row.children].some((b) => !b.hidden);

  if (usesFireApps(cur) && cur.state === 'conectada' && appsLoadedFor !== cur.id) loadFireApps(cur);
}

function noticeFor(d) {
  const retry = h('button', { class: 'btn btn--sm', onclick: () => call({ op: 'reconnect', device: d.id }).catch(() => {}) }, 'Tentar de novo');
  if (d.state === 'conectada' || d.state === 'conectando') return null;
  if (d.kind === 'netcast') {
    if (d.state === 'precisa-pin') return [pairBox(d)];
    return [h('div', { class: 'notice' },
      h('b', {}, 'TV desligada ou fora da rede. '), 'Este modelo não liga pela rede: ligue no botão da TV ou pelo Fire.',
      h('div', { class: 'notice__actions' }, retry))];
  }
  if (d.kind === 'samsung') {
    if (d.state === 'aguardando-permissao') {
      return [h('div', { class: 'notice' }, h('b', {}, 'Olhe a TV: '), 'ela pergunta se permite o “Controle”. Escolha ', h('b', {}, 'Permitir'), '. É só na primeira vez.')];
    }
    if (d.state === 'recusada') {
      return [h('div', { class: 'notice notice--bad' }, h('b', {}, 'A TV recusou o Controle. '),
        'Na TV: Configurações → Geral → Gerenciador de dispositivos externos → Gerenciador de conexão de dispositivos → Lista de dispositivos. Apague o “Controle” de lá e toque em tentar de novo.',
        h('div', { class: 'notice__actions' }, retry))];
    }
    return [h('div', { class: 'notice' },
      h('b', {}, 'TV desligada ou fora da rede. '), d.detail ? `${d.detail} ` : null, 'O botão vermelho tenta ligar pela rede.',
      h('div', { class: 'notice__actions' }, retry))];
  }
  if (d.kind === 'lg') {
    if (d.state === 'aguardando-permissao') {
      return [h('div', { class: 'notice' }, h('b', {}, 'Olhe a TV: '), 'apareceu um aviso pedindo permissão. Aceite com o controle da TV (ou no botão dela). É só na primeira vez.')];
    }
    return [h('div', { class: 'notice' },
      h('b', {}, 'TV desligada ou fora do Wi-Fi. '), 'O botão vermelho tenta ligar pela rede.',
      h('div', { class: 'notice__actions' }, retry))];
  }
  if (d.state === 'aguardando-permissao') {
    return [h('div', { class: 'notice' }, h('b', {}, 'Olhe a TV: '), 'o Fire pergunta se permite a depuração. Marque ', h('b', {}, '“Sempre permitir deste computador”'), ' e toque em OK.')];
  }
  if (d.state === 'precisa-pin') return [pairBox(d)];
  if (d.kind === 'android') {
    return [h('div', { class: 'notice notice--bad' }, h('b', {}, 'Projetor fora da rede. '),
      'Ligue no botão do projetor; quando ele entrar no Wi-Fi, o controle volta sozinho. ', d.ip,
      h('div', { class: 'notice__actions' }, retry))];
  }
  return [h('div', { class: 'notice notice--bad' }, h('b', {}, 'Fire Stick fora da rede. '), d.ip, h('div', { class: 'notice__actions' }, retry))];
}

function pairBox(d) {
  const pin = h('input', { inputmode: 'numeric', maxlength: '8', placeholder: 'PIN da TV', 'aria-label': 'PIN que apareceu na TV', style: { width: '120px' } });
  const step2 = h('div', { class: 'notice__actions add', hidden: true }, pin,
    h('button', { class: 'btn btn--primary btn--sm', style: { height: '44px' }, onclick: () => {
      call({ device: d.id, action: 'pairVerify', args: { pin: pin.value } }).then(() => toast('Pareado!')).catch(() => {});
    } }, 'Confirmar'));
  const start = h('button', { class: 'btn btn--primary btn--sm', onclick: async () => {
    start.textContent = 'Pedindo PIN…';
    try {
      await call({ device: d.id, action: 'pairStart' });
      step2.hidden = false; start.textContent = 'Mostrar outro PIN'; pin.focus();
    } catch { start.textContent = 'Mostrar PIN na TV'; }
  } }, 'Mostrar PIN na TV');
  pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') step2.querySelector('button').click(); });
  return h('div', { class: 'notice' },
    h('b', {}, `Parear com ${d.kind === 'fire' ? 'o Fire' : 'a TV'} (uma vez só): `), 'toque no botão, veja o número que aparece na TV e digite aqui.',
    h('div', { class: 'notice__actions' }, start), step2);
}

// ---------- aviso do botão apertado ----------
// Uma etiqueta no alto da tela diz o que foi apertado ("↑ Cima") e se chegou ao aparelho:
// ✓ chegou, ✗ não chegou, e um aviso quando o toque está esperando a conexão voltar.
const NOMES = {
  up: 'Cima', UP: 'Cima', down: 'Baixo', DOWN: 'Baixo', left: 'Esquerda', LEFT: 'Esquerda', right: 'Direita', RIGHT: 'Direita',
  select: 'OK', ENTER: 'OK', enter: 'OK', back: 'Voltar', BACK: 'Voltar', home: 'Início', HOME: 'Início', menu: 'Menu', EXIT: 'Sair',
  power: 'Liga/desliga', playPause: 'Play/pausa', PLAY: 'Play', PAUSE: 'Pausa', rewind: 'Retroceder', REWIND: 'Retroceder',
  fastForward: 'Avançar', FASTFORWARD: 'Avançar', volumeUp: 'Volume +', volumeDown: 'Volume −', mute: 'Mudo',
  channelUp: 'Canal +', channelDown: 'Canal −', screenOff: 'Apagar a tela', settings: 'Configurações', QMENU: 'Ajustes rápidos',
  guide: 'Guia', GUIDE: 'Guia', search: 'Buscar', captions: 'Legendas', INFO: 'Informações',
  RED: 'Vermelho', GREEN: 'Verde', YELLOW: 'Amarelo', BLUE: 'Azul', DASH: '–', LIST: 'Lista',
};
const SETA = { Cima: '↑', Baixo: '↓', Esquerda: '←', Direita: '→' };
const apertou = { timer: null, nome: '', vezes: 0, quando: 0, seq: 0 };

function nomeDoBotao(btn, long) {
  if (long && btn.dataset.longKey === 'home') return 'Menu rápido';
  const k = btn.dataset.key ?? btn.dataset.action;
  return NOMES[k] ?? (/^\d$/.test(k ?? '') ? k : (btn.getAttribute('aria-label') ?? k ?? '').replace(/\s*\(.*\)$/, ''));
}

function mostrarApertou(nome) {
  const el = $('#apertou');
  const agora = Date.now();
  apertou.vezes = nome === apertou.nome && agora - apertou.quando < 1200 ? apertou.vezes + 1 : 1;
  apertou.nome = nome;
  apertou.quando = agora;
  const meu = ++apertou.seq;
  $('.apertou__txt', el).textContent = `${SETA[nome] ? `${SETA[nome]}  ` : ''}${nome}${apertou.vezes > 1 ? `  ×${apertou.vezes}` : ''}`;
  el.dataset.estado = 'indo';
  el.classList.add('is-on');
  const esconder = (ms) => { clearTimeout(apertou.timer); apertou.timer = setTimeout(() => el.classList.remove('is-on'), ms); };
  esconder(5000); // se nunca vier resposta
  const vale = () => meu === apertou.seq;
  return {
    esperando() { if (vale()) el.dataset.estado = 'esperando'; },
    chegou(r) { if (vale()) { el.dataset.estado = r?.pulada ? 'pulada' : 'ok'; esconder(900); } },
    falhou() { if (vale()) { el.dataset.estado = 'erro'; esconder(1800); } },
  };
}

// ---------- botões ----------
function bindRemote(root, dev) {
  const send = (btn, long = false) => {
    const d = devices.find((x) => x.id === dev.id) ?? dev;
    const payload = btn.dataset.key
      ? { device: d.id, action: 'key', args: { key: btn.dataset.key, long } }
      : btn.dataset.action ? { device: d.id, action: btn.dataset.action } : null;
    if (!payload) return;
    const marca = mostrarApertou(nomeDoBotao(btn, long));
    if (!ws || ws.readyState !== WebSocket.OPEN) marca.esperando();
    call(payload, { guardar: true }).then(marca.chegou, marca.falhou);
  };

  for (const btn of root.querySelectorAll('[data-key], [data-action]')) {
    let repeatTimer = null;
    let longTimer = null;
    let longFired = false;
    const stop = () => {
      clearTimeout(repeatTimer); clearInterval(repeatTimer); clearTimeout(longTimer);
      repeatTimer = longTimer = null;
      btn.classList.remove('is-down');
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId);
      btn.classList.add('is-down');
      buzz();
      if (btn.dataset.longKey) {
        longFired = false;
        longTimer = setTimeout(() => { longFired = true; buzz(30); send(btn, true); }, 550);
        return;
      }
      send(btn);
      if (btn.hasAttribute('data-repeat')) {
        const every = dev.kind === 'fire' ? 160 : 120;
        repeatTimer = setTimeout(() => { repeatTimer = setInterval(() => send(btn), every); }, 420);
      }
    });
    btn.addEventListener('pointerup', () => {
      if (btn.dataset.longKey && longTimer && !longFired) send(btn);
      stop();
    });
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('lostpointercapture', stop);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  for (const btn of root.querySelectorAll('[data-sheet]')) {
    btn.addEventListener('click', () => { buzz(); openSheet(btn.dataset.sheet, dev); });
  }
}

let appsLoadedFor = null;
let fireApps = [];

// Os apps mais abertos neste celular vão para a fila de atalhos do controle.
const USO_APPS = 'controle.usoApps';
const usoApps = () => { try { return JSON.parse(store.get(USO_APPS) || '{}'); } catch { return {}; } };
function contarUso(devId, appId) {
  const uso = usoApps();
  const k = `${devId}:${appId}`;
  uso[k] = (uso[k] ?? 0) + 1;
  store.set(USO_APPS, JSON.stringify(uso));
}

function appButton(dev, a, after) {
  const btn = h('button', {
    class: `app${a.icon ? ' app--icon' : ''}${/#fff|#ff[ef]/i.test(a.color ?? '') ? ' app--light' : ''}`,
    style: { '--app': a.color ?? '#3a3a42' }, 'aria-label': a.title, title: a.title,
    onclick: () => {
      buzz();
      contarUso(dev.id, a.id);
      const marca = mostrarApertou(a.title);
      call({ device: dev.id, action: 'launch', args: { id: a.id } }, { guardar: true }).then(marca.chegou, marca.falhou);
      after?.();
    },
  });
  if (a.icon) {
    const img = h('img', { src: a.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => { btn.classList.remove('app--icon'); btn.replaceChildren(a.title); });
    btn.append(img);
  } else btn.append(a.title);
  return btn;
}

function openFireApps(dev) {
  showSheet(dev.kind === 'android' ? 'Apps do projetor' : 'Apps do Fire', h('div', { class: 'apps apps--all' }, ...fireApps.map((a) => appButton(dev, a, closeSheet))));
}
async function loadFireApps(dev) {
  appsLoadedFor = dev.id;
  const box = $('[data-apps]');
  if (!box) return;
  try {
    const apps = await call({ device: dev.id, action: 'apps' }, { quiet: true });
    fireApps = apps;
    // Uma fileira só: os três mais usados neste celular e o botão de todos os apps.
    const uso = usoApps();
    const vezes = (a) => uso[`${dev.id}:${a.id}`] ?? 0;
    const atalhos = [...apps].sort((a, b) => vezes(b) - vezes(a)).slice(0, apps.length > 4 ? 3 : 4);
    const todos = h('button', { class: 'app app--todos', 'aria-label': 'Todos os apps', onclick: () => { buzz(); openFireApps(dev); } });
    todos.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-apps"/></svg><span>Todos</span>';
    box.replaceChildren(...atalhos.map((a) => appButton(dev, a)), ...(apps.length > 4 ? [todos] : []));
    box.classList.toggle('apps--icones', apps.some((a) => a.icon));
  } catch { appsLoadedFor = null; }
}

// ---------- folhas ----------
const sheet = $('#sheet');
const backdrop = $('#sheet-backdrop');
let sheetCleanup = null;

function showSheet(title, body) {
  sheetCleanup?.();
  sheetCleanup = null;
  $('#sheet-title').textContent = title;
  $('#sheet-body').replaceChildren(body);
  sheet.hidden = false;
  backdrop.hidden = false;
}
function closeSheet() {
  sheetCleanup?.();
  sheetCleanup = null;
  sheet.hidden = true;
  backdrop.hidden = true;
}
backdrop.addEventListener('click', closeSheet);
for (const b of document.querySelectorAll('[data-close-sheet]')) b.addEventListener('click', closeSheet);

function openSheet(kind, dev) {
  if (kind === 'inputs') return openInputs(dev);
  if (kind === 'apps') {
    if (dev.kind === 'netcast') return run(dev.id, 'key', { key: 'APPS' });
    return openLgApps(dev);
  }
  if (kind === 'fireApps') return openFireApps(dev);
  if (kind === 'numbers') return openNumbers(dev);
  if (kind === 'keyboard') return openKeyboard(dev);
  if (kind === 'touchpad') return openTouchpad(dev);
  if (kind === 'som') return openSom(dev);
}

async function openInputs(dev) {
  const tv = dev?.kind === 'android' ? dev : lgDevice();
  if (!tv) return toast('Nenhuma TV LG cadastrada');
  if (tv.kind === 'netcast') { run(tv.id, 'key', { key: 'INPUT' }); return toast('Escolha a entrada na TV com o direcional'); }
  const list = h('div', { class: 'list' }, h('p', { class: 'empty' }, 'Perguntando à TV…'));
  showSheet(tv.kind === 'android' ? 'Entradas do projetor' : 'Entradas da TV', list);
  try {
    const inputs = await call({ device: tv.id, action: 'inputs' });
    const where = tv.kind === 'android' ? 'Projetor' : 'TV';
    list.replaceChildren(...inputs.map((i) => h('button', {
      class: `list__item${i.connected === false ? ' list__item--off' : ''}`,
      onclick: () => { buzz(); run(tv.id, 'setInput', { id: i.id }); closeSheet(); toast(`${where} em ${i.label}`); },
    }, h('span', {}, i.label), h('small', {}, i.connected ? 'conectado' : i.connected === false ? 'vazio' : ''))),
    tv.kind === 'android'
      ? h('button', { class: 'list__item', onclick: () => { buzz(); run(tv.id, 'key', { key: 'home' }); closeSheet(); } },
        h('span', {}, 'Android (tela inicial)'), h('small', {}, ''))
      : tv.kind === 'samsung' ? null
      : h('button', { class: 'list__item', onclick: () => { buzz(); run(tv.id, 'launch', { id: 'com.webos.app.livetv' }); closeSheet(); } },
        h('span', {}, 'TV ao vivo (antena)'), h('small', {}, '')));
    if (!inputs.length) list.prepend(h('p', { class: 'empty' }, 'A TV não listou entradas.'));
  } catch (e) {
    list.replaceChildren(h('p', { class: 'empty' }, `Não deu: ${e.message}`));
  }
}

async function openLgApps(dev) {
  const grid = h('div', { class: 'grid-apps' }, h('p', { class: 'empty' }, 'Carregando apps…'));
  showSheet('Apps da TV', grid);
  try {
    const apps = await call({ device: dev.id, action: 'apps' });
    grid.replaceChildren(...apps.map((a) => h('button', {
      class: 'list__item', onclick: () => { buzz(); run(dev.id, 'launch', { id: a.id }); closeSheet(); },
    }, a.title)));
  } catch (e) {
    grid.replaceChildren(h('p', { class: 'empty' }, `Não deu: ${e.message}`));
  }
}

function openNumbers(dev) {
  const key = (k, label = k) => h('button', { class: 'key', onclick: () => {
    buzz();
    const marca = mostrarApertou(label);
    call({ device: dev.id, action: 'key', args: { key: k } }, { guardar: true }).then(marca.chegou, marca.falhou);
  } }, label);
  showSheet('Números', h('div', { class: 'numpad' },
    ...'123456789'.split('').map((n) => key(n)), key('DASH', '–'), key('0'), key('LIST', 'Lista')));
}

const Reconhecedor = window.SpeechRecognition || window.webkitSpeechRecognition;

function openKeyboard(dev) {
  const input = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'send', placeholder: 'Digite ou toque no microfone' });
  let last = '';
  // Fire pelo PIN e Samsung recebem o texto inteiro de uma vez; os outros, letra por letra.
  const live = dev.kind !== 'samsung' && !(dev.kind === 'fire' && (devices.find((x) => x.id === dev.id) ?? dev).mode === 'pin');
  const submit = () => {
    if (live) run(dev.id, 'enter');
    else if (input.value) {
      const marca = mostrarApertou(`“${input.value.slice(0, 24)}${input.value.length > 24 ? '…' : ''}”`);
      call({ device: dev.id, action: 'text', args: { text: input.value } }, { guardar: true }).then(marca.chegou, marca.falhou);
    }
    input.value = ''; last = '';
  };

  // Fire e projetor: mostra se o campo de texto da TV está aberto (só aí o texto entra).
  const situacao = h('p', { class: 'kbd__tv', hidden: true });
  let olhando = null;
  if (usesFireApps(dev)) {
    const olhar = async () => {
      let r;
      try { r = await call({ device: dev.id, action: 'teclado' }, { quiet: true, prazo: 4000 }); } catch { return; }
      if (!r) return;
      situacao.hidden = false;
      situacao.dataset.aberto = String(r.aberto || Boolean(r.teclas));
      if (r.teclas) {
        situacao.textContent = r.aberto ? '✓ Campo de texto aberto na TV' : 'O texto vai como teclas: funciona também no Netflix e no Disney+, com a busca aberta na TV.';
      } else if (r.aberto) {
        situacao.textContent = r.texto ? `✓ Campo aberto na TV. Lá está: “${r.texto}”` : '✓ Campo de texto aberto na TV: pode escrever.';
      } else {
        situacao.textContent = 'O campo de texto da TV está fechado. Abra a busca na TV antes. Netflix e Disney+ desenham um teclado próprio, que não recebe texto do celular por este canal: neles, use as setas.';
      }
    };
    olhar();
    olhando = setInterval(olhar, 1500);
  }

  // Ditado: o reconhecimento de voz do celular escreve no campo; ao terminar, o texto vai para a TV.
  let ouvindo = null;
  const ouvido = h('p', { class: 'kbd__ouvindo', hidden: true });
  const mic = Reconhecedor ? h('button', { class: 'mic', type: 'button', 'aria-label': 'Falar em vez de digitar' }) : null;
  if (mic) {
    mic.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-mic"/></svg>';
    mic.addEventListener('click', () => {
      buzz();
      if (ouvindo) { ouvindo.stop(); return; }
      const r = new Reconhecedor();
      r.lang = 'pt-BR';
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 1;
      let final = '';
      r.onresult = (e) => {
        let parcial = '';
        final = '';
        for (const res of e.results) { if (res.isFinal) final += res[0].transcript; else parcial += res[0].transcript; }
        ouvido.textContent = `${final}${parcial}` || 'Ouvindo…';
      };
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('O celular não deixou usar o microfone. Libere nas permissões do navegador.');
        else if (e.error === 'no-speech') toast('Não ouvi nada. Toque no microfone e fale.');
        else if (e.error !== 'aborted') toast('Não deu para ouvir agora. Tente de novo.');
      };
      r.onend = () => {
        ouvindo = null;
        mic.classList.remove('is-on');
        ouvido.hidden = true;
        const dito = final.trim();
        if (!dito) return;
        input.value = `${input.value.replace(/\s*$/, input.value ? ' ' : '')}${dito}`;
        // Letra por letra (ADB, webOS): o próprio campo manda; pelo PIN e na Samsung, vai inteiro.
        if (live) input.dispatchEvent(new Event('input'));
        else submit();
      };
      try {
        r.start();
        ouvindo = r;
        mic.classList.add('is-on');
        ouvido.hidden = false;
        ouvido.textContent = 'Ouvindo… fale o que quer escrever';
      } catch { toast('Não deu para abrir o microfone.'); }
    });
  }
  input.addEventListener('input', () => {
    if (!live) return;
    const v = input.value;
    let common = 0;
    while (common < v.length && common < last.length && v[common] === last[common]) common++;
    const removed = last.length - common;
    const added = v.slice(common);
    if (removed > 0) run(dev.id, 'backspace', { count: removed });
    if (added) run(dev.id, 'text', { text: added });
    last = v;
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });
  showSheet('Teclado', h('div', { class: 'kbd' },
    situacao,
    h('div', { class: 'kbd__campo' }, input, mic),
    ouvido,
    h('div', { class: 'kbd__row' },
      h('button', { class: 'btn', onclick: () => { run(dev.id, 'backspace', { count: 1 }); input.value = input.value.slice(0, -1); last = input.value; } }, 'Apagar'),
      h('button', { class: 'btn', onclick: () => { input.value = ''; last = ''; input.focus(); } }, 'Limpar campo'),
      h('button', { class: 'btn btn--primary', onclick: submit }, live ? 'Enter' : 'Enviar')),
    h('p', { class: 'hint' }, live ? 'Abra antes o campo de busca ou de senha na TV. Cada letra vai na hora.' : 'Abra antes o campo de busca na TV, escreva (ou fale) aqui e toque em Enviar.')));
  sheetCleanup = () => { clearInterval(olhando); ouvindo?.abort(); };
  setTimeout(() => input.focus(), 50);
}

function openTouchpad(dev) {
  const pad = h('div', { class: 'touchpad' }, 'Arraste para mover o cursor. Toque para clicar.');
  const scroll = h('div', { class: 'touchpad', style: { height: '56px', marginTop: '10px' } }, 'Arraste aqui para rolar');
  let last = null, start = null, moved = 0, pending = { dx: 0, dy: 0 }, timer = null;
  const flush = () => {
    timer = null;
    if (pending.dx || pending.dy) { run(dev.id, 'move', pending); pending = { dx: 0, dy: 0 }; }
  };
  pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); last = start = { x: e.clientX, y: e.clientY, t: Date.now() }; moved = 0; pad.classList.add('is-active'); });
  pad.addEventListener('pointermove', (e) => {
    if (!last) return;
    const dx = (e.clientX - last.x) * 1.6, dy = (e.clientY - last.y) * 1.6;
    moved += Math.abs(dx) + Math.abs(dy);
    last = { x: e.clientX, y: e.clientY };
    pending.dx += dx; pending.dy += dy;
    if (!timer) timer = setTimeout(flush, 33);
  });
  pad.addEventListener('pointerup', () => {
    pad.classList.remove('is-active');
    if (start && moved < 10 && Date.now() - start.t < 300) { buzz(); run(dev.id, 'click'); }
    last = start = null;
  });
  let sLast = null;
  scroll.addEventListener('pointerdown', (e) => { scroll.setPointerCapture(e.pointerId); sLast = e.clientX; });
  scroll.addEventListener('pointermove', (e) => {
    if (sLast == null) return;
    const d = e.clientX - sLast;
    if (Math.abs(d) > 12) { run(dev.id, 'scroll', { dy: d > 0 ? 1 : -1 }); sLast = e.clientX; }
  });
  scroll.addEventListener('pointerup', () => { sLast = null; });
  showSheet('Touchpad', h('div', {}, pad, scroll,
    h('div', { class: 'kbd__row', style: { marginTop: '10px' } },
      h('button', { class: 'btn', onclick: () => run(dev.id, 'key', { key: 'BACK' }) }, 'Voltar'),
      h('button', { class: 'btn', onclick: () => run(dev.id, 'key', { key: 'HOME' }) }, 'Início'))));
}

// ---------- compressor de som ----------
// Um fader de mesa: 0 desliga, 100 segura ao máximo. Quem comprime é um app no próprio
// aparelho; aqui só vai o número. Ao arrastar, a ponte pula direto para onde o dedo está.
const nomeNivel = (n) => (n === 0 ? 'Desligado' : n < 35 ? 'Leve' : n < 70 ? 'Médio' : 'Forte');

async function openSom(dev) {
  const agora = devices.find((x) => x.id === dev.id) ?? dev;
  if (agora.kind === 'fire' && agora.mode === 'pin') {
    showSheet('Compressor de som', h('div', { class: 'som-aviso' },
      h('p', {}, 'O compressor roda dentro do Fire, e para isso a ponte precisa da depuração ADB. Hoje o Fire está conectado só pelo PIN.'),
      h('ol', {},
        h('li', {}, 'No Fire: Configurações → Minha Fire TV → Sobre.'),
        h('li', {}, 'Clique 7 vezes no nome do aparelho.'),
        h('li', {}, 'Volte → Opções do desenvolvedor → Depuração ADB → Ativado.'),
        h('li', {}, 'Na engrenagem daqui, toque em Reconectar e aceite o aviso na TV.'))));
    return;
  }

  let nivel = 0;
  let arrastando = false;
  let instalado = true;
  const numero = h('output', { class: 'fader__num' }, '–');
  const cap = h('div', { class: 'fader__cap' });
  const cheio = h('div', { class: 'fader__cheio' });
  const trilho = h('div', { class: 'fader__trilho' }, cheio, cap);
  const fader = h('div', {
    class: 'fader', role: 'slider', tabindex: '0', 'aria-label': 'Compressor', 'aria-orientation': 'vertical',
    'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-disabled': 'true',
  }, h('div', { class: 'fader__escala', 'aria-hidden': 'true' }, ...[100, 75, 50, 25, 0].map((v) => h('span', {}, v))), trilho);
  const nome = h('b', { class: 'som__nome' }, 'Vendo o aparelho…');
  const recado = h('p', { class: 'som__recado', role: 'status' });
  const testar = h('button', { class: 'btn som__testar', disabled: true }, 'Testar');

  const desenhar = () => {
    fader.style.setProperty('--v', nivel / 100);
    fader.setAttribute('aria-valuenow', nivel);
    fader.setAttribute('aria-valuetext', `${nivel}, ${nomeNivel(nivel)}`);
    numero.textContent = nivel;
    nome.textContent = nomeNivel(nivel);
  };
  const avisar = (texto, ruim = false) => { recado.textContent = texto; recado.classList.toggle('is-ruim', ruim); };

  // Um envio por vez; o que mudar no meio vai no seguinte.
  let enviando = false;
  let falta = null;
  const mandar = async (n) => {
    falta = n;
    if (enviando) return;
    enviando = true;
    try {
      while (falta !== null) {
        const alvo = falta;
        falta = null;
        if (!instalado) avisar('Instalando o app do som no aparelho (só na primeira vez)…');
        await call({ device: dev.id, action: 'somNivel', args: { nivel: alvo } }, { quiet: true, prazo: 75_000 });
        instalado = true;
        avisar('');
      }
    } catch (e) {
      falta = null;
      avisar(e.message, true);
    } finally { enviando = false; }
  };
  const mudar = (n) => {
    n = Math.round(Math.max(0, Math.min(100, n)));
    if (n === nivel) return;
    if (n === 0 || n === 100 || (n - 50) * (nivel - 50) <= 0) buzz(8); // encostou na ponta ou passou do meio
    nivel = n;
    desenhar();
    mandar(n);
  };

  let pega = 0; // distância entre o dedo e o meio do botão, para ele não pular ao ser pego
  const doDedo = (y) => {
    const r = trilho.getBoundingClientRect();
    return (1 - (y - r.top) / r.height) * 100;
  };
  fader.addEventListener('pointerdown', (e) => {
    if (fader.getAttribute('aria-disabled') === 'true') return;
    e.preventDefault();
    fader.setPointerCapture(e.pointerId);
    fader.focus({ preventScroll: true });
    arrastando = true;
    fader.classList.add('is-down');
    const y = doDedo(e.clientY);
    pega = cap.contains(e.target) ? nivel - y : 0;
    mudar(y + pega);
  });
  fader.addEventListener('pointermove', (e) => { if (arrastando) mudar(doDedo(e.clientY) + pega); });
  const largar = () => { arrastando = false; fader.classList.remove('is-down'); };
  fader.addEventListener('pointerup', largar);
  fader.addEventListener('pointercancel', largar);
  fader.addEventListener('keydown', (e) => {
    if (fader.getAttribute('aria-disabled') === 'true') return;
    const passo = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 25, PageDown: -25, Home: -100, End: 100 }[e.key];
    if (passo) { e.preventDefault(); mudar(nivel + passo); }
  });

  let contagem = null;
  testar.addEventListener('click', async () => {
    buzz();
    testar.disabled = true;
    if (!instalado) avisar('Instalando o app do som no aparelho (só na primeira vez)…');
    try {
      const r = await call({ device: dev.id, action: 'somTeste' }, { quiet: true, prazo: 75_000 });
      instalado = true;
      let s = r.segundos;
      avisar(`Escute: o som do filme quase sumiu? Volta em ${s} s`);
      contagem = setInterval(() => {
        if (--s > 0) { avisar(`Escute: o som do filme quase sumiu? Volta em ${s} s`); return; }
        clearInterval(contagem);
        testar.disabled = false;
        avisar('Se o som sumiu e voltou, o fader funciona neste app. Se não mudou nada, este app manda o som por fora: ponha a saída de áudio do aparelho em estéreo (PCM) e teste de novo.');
      }, 1000);
    } catch (e) { avisar(e.message, true); testar.disabled = false; }
  });

  showSheet('Compressor de som', h('div', { class: 'som' },
    h('div', { class: 'som__canal' }, numero, fader),
    h('div', { class: 'som__lado' },
      nome,
      h('p', { class: 'som__texto' }, 'Quanto mais alto o fader, mais perto o diálogo e a explosão ficam um do outro.'),
      testar, recado)));
  sheetCleanup = () => clearInterval(contagem);

  try {
    const e = await call({ device: dev.id, action: 'som' }, { quiet: true });
    if (!e.serve) { nome.textContent = 'Não dá neste aparelho'; avisar(`O compressor precisa de Android 9 ou mais novo${e.sdk ? ` (este é API ${e.sdk})` : ''}.`, true); return; }
    instalado = e.instalado;
    nivel = e.nivel;
    fader.setAttribute('aria-disabled', 'false');
    testar.disabled = false;
    desenhar();
    if (!instalado) avisar('Na primeira vez, a ponte instala um app pequeno no aparelho.');
  } catch (e) { nome.textContent = 'Sem resposta'; avisar(e.message, true); }
}

// ---------- aparelhos e ajustes ----------
$('#open-settings').addEventListener('click', () => openSettings(false));

const fsBtn = $('#fullscreen');
const fsIcon = () => { fsBtn.innerHTML = `<svg viewBox="0 0 24 24"><use href="#i-${document.fullscreenElement ? 'exitfull' : 'full'}"/></svg>`; };
if (!document.documentElement.requestFullscreen) fsBtn.hidden = true;
fsBtn.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch { toast('O navegador não deixou abrir em tela cheia'); }
});
document.addEventListener('fullscreenchange', fsIcon);

function openSettings(autoSearch) {
  const list = h('div', { class: 'list' });
  const result = h('div', {});
  const drawList = () => list.replaceChildren(...(devices.length ? devices.map(deviceCard) : [h('p', { class: 'empty' }, 'Nenhum aparelho cadastrado.')]));
  const search = async () => {
    result.replaceChildren(h('p', { class: 'empty' }, 'Procurando por 3 segundos…'));
    try {
      const found = await call({ op: 'discover' });
      const tv = found.filter((f) => f.kind !== 'outro');
      result.replaceChildren(h('p', { class: 'empty' }, tv.length
        ? `Achei: ${tv.map((f) => `${f.name} (${f.ip})`).join(', ')}. Os que funcionam já entraram na lista.`
        : 'Não achei nada. A TV está ligada e no mesmo Wi-Fi?'));
    } catch { result.replaceChildren(); }
  };
  const searchBtn = h('button', { class: 'btn btn--primary', onclick: search });
  searchBtn.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-refresh"/></svg>Procurar aparelhos';
  showSheet('Aparelhos', h('div', {},
    list,
    h('p', { class: 'section-title' }, 'Achar na rede'),
    searchBtn, result,
    h('p', { class: 'section-title' }, 'Adicionar pelo IP'),
    addForm(),
    help(),
    secaoSeguranca()));
  drawList();
  devicesListeners.add(drawList);
  sheetCleanup = () => devicesListeners.delete(drawList);
  if (autoSearch) search();
}

function deviceCard(d) {
  return h('div', { class: 'dev' },
    h('div', { class: 'dev__top' }, h('span', { class: `dot dot--${d.state}` }), h('span', { class: 'dev__name' }, d.name)),
    h('div', { class: 'dev__meta' }, `${KIND_LABEL[d.kind] ?? d.kind} · ${d.ip}${d.model ? ` · ${d.model}` : ''} · ${STATE_TEXT[d.state] ?? d.state}`),
    h('div', { class: 'dev__actions' },
      h('button', { class: 'btn btn--sm', onclick: () => call({ op: 'reconnect', device: d.id }).catch(() => {}) }, 'Reconectar'),
      h('button', { class: 'btn btn--sm', onclick: () => {
        const name = prompt('Nome do aparelho', d.name);
        if (name) call({ op: 'rename', device: d.id, name }).catch(() => {});
      } }, 'Renomear'),
      d.kind === 'samsung' ? h('button', { class: 'btn btn--sm', onclick: () => {
        const next = d.backMode === 'click' ? 'press' : 'click';
        call({ op: 'option', device: d.id, key: 'backMode', value: next })
          .then(() => toast(next === 'click' ? 'Voltar: modo 2 (clique)' : 'Voltar: modo 1 (padrão, apertar e soltar)')).catch(() => {});
      } }, `Voltar: modo ${d.backMode === 'click' ? 2 : 1}`) : null,
      h('button', { class: 'btn btn--sm btn--danger', onclick: () => {
        if (confirm(`Tirar “${d.name}” da lista? Dá para achar de novo depois.`)) call({ op: 'remove', device: d.id }).catch(() => {});
      } }, 'Tirar')));
}

function addForm() {
  const kind = h('select', { 'aria-label': 'Tipo' },
    h('option', { value: 'lg' }, 'TV LG (webOS)'), h('option', { value: 'netcast' }, 'TV LG 2012–2013'), h('option', { value: 'samsung' }, 'TV Samsung (2016+)'), h('option', { value: 'fire' }, 'Fire Stick'), h('option', { value: 'android' }, 'Android (projetor/TV box)'));
  const ip = h('input', { inputmode: 'decimal', placeholder: '192.168.15.20', 'aria-label': 'IP' });
  return h('div', { class: 'add' }, kind, ip, h('button', { class: 'btn btn--sm', style: { height: '44px' }, onclick: () => {
    call({ op: 'add', kind: kind.value, ip: ip.value }).then(() => { toast('Adicionado'); ip.value = ''; }).catch(() => {});
  } }, 'Adicionar'));
}

const quando = (t) => {
  const min = Math.round((Date.now() - t) / 60_000);
  if (min < 60) return 'agora há pouco';
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} dias`;
};

function secaoSeguranca() {
  const lista = h('div', { class: 'list' });
  const caixaCodigo = h('div', {});
  const desenhar = async () => {
    let sessoes;
    try { sessoes = await call({ op: 'sessoes' }, { quiet: true }); } catch { return; }
    sessoes.sort((a, b) => Number(b.atual) - Number(a.atual) || b.vista - a.vista);
    lista.replaceChildren(...sessoes.map((s) => h('div', { class: 'dev' },
      h('div', { class: 'dev__top' }, h('span', { class: 'dev__name' }, s.nome), s.atual ? h('span', { class: 'tag' }, 'este') : null),
      h('div', { class: 'dev__meta' }, `Pareado em ${new Date(s.criada).toLocaleDateString('pt-BR')} · usado ${s.atual ? 'agora' : quando(s.vista)}`),
      h('div', { class: 'dev__actions' }, h('button', { class: 'btn btn--sm btn--danger', onclick: async () => {
        if (s.atual) {
          if (!confirm('Tirar este celular? Para voltar, vai precisar de um código novo.')) return;
          await fetch('/api/sair', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
          try { ws?.close(); } catch {}
          mostrarPareamento();
          return;
        }
        if (!confirm(`Tirar “${s.nome}”? Ele perde o acesso na hora.`)) return;
        call({ op: 'revogar', sessao: s.id }).then(() => { toast('Removido'); desenhar(); }).catch(() => {});
      } }, s.atual ? 'Sair deste celular' : 'Tirar')))));
  };
  const gerar = async () => {
    let r;
    try { r = await call({ op: 'codigo' }); } catch { return; }
    caixaCodigo.replaceChildren(
      h('div', { class: 'pair-code', 'aria-label': `Código ${r.codigo.split('').join(' ')}` }, `${r.codigo.slice(0, 3)} ${r.codigo.slice(3)}`),
      h('p', { class: 'empty' }, 'Digite no outro celular. Vale 10 minutos e serve uma vez só.'));
  };
  desenhar();
  return h('div', {},
    h('p', { class: 'section-title' }, 'Celulares com acesso'),
    lista,
    h('button', { class: 'btn btn--gap', onclick: gerar }, 'Parear outro celular'),
    caixaCodigo);
}

function help() {
  return h('div', {},
    h('details', { class: 'help' }, h('summary', {}, 'Ligar a TV LG pelo celular'),
      h('ol', {},
        h('li', {}, 'Na TV: Configurações → Geral → Dispositivos (ou Conexão) → ative “Ligar via Wi-Fi” / “LG Connect Apps”.'),
        h('li', {}, 'Se tiver “Quick Start+”, ative também.'),
        h('li', {}, 'Ligue a TV uma vez com ela conectada aqui, para o computador aprender o endereço dela.'))),
    h('details', { class: 'help' }, h('summary', {}, 'TV Samsung'),
      h('ol', {},
        h('li', {}, 'Na primeira vez a TV pergunta se permite o “Controle”: escolha Permitir.'),
        h('li', {}, 'Para ligar pelo celular: Configurações → Geral → Rede → Configurações avançadas (ou Especialista) → ative “Ligar com dispositivo móvel”.'),
        h('li', {}, 'Se o voltar não funcionar dentro dos apps, toque em “Voltar: modo 1” no cartão da TV para trocar para o modo 2.'))),
    h('details', { class: 'help' }, h('summary', {}, 'Ativar o Fire Stick (depuração ADB)'),
      h('ol', {},
        h('li', {}, 'Configurações → Minha Fire TV → Sobre.'),
        h('li', {}, 'Clique 7 vezes no nome do aparelho até aparecer “Você é um desenvolvedor”.'),
        h('li', {}, 'Volte → Opções do desenvolvedor → Depuração ADB → Ativado.'),
        h('li', {}, 'Quando a TV perguntar, marque “Sempre permitir deste computador”.'))),
    h('details', { class: 'help' }, h('summary', {}, 'Pôr na tela inicial do celular'),
      h('ol', {},
        h('li', {}, 'No Chrome, menu ⋮ → “Adicionar à tela inicial”.'),
        h('li', {}, 'Para o link não mudar, reserve no roteador um IP fixo para este computador, a TV e o Fire.'))));
}

// Abre direto se este celular já foi pareado; senão, mostra a tela do código.
(async () => {
  if ((await estadoSessao()) === 'nao') mostrarPareamento();
  else connect();
})();
