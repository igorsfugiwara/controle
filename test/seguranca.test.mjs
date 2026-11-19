import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import forge from 'node-forge';
import { Portaria, lerCookie, cookieSessao, COOKIE } from '../src/seguranca.mjs';
import { ipPrivado, nomeDoHost, ehLoopback } from '../src/rede.mjs';
import { prepararCertificados, precisaRenovar } from '../src/certificado.mjs';

const pasta = () => mkdtempSync(join(tmpdir(), 'controle-teste-'));

test('código certo pareia uma vez só e o token abre a sessão', () => {
  const p = new Portaria(join(pasta(), 'pareados.json'));
  const { codigo } = p.novoCodigo();
  assert.match(codigo, /^\d{6}$/);
  const { token, sessao } = p.parear(`${codigo.slice(0, 3)} ${codigo.slice(3)}`, 'Meu celular');
  assert.equal(sessao.nome, 'Meu celular');
  assert.equal(p.sessaoDe(token)?.id, sessao.id);
  assert.equal(p.sessaoDe('outro-token'), null);
  assert.throws(() => p.parear(codigo, 'De novo'), /vencido ou inexistente/);
});

test('no disco fica só o hash do token', () => {
  const arquivo = join(pasta(), 'pareados.json');
  const p = new Portaria(arquivo);
  const { token } = p.parear(p.novoCodigo().codigo, 'x');
  const recarregada = new Portaria(arquivo);
  assert.ok(recarregada.sessaoDe(token));
  assert.ok(!JSON.stringify(recarregada.sessoes).includes(token));
});

test('código morre depois de 5 erros', () => {
  const p = new Portaria(join(pasta(), 'pareados.json'));
  const { codigo } = p.novoCodigo();
  const errado = codigo === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) assert.throws(() => p.parear(errado, 'x'), /Código errado\./);
  assert.throws(() => p.parear(errado, 'x'), /errado demais/);
  assert.throws(() => p.parear(codigo, 'x'), /vencido ou inexistente/);
});

test('código vence em 10 minutos', () => {
  let agora = 1_000_000;
  const p = new Portaria(join(pasta(), 'pareados.json'), () => agora);
  const { codigo } = p.novoCodigo();
  agora += 10 * 60_000 + 1;
  assert.throws(() => p.parear(codigo, 'x'), /vencido/);
});

test('freio de 10 tentativas por minuto', () => {
  let agora = 1_000_000;
  const p = new Portaria(join(pasta(), 'pareados.json'), () => agora);
  for (let i = 0; i < 10; i++) { p.novoCodigo(); assert.throws(() => p.parear('abc', 'x'), /errado/); }
  p.novoCodigo();
  assert.throws(() => p.parear('abc', 'x'), (e) => e.status === 429);
  agora += 61_000;
  assert.throws(() => p.parear('abc', 'x'), /errado/);
});

test('remover celular derruba a sessão', () => {
  const p = new Portaria(join(pasta(), 'pareados.json'));
  const { token, sessao } = p.parear(p.novoCodigo().codigo, 'x');
  assert.equal(p.revogar(sessao.id), true);
  assert.equal(p.sessaoDe(token), null);
  assert.equal(p.revogar(sessao.id), false);
});

test('nome do celular é limpo', () => {
  const p = new Portaria(join(pasta(), 'pareados.json'));
  const { sessao } = p.parear(p.novoCodigo().codigo, '<script>\u0007' + 'a'.repeat(80));
  assert.ok(!sessao.nome.includes('<'));
  assert.ok(sessao.nome.length <= 40);
});

test('cookie: lê o nosso e ignora parecidos', () => {
  assert.equal(lerCookie(`a=1; ${COOKIE}=abc; b=2`), 'abc');
  assert.equal(lerCookie('controle=abc'), null);
  const c = cookieSessao('xyz');
  for (const parte of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(c.includes(parte));
  assert.ok(!/Domain=/i.test(c));
});

test('IPs de casa e nomes de host', () => {
  for (const ip of ['192.168.15.2', '10.0.0.1', '172.16.0.1', '172.31.255.255']) assert.ok(ipPrivado(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '127.0.0.1', '192.168.1.256', 'controle.local', '']) assert.ok(!ipPrivado(ip), ip);
  assert.equal(nomeDoHost('Controle.Local:8787'), 'controle.local');
  assert.equal(nomeDoHost('[::1]:8787'), '::1');
  assert.ok(ehLoopback('::ffff:127.0.0.1'));
  assert.ok(!ehLoopback('192.168.15.8'));
});

test('certificado: reaproveita, refaz quando muda o IP', () => {
  const dir = pasta();
  const nomes = { dns: ['controle.local', 'localhost'], ips: ['192.168.15.8', '127.0.0.1'] };
  const a = prepararCertificados(dir, nomes);
  assert.ok(a.novaAc && a.renovado);
  const b = prepararCertificados(dir, nomes);
  assert.ok(!b.novaAc && !b.renovado);
  assert.equal(b.impressao, a.impressao);
  assert.ok(precisaRenovar(b.cert, b.acPem, { ...nomes, ips: ['192.168.15.9', '127.0.0.1'] }));
  const c = prepararCertificados(dir, { ...nomes, ips: ['192.168.15.9', '127.0.0.1'] });
  assert.ok(!c.novaAc && c.renovado);
  assert.equal(c.impressao, a.impressao); // o celular não precisa reinstalar
});

// A AC só pode assinar endereços de casa: um certificado para um site da
// internet, mesmo assinado com a chave dela, tem que ser recusado.
test('AC restrita: não vale para site da internet', (t) => {
  try { execFileSync('openssl', ['version']); } catch { t.skip('sem openssl'); return; }
  const dir = pasta();
  prepararCertificados(dir, { dns: ['controle.local'], ips: ['192.168.15.8'] });
  const { pki, md } = forge;
  const fs = { ac: join(dir, 'ac.pem'), acChave: join(dir, 'ac-chave.pem') };
  const acCert = pki.certificateFromPem(execFileSync('cat', [fs.ac]).toString());
  const acChave = pki.privateKeyFromPem(execFileSync('cat', [fs.acChave]).toString());
  const assinar = (altNames) => {
    const chaves = pki.rsa.generateKeyPair(1024);
    const cert = pki.createCertificate();
    cert.publicKey = chaves.publicKey;
    cert.serialNumber = '1a';
    cert.validity.notBefore = new Date(Date.now() - 1000);
    cert.validity.notAfter = new Date(Date.now() + 86_400_000);
    cert.setSubject([{ name: 'commonName', value: 'teste' }]);
    cert.setIssuer(acCert.subject.attributes);
    cert.setExtensions([{ name: 'subjectAltName', altNames }]);
    cert.sign(acChave, md.sha256.create());
    const arq = join(dir, `folha-${Math.random()}.pem`);
    writeFileSync(arq, pki.certificateToPem(cert));
    try { execFileSync('openssl', ['verify', '-CAfile', fs.ac, arq], { stdio: 'pipe' }); return true; } catch { return false; }
  };
  assert.equal(assinar([{ type: 2, value: 'outro.local' }]), true);
  assert.equal(assinar([{ type: 2, value: 'www.google.com' }]), false);
  assert.equal(assinar([{ type: 7, ip: '8.8.8.8' }]), false);
});
