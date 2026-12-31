// O compressor: instalar uma vez, o fader sem fila e os erros que o aparelho devolve.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { APK, Som, VERSAO_APK, lerEstado } from '../src/som.mjs';
import { FireTv } from '../src/fire.mjs';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Um Android de mentira: guarda o que foi instalado e o último estado do app. */
function aparelho({ sdk = 30, versao = 0, erro = '', controla = true, instala = 'Success', demora = 0 } = {}) {
  const a = { sdk, versao, niveis: [], instalacoes: 0, estado: null };
  a.exec = async (cmd) => {
    if (cmd.startsWith('getprop')) return `${a.sdk}\n${a.versao ? `    versionCode=${a.versao} minSdk=28 targetSdk=25\n` : ''}`;
    if (cmd.startsWith('am start-foreground-service')) {
      await espera(demora);
      if (!a.versao) return 'Error: Not found; no service started.';
      const v = (k) => Number(new RegExp(`--ei ${k} (\\d+)`).exec(cmd)?.[1] ?? 0);
      const teste = v('teste') > 0;
      if (!teste) a.niveis.push(v('nivel'));
      a.estado = { pedido: v('pedido'), nivel: teste ? a.estado?.nivel ?? 0 : v('nivel'), teste };
      return 'Starting service: Intent { cmp=br.com.controle.som/.SomService (has extras) }';
    }
    if (cmd.startsWith('dumpsys activity service')) {
      if (!a.estado) return 'No services match: br.com.controle.som/.SomService';
      const { pedido, nivel, teste } = a.estado;
      const on = !erro && (nivel > 0 || teste);
      return `SERVICE br.com.controle.som/.SomService 1a2b pid=99\n  Client:\n    CONTROLE_SOM pedido=${pedido} nivel=${nivel} teste=${teste} ligado=${on} controla=${on && controla} volume=-12.5 erro=${erro}\n`;
    }
    throw new Error(`comando inesperado: ${cmd}`);
  };
  a.instalar = async (apk) => { assert.equal(apk, APK); a.instalacoes++; if (/Success/.test(instala)) a.versao = VERSAO_APK; return instala; };
  return a;
}

test('o APK está no repositório e na versão que a ponte espera', () => {
  assert.ok(existsSync(APK));
  const manifesto = readFileSync(new URL('../som/app/AndroidManifest.xml', import.meta.url), 'utf8');
  assert.equal(Number(/versionCode="(\d+)"/.exec(manifesto)[1]), VERSAO_APK);
});

test('primeiro uso instala; depois não instala de novo', async () => {
  const a = aparelho();
  const som = new Som(a);
  assert.equal((await som.nivel(40)).nivel, 40);
  await som.nivel(60);
  assert.equal(a.instalacoes, 1);
  assert.deepEqual(a.niveis, [40, 60]);
});

test('app de versão antiga é trocado', async () => {
  const a = aparelho({ versao: VERSAO_APK + 100 });
  await new Som(a).nivel(10);
  assert.equal(a.instalacoes, 1);
});

test('app compilado com outra chave: tira o velho e instala o novo', async () => {
  const a = aparelho({ versao: 7 });
  const { exec, instalar } = a;
  let tirou = false;
  a.exec = async (cmd) => (cmd === 'pm uninstall br.com.controle.som' ? ((tirou = true), 'Success') : exec(cmd));
  a.instalar = async (apk) => { if (!tirou) throw new Error('adb: failed to install: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]'); return instalar(apk); };
  assert.equal((await new Som(a).nivel(10)).nivel, 10);
});

test('arrastar o fader não cria fila: pula para onde o dedo parou', async () => {
  const a = aparelho({ versao: VERSAO_APK, demora: 15 });
  const som = new Som(a);
  const todos = await Promise.all([5, 12, 20, 33, 47, 58, 70].map((n) => som.nivel(n)));
  assert.equal(a.niveis.at(-1), 70);
  assert.ok(a.niveis.length <= 2, `mandou ${a.niveis.length}`);
  assert.ok(todos.every((e) => e.nivel === 70));
});

test('valor fora da faixa é cortado; lixo é recusado', async () => {
  const a = aparelho({ versao: VERSAO_APK });
  const som = new Som(a);
  assert.equal((await som.nivel(250)).nivel, 100);
  assert.equal((await som.nivel(-3)).nivel, 0);
  await assert.rejects(som.nivel(Number('1; reboot')), /inválido/);
});

test('ver o estado não instala nada', async () => {
  const a = aparelho();
  assert.deepEqual(await new Som(a).estado(), { serve: true, sdk: 30, instalado: false, nivel: 0, ligado: false, testando: false });
  assert.equal(a.instalacoes, 0);
});

test('o teste abaixa o som e guarda o nível do fader', async () => {
  const som = new Som(aparelho());
  await som.nivel(50);
  const e = await som.teste();
  assert.equal(e.testando, true);
  assert.equal(e.nivel, 50);
  assert.equal(e.segundos, 5);
});

test('Android velho, instalação negada, efeito negado e outro equalizador viram aviso claro', async () => {
  await assert.rejects(new Som(aparelho({ sdk: 25 })).nivel(50), /Android 9.*API 25/);
  await assert.rejects(new Som(aparelho({ instala: 'Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]' })).nivel(50), /INSTALL_FAILED_USER_RESTRICTED/);
  await assert.rejects(new Som(aparelho({ erro: 'java.lang.UnsupportedOperationException: Effect library not loaded' })).nivel(50), /não aceitou.*not loaded/);
  await assert.rejects(new Som(aparelho({ controla: false })).nivel(50), /Outro app de som/);
});

test('depois de um erro o fader continua funcionando, e app desinstalado volta', async () => {
  const a = aparelho({ versao: VERSAO_APK });
  const som = new Som(a);
  await som.nivel(30);
  a.versao = 0; // tiraram o app do aparelho
  await assert.rejects(som.nivel(40), /não abriu/);
  assert.equal((await som.nivel(40)).nivel, 40);
  assert.equal(a.instalacoes, 1);
});

test('sem o app rodando não há estado', () => assert.equal(lerEstado('No services match: x'), null));

test('Fire pareado por PIN explica que falta o ADB', async () => {
  const fire = new FireTv({ id: 'f', kind: 'fire', ip: '192.168.0.9' });
  fire.state = 'conectada'; fire.mode = 'pin';
  await assert.rejects(fire.run('somNivel', { nivel: 50 }), /depuração ADB/);
});
