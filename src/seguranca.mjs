// Quem pode mexer na TV: só celular pareado com código.
//
// - O código tem 6 dígitos, vale 10 minutos, serve uma vez e morre depois de 5 erros.
// - Celular pareado recebe um cookie __Host- (só HTTPS, só este endereço, invisível
//   para JavaScript). No disco fica só o hash dele: quem ler o arquivo não entra.
// - Qualquer celular pareado pode ser removido; ele cai na hora.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const COOKIE = '__Host-controle';
export const VIDA_COOKIE = 400 * 86_400; // segundos (máximo que o Chrome guarda)
const VIDA_CODIGO = 10 * 60_000;
const ERROS_POR_CODIGO = 5;
const TENTATIVAS_POR_MINUTO = 10;
const MAX_SESSOES = 30;

const hash = (token) => createHash('sha256').update(token).digest('hex');

export function lerCookie(cabecalho, nome = COOKIE) {
  for (const parte of String(cabecalho ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) return parte.slice(i + 1).trim();
  }
  return null;
}

export const cookieSessao = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${VIDA_COOKIE}; Secure; HttpOnly; SameSite=Strict`;
export const cookieApagado = () => `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;

export class Portaria {
  /** @param {string} arquivo  @param {() => number} [agora] */
  constructor(arquivo, agora = Date.now) {
    this.arquivo = arquivo;
    this.agora = agora;
    this.codigo = null;
    this.tentativas = [];
    try {
      const dados = JSON.parse(readFileSync(arquivo, 'utf8'));
      this.sessoes = Array.isArray(dados.sessoes) ? dados.sessoes.filter((s) => s && typeof s.hash === 'string') : [];
    } catch {
      this.sessoes = [];
    }
  }

  salvar() {
    mkdirSync(dirname(this.arquivo), { recursive: true, mode: 0o700 });
    const tmp = `${this.arquivo}.tmp`;
    writeFileSync(tmp, JSON.stringify({ sessoes: this.sessoes }, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.arquivo);
  }

  /** Gera um código novo (o anterior deixa de valer). */
  novoCodigo() {
    const valor = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.codigo = { valor, expira: this.agora() + VIDA_CODIGO, erros: 0 };
    return { codigo: valor, expira: this.codigo.expira };
  }

  /** Troca o código por um token de sessão. Lança erro com mensagem para mostrar no celular. */
  parear(codigo, nome) {
    const agora = this.agora();
    this.tentativas = this.tentativas.filter((t) => agora - t < 60_000);
    if (this.tentativas.length >= TENTATIVAS_POR_MINUTO) throw Object.assign(new Error('Muitas tentativas. Espere um minuto.'), { status: 429 });
    this.tentativas.push(agora);

    const c = this.codigo;
    if (!c || agora > c.expira) { this.codigo = null; throw Object.assign(new Error('Código vencido ou inexistente. Gere outro.'), { status: 400 }); }
    const digitado = Buffer.from(String(codigo ?? '').replace(/\D/g, '').padEnd(6, 'x').slice(0, 6));
    if (!timingSafeEqual(digitado, Buffer.from(c.valor))) {
      c.erros += 1;
      if (c.erros >= ERROS_POR_CODIGO) {
        this.codigo = null;
        throw Object.assign(new Error('Código errado demais vezes. Gere outro.'), { status: 400 });
      }
      throw Object.assign(new Error('Código errado.'), { status: 400 });
    }

    this.codigo = null;
    const token = randomBytes(32).toString('base64url');
    const sessao = {
      id: randomBytes(6).toString('hex'),
      hash: hash(token),
      nome: String(nome ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Celular',
      criada: agora,
      vista: agora,
    };
    this.sessoes.push(sessao);
    if (this.sessoes.length > MAX_SESSOES) {
      this.sessoes.sort((a, b) => b.vista - a.vista);
      this.sessoes.length = MAX_SESSOES;
    }
    this.salvar();
    return { token, sessao };
  }

  /** A sessão dona do token (ou null). Atualiza o "visto por último" no máximo 1x por hora. */
  sessaoDe(token) {
    if (!token || token.length > 100) return null;
    const h = Buffer.from(hash(token));
    const s = this.sessoes.find((x) => timingSafeEqual(Buffer.from(x.hash), h));
    if (!s) return null;
    const agora = this.agora();
    if (agora - s.vista > 3_600_000) { s.vista = agora; this.salvar(); }
    return s;
  }

  revogar(id) {
    const antes = this.sessoes.length;
    this.sessoes = this.sessoes.filter((s) => s.id !== id);
    if (this.sessoes.length === antes) return false;
    this.salvar();
    return true;
  }

  lista() {
    return this.sessoes.map(({ id, nome, criada, vista }) => ({ id, nome, criada, vista }));
  }
}
