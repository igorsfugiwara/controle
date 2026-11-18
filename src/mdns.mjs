// Responde pelo nome "controle.local" na rede (mDNS, o mesmo jeito que
// impressoras e Chromecasts se anunciam). Assim o celular abre
// http://controle.local:8787 em vez de decorar o IP do PC.
// Sem dependência: só responde perguntas do tipo A (IPv4) para o nosso nome.
import dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';

const GROUP = '224.0.0.251';
const PORT  = 5353;
const TYPE_A = 1, TYPE_ANY = 255;
const ignore = () => {}; // falha num envio (placa caiu) não derruba o mDNS

function lanAddresses() {
  return Object.values(networkInterfaces()).flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => ({ address: n.address, netmask: n.netmask }));
}

const toInt = (ip) => ip.split('.').reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;

// O IP do PC que está na mesma rede de quem perguntou (o PC pode ter mais de uma placa).
export function addressFor(from, addrs = lanAddresses()) {
  const hit = addrs.find((a) => (toInt(a.address) & toInt(a.netmask)) === (toInt(from) & toInt(a.netmask)));
  return (hit ?? addrs[0])?.address ?? null;
}

function readName(buf, offset) {
  const labels = [];
  let jumped = false, end = offset, guard = 0;
  while (guard++ < 64) {
    const len = buf[offset];
    if (len === undefined) throw new Error('nome cortado');
    if (len === 0) { if (!jumped) end = offset + 1; break; }
    if ((len & 0xc0) === 0xc0) {               // ponteiro de compressão
      if (!jumped) end = offset + 2;
      offset = ((len & 0x3f) << 8) | buf[offset + 1];
      jumped = true;
      continue;
    }
    labels.push(buf.toString('utf8', offset + 1, offset + 1 + len));
    offset += 1 + len;
  }
  return { name: labels.join('.').toLowerCase(), end };
}

// Perguntas de um pacote mDNS. Respostas (bit QR) são ignoradas.
export function parseQuestions(buf) {
  if (buf.length < 12 || (buf[2] & 0x80)) return [];
  const count = buf.readUInt16BE(4);
  const questions = [];
  let offset = 12;
  for (let i = 0; i < count; i++) {
    const { name, end } = readName(buf, offset);
    const type = buf.readUInt16BE(end);
    const klass = buf.readUInt16BE(end + 2);
    questions.push({ name, type, unicast: (klass & 0x8000) !== 0 });
    offset = end + 4;
  }
  return questions;
}

function encodeName(name) {
  const parts = name.split('.').map((l) => {
    const b = Buffer.from(l, 'utf8');
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  return Buffer.concat([...parts, Buffer.from([0])]);
}

// Resposta com o registro A. legacyId: pergunta vinda de fora da porta 5353
// (resolvedor comum) — devolve o mesmo id, repete a pergunta e usa TTL curto.
export function buildAnswer(name, ip, legacyId = null) {
  const qname = encodeName(name);
  const legacy = legacyId !== null;
  const header = Buffer.alloc(12);
  header.writeUInt16BE(legacy ? legacyId : 0, 0);
  header.writeUInt16BE(0x8400, 2);               // resposta, autoritativa
  header.writeUInt16BE(legacy ? 1 : 0, 4);
  header.writeUInt16BE(1, 6);
  const question = legacy ? Buffer.concat([qname, Buffer.from([0, TYPE_A, 0, 1])]) : Buffer.alloc(0);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(TYPE_A, 0);
  rr.writeUInt16BE(legacy ? 1 : 0x8001, 2);       // IN (+ cache-flush no multicast)
  rr.writeUInt32BE(legacy ? 10 : 120, 4);
  rr.writeUInt16BE(4, 8);
  return Buffer.concat([header, question, qname, rr, Buffer.from(ip.split('.').map(Number))]);
}

export function startMdns(hostname = 'controle', { log = console.log } = {}) {
  const name = `${hostname.toLowerCase()}.local`;
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

  // Entra no grupo em cada placa nova. Devolve true se apareceu alguma: no
  // boot a ponte costuma subir antes do Wi-Fi, e a placa chega segundos depois.
  const joined = new Set();
  const join = () => {
    let nova = false;
    const agora = lanAddresses();
    // Placa que sumiu (Wi-Fi caiu) sai da lista, para entrar de novo quando voltar.
    for (const a of joined) if (!agora.some((n) => n.address === a)) joined.delete(a);
    for (const { address } of agora) {
      if (joined.has(address)) continue;
      try { sock.addMembership(GROUP, address); } catch { /* já estava no grupo */ }
      joined.add(address);
      nova = true;
    }
    return nova;
  };

  const announce = () => {
    for (const { address } of lanAddresses()) {
      try {
        sock.setMulticastInterface(address);
        sock.send(buildAnswer(name, address), PORT, GROUP, ignore);
      } catch { /* placa sem multicast */ }
    }
  };

  sock.on('message', (buf, rinfo) => {
    let questions;
    try { questions = parseQuestions(buf); } catch { return; }
    const ask = questions.find((q) => q.name === name && (q.type === TYPE_A || q.type === TYPE_ANY));
    if (!ask) return;
    const ip = addressFor(rinfo.address);
    if (!ip) return;
    if (rinfo.port !== PORT) {
      sock.send(buildAnswer(name, ip, buf.readUInt16BE(0)), rinfo.port, rinfo.address, ignore);
      return;
    }
    const reply = buildAnswer(name, ip);
    if (ask.unicast) sock.send(reply, rinfo.port, rinfo.address, ignore);
    try { sock.setMulticastInterface(ip); } catch { /* segue com a padrão */ }
    sock.send(reply, PORT, GROUP, ignore);
  });

  sock.on('error', (e) => {
    log(`mDNS desligado (${e.code ?? e.message}): use o IP no celular.`);
    try { sock.close(); } catch { /* já fechado */ }
  });

  sock.bind(PORT, () => {
    join();
    sock.setMulticastTTL(255);
    announce();
    setTimeout(announce, 1000);
  });

  // Wi-Fi que chega depois do boot, cai e volta, ou troca de IP: confere a
  // cada 5 s e se anuncia assim que a placa aparece.
  const timer = setInterval(() => { if (join()) announce(); }, 5_000);
  timer.unref();

  return { name, stop: () => { clearInterval(timer); try { sock.close(); } catch { /* ok */ } } };
}
