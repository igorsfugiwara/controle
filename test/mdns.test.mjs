import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestions, buildAnswer, addressFor } from '../src/mdns.mjs';

function query(name, { type = 1, unicast = false, id = 0 } = {}) {
  const h = Buffer.alloc(12); h.writeUInt16BE(id, 0); h.writeUInt16BE(1, 4);
  const labels = name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]));
  const tail = Buffer.alloc(4); tail.writeUInt16BE(type, 0); tail.writeUInt16BE(unicast ? 0x8001 : 1, 2);
  return Buffer.concat([h, ...labels, Buffer.from([0]), tail]);
}

test('lê a pergunta e ignora respostas', () => {
  assert.deepEqual(parseQuestions(query('Controle.local', { unicast: true })), [{ name: 'controle.local', type: 1, unicast: true }]);
  assert.deepEqual(parseQuestions(buildAnswer('controle.local', '192.168.15.8')), []);
});

test('resposta traz o IP; pergunta de resolvedor comum volta com o mesmo id', () => {
  const ans = buildAnswer('controle.local', '192.168.15.8');
  assert.deepEqual([...ans.subarray(-4)], [192, 168, 15, 8]);
  assert.equal(ans.readUInt16BE(6), 1);
  const legacy = buildAnswer('controle.local', '10.0.0.2', 0x1234);
  assert.equal(legacy.readUInt16BE(0), 0x1234);
  assert.equal(legacy.readUInt16BE(4), 1);
  assert.deepEqual([...legacy.subarray(-4)], [10, 0, 0, 2]);
});

test('escolhe o IP da mesma rede de quem perguntou', () => {
  const addrs = [{ address: '192.168.122.1', netmask: '255.255.255.0' }, { address: '192.168.15.8', netmask: '255.255.255.0' }];
  assert.equal(addressFor('192.168.15.40', addrs), '192.168.15.8');
  assert.equal(addressFor('10.1.1.1', addrs), '192.168.122.1');
});
