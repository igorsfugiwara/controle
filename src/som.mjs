// Compressor de áudio dentro do Fire/projetor. O som não passa pela ponte: quem comprime é um
// appzinho nosso (som/controle-som.apk), que a ponte instala e comanda pelo ADB.
import { fileURLToPath } from 'node:url';

export const APK = fileURLToPath(new URL('../som/controle-som.apk', import.meta.url));
/** Igual ao versionCode do som/app/AndroidManifest.xml: se mudar, a ponte reinstala sozinha. */
export const VERSAO_APK = 1;
const PACOTE = 'br.com.controle.som';
const SERVICO = `${PACOTE}/.SomService`;
const TESTE_SEGUNDOS = 5;

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Lê a linha CONTROLE_SOM do "dumpsys activity service"; sem ela, o app não está rodando. */
export function lerEstado(saida) {
  const m = /CONTROLE_SOM pedido=(-?\d+) nivel=(\d+) teste=(\w+) ligado=(\w+) controla=(\w+) volume=(\S+) erro=(.*)/.exec(saida);
  if (!m) return null;
  return {
    pedido: Number(m[1]), nivel: Number(m[2]), testando: m[3] === 'true',
    ligado: m[4] === 'true', controla: m[5] === 'true', erro: m[7].trim(),
  };
}

export class Som {
  /**
   * @param {{ exec: (cmd: string, ms?: number) => Promise<string>, instalar: (apk: string) => Promise<string> }} canal
   */
  constructor({ exec, instalar }) {
    this.exec = exec;
    this.instalar = instalar;
    this.pronto = false;
    this.pedido = Math.floor(Math.random() * 1e6);
    this.querido = null;   // último nível pedido pelo fader
    this.andando = null;   // envio em curso
  }

  /** O aparelho reconectou (pode ter reiniciado ou perdido o app): confere tudo de novo. */
  esquecer() { this.pronto = false; }

  async conferir() {
    const out = await this.exec(`getprop ro.build.version.sdk; dumpsys package ${PACOTE} | grep versionCode=`);
    const sdk = Number.parseInt(out, 10);
    const versao = Number(/versionCode=(\d+)/.exec(out)?.[1] ?? 0);
    return { sdk, instalado: versao === VERSAO_APK, serve: sdk >= 28 };
  }

  async preparar() {
    if (this.pronto) return;
    const { sdk, instalado, serve } = await this.conferir();
    if (!serve) throw new Error(`O compressor precisa de Android 9 ou mais novo${sdk ? ` (este aparelho é API ${sdk})` : ''}`);
    if (!instalado) {
      let out = await this.instalar(APK).catch((e) => e.message);
      if (/UPDATE_INCOMPATIBLE|VERSION_DOWNGRADE/.test(out)) { // recompilado com outra chave, ou versão mais velha
        await this.exec(`pm uninstall ${PACOTE}`);
        out = await this.instalar(APK).catch((e) => e.message);
      }
      if (!/Success/.test(out)) {
        throw new Error(`O aparelho não deixou instalar o app do som: ${/\[?(INSTALL_\w+)/.exec(out)?.[1] ?? out.trim().split('\n').pop()}`);
      }
    }
    this.pronto = true;
  }

  /** Manda um comando ao app e espera ele confirmar que aplicou. */
  async mandar(extras) {
    await this.preparar();
    const pedido = ++this.pedido;
    const out = await this.exec(`am start-foreground-service -n ${SERVICO} ${extras} --ei pedido ${pedido} 2>&1`);
    if (/Error|Exception/i.test(out)) {
      this.pronto = false; // pode ter sido desinstalado: na próxima, confere e reinstala
      throw new Error('O aparelho não abriu o app do som. Tente de novo.');
    }
    for (let i = 0; i < 12; i++) {
      const e = await this.lerDoAparelho();
      if (e?.pedido === pedido) return conferirEfeito(e);
      await espera(120);
    }
    throw new Error('O app do som não respondeu');
  }

  async lerDoAparelho() {
    return lerEstado(await this.exec(`dumpsys activity service ${SERVICO}`));
  }

  /** Como está agora, sem instalar nada. */
  async estado() {
    const { sdk, instalado, serve } = await this.conferir();
    const e = instalado ? await this.lerDoAparelho() : null;
    return { serve, sdk, instalado, nivel: e?.nivel ?? 0, ligado: e?.ligado ?? false, testando: e?.testando ?? false };
  }

  /**
   * O fader. Enquanto um envio está em curso, só o último valor fica guardado:
   * arrastar rápido não cria fila, e o som sempre termina onde o dedo parou.
   */
  nivel(n) {
    if (!Number.isFinite(n)) return Promise.reject(new Error('Nível inválido'));
    this.querido = Math.round(Math.max(0, Math.min(100, n)));
    this.andando ??= (async () => {
      try {
        let r;
        while (this.querido !== null) {
          const alvo = this.querido;
          this.querido = null;
          r = await this.mandar(`--ei nivel ${alvo}`);
        }
        return r;
      } finally { this.andando = null; this.querido = null; }
    })();
    return this.andando;
  }

  /** Abaixa todo o som por uns segundos: se o filme abaixar junto, o compressor também age nele. */
  async teste() {
    const e = await this.mandar(`--ei teste ${TESTE_SEGUNDOS}`);
    return { ...e, segundos: TESTE_SEGUNDOS };
  }
}

/** O app respondeu, mas o Android pode ter negado o efeito. */
function conferirEfeito(e) {
  if (e.erro) throw new Error(`Este aparelho não aceitou o compressor (${e.erro.slice(0, 120)})`);
  if ((e.nivel > 0 || e.testando) && !e.controla) throw new Error('Outro app de som está no comando do aparelho (equalizador, por exemplo). Desligue ele e tente de novo.');
  return e;
}
