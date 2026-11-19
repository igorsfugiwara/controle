// HTTPS da ponte sem depender de ninguém de fora.
//
// A ponte cria a própria "autoridade certificadora" (AC) uma vez e, com ela,
// assina o certificado do servidor. O celular instala só a AC (uma vez) e daí em
// diante confia no https://controle.local sem aviso.
//
// A AC nasce RESTRITA (Name Constraints): só vale para nomes .local, localhost e
// IPs de rede interna. Mesmo que alguém roube a chave dela, não consegue se passar
// por nenhum site da internet no celular de ninguém.
import forge from 'node-forge';
import { generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { pki, asn1 } = forge;
const DIA = 86_400_000;
const VALIDADE_AC = 3650;      // 10 anos: o celular instala uma vez só
const VALIDADE_SERVIDOR = 397; // limite que iPhone e Chrome aceitam para certificado de servidor
const RENOVAR_ANTES = 30;      // dias

/** Faixas que a AC pode assinar: as de rede doméstica e a do próprio computador. */
export const REDES_PERMITIDAS = [
  ['10.0.0.0', '255.0.0.0'],
  ['172.16.0.0', '255.240.0.0'],
  ['192.168.0.0', '255.255.0.0'],
  ['127.0.0.0', '255.0.0.0'],
];
const NOMES_PERMITIDOS = ['local', 'localhost'];

const ipBytes = (ip) => String.fromCharCode(...ip.split('.').map(Number));

function novaChave() {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  const chave = pki.privateKeyFromPem(privateKey);
  return { chave, publica: pki.setRsaPublicKey(chave.n, chave.e) };
}

function serial() {
  const b = randomBytes(16);
  b[0] &= 0x7f; // número positivo
  b[0] |= 0x10; // sem zero à esquerda
  return b.toString('hex');
}

// NameConstraints (RFC 5280 4.2.1.10) montado à mão: o forge não tem atalho para ele.
function restricoesDeNome() {
  const ctx = asn1.Class.CONTEXT_SPECIFIC;
  const seq = (itens) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, itens);
  const subarvores = [
    ...NOMES_PERMITIDOS.map((n) => seq([asn1.create(ctx, 2, false, n)])),                 // dNSName
    ...REDES_PERMITIDAS.map(([ip, mascara]) => seq([asn1.create(ctx, 7, false, ipBytes(ip) + ipBytes(mascara))])), // iPAddress
  ];
  return seq([asn1.create(ctx, 0, true, subarvores)]); // permittedSubtrees
}

function criarAc() {
  const { chave, publica } = novaChave();
  const cert = pki.createCertificate();
  cert.publicKey = publica;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - DIA);
  cert.validity.notAfter = new Date(Date.now() + VALIDADE_AC * DIA);
  const nome = [
    { name: 'commonName', value: `Controle da casa ${randomBytes(3).toString('hex')}` },
    { name: 'organizationName', value: 'Controle (ponte local)' },
  ];
  cert.setSubject(nome);
  cert.setIssuer(nome);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    { id: '2.5.29.30', critical: true, value: restricoesDeNome() },
  ]);
  cert.sign(chave, forge.md.sha256.create());
  return { certPem: pki.certificateToPem(cert), chavePem: pki.privateKeyToPem(chave) };
}

function criarServidor(ac, { dns, ips }) {
  const acCert = pki.certificateFromPem(ac.certPem);
  const acChave = pki.privateKeyFromPem(ac.chavePem);
  const { chave, publica } = novaChave();
  const cert = pki.createCertificate();
  cert.publicKey = publica;
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(Date.now() - DIA);
  cert.validity.notAfter = new Date(Date.now() + VALIDADE_SERVIDOR * DIA);
  cert.setSubject([{ name: 'commonName', value: dns[0] ?? ips[0] }]);
  cert.setIssuer(acCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [...dns.map((value) => ({ type: 2, value })), ...ips.map((ip) => ({ type: 7, ip }))] },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: acCert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  cert.sign(acChave, forge.md.sha256.create());
  return { certPem: pki.certificateToPem(cert), chavePem: pki.privateKeyToPem(chave) };
}

function gravar(arquivo, conteudo) {
  const tmp = `${arquivo}.tmp`;
  writeFileSync(tmp, conteudo, { mode: 0o600 });
  renameSync(tmp, arquivo);
}
const ler = (arquivo) => { try { return readFileSync(arquivo, 'utf8'); } catch { return null; } };

/** O certificado do servidor precisa ser refeito? (não existe, vence logo, mudou de IP/nome ou AC trocada) */
export function precisaRenovar(servidorPem, acPem, { dns, ips }, agora = Date.now()) {
  if (!servidorPem || !acPem) return true;
  try {
    const cert = new X509Certificate(servidorPem);
    if (!cert.checkIssued(new X509Certificate(acPem))) return true;
    if (new Date(cert.validTo).getTime() - agora < RENOVAR_ANTES * DIA) return true;
    const tem = new Set((cert.subjectAltName ?? '').split(', '));
    const quer = [...dns.map((d) => `DNS:${d}`), ...ips.map((ip) => `IP Address:${ip}`)];
    return quer.some((q) => !tem.has(q)) || tem.size !== quer.length;
  } catch {
    return true;
  }
}

/**
 * Garante AC + certificado do servidor em `pasta` para os nomes dados.
 * @param {string} pasta
 * @param {{ dns: string[], ips: string[] }} nomes
 */
export function prepararCertificados(pasta, nomes) {
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  try { chmodSync(pasta, 0o700); } catch { /* Windows */ }
  const arq = {
    ac: join(pasta, 'ac.pem'), acChave: join(pasta, 'ac-chave.pem'),
    servidor: join(pasta, 'servidor.pem'), servidorChave: join(pasta, 'servidor-chave.pem'),
  };
  let ac = { certPem: ler(arq.ac), chavePem: ler(arq.acChave) };
  let novaAc = false;
  try {
    if (!ac.certPem || !ac.chavePem) throw new Error('sem AC');
    const x = new X509Certificate(ac.certPem);
    if (new Date(x.validTo).getTime() - Date.now() < RENOVAR_ANTES * DIA) throw new Error('AC vencendo');
  } catch {
    ac = criarAc();
    gravar(arq.acChave, ac.chavePem);
    gravar(arq.ac, ac.certPem);
    novaAc = true;
  }

  let servidor = { certPem: ler(arq.servidor), chavePem: ler(arq.servidorChave) };
  let renovado = false;
  if (novaAc || !servidor.chavePem || precisaRenovar(servidor.certPem, ac.certPem, nomes)) {
    servidor = criarServidor(ac, nomes);
    gravar(arq.servidorChave, servidor.chavePem);
    gravar(arq.servidor, servidor.certPem);
    renovado = true;
  }

  const acX = new X509Certificate(ac.certPem);
  return {
    key: servidor.chavePem,
    cert: servidor.certPem,
    acPem: ac.certPem,
    acDer: acX.raw,
    impressao: acX.fingerprint256,
    novaAc,
    renovado,
    arquivos: arq,
  };
}
