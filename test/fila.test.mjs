// A fila de teclas do Fire pelo PIN: na ordem, sem empilhar e sem tecla velha.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FireTv } from '../src/fire.mjs';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const novoFire = () => new FireTv({ id: 'f', kind: 'fire', ip: '192.168.0.9' });

test('teclas saem na ordem em que foram apertadas', async () => {
  const fire = novoFire();
  const saiu = [];
  await Promise.all(['cima', 'baixo', 'ok'].map((t) => fire.queued(async () => { await espera(5); saiu.push(t); })));
  assert.deepEqual(saiu, ['cima', 'baixo', 'ok']);
});

test('tecla que esperou demais na fila é descartada', async () => {
  const fire = novoFire();
  fire.teclaVelhaMs = 30;
  const saiu = [];
  const lenta = fire.queued(async () => { await espera(80); saiu.push('lenta'); });
  const atrasada = fire.queued(async () => { saiu.push('atrasada'); });
  await lenta;
  assert.deepEqual(await atrasada, { pulada: true });
  assert.deepEqual(saiu, ['lenta']);
});

test('com quatro na fila, a quinta não entra (não acumula atraso)', async () => {
  const fire = novoFire();
  const fila = Array.from({ length: 4 }, () => fire.queued(() => espera(20)));
  assert.deepEqual(await fire.queued(() => espera(1)), { pulada: true });
  await Promise.all(fila);
});

test('aquecer não faz nada com o aparelho desconectado', async () => {
  const fire = novoFire();
  await fire.aquecer();
  assert.equal(fire.state, 'desconectada');
});
