// "npm run parear": pede à ponte (rodando neste computador) um código para parear um celular.
import { request } from 'node:https';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONFIG_FILE } from './config.mjs';

const PORT = Number(process.env.PORT ?? 8787);
const NOME = process.env.CONTROLE_NOME ?? 'controle';

let ca;
try {
  ca = readFileSync(join(dirname(CONFIG_FILE), 'https', 'ac.pem'));
} catch {
  console.error('A ponte ainda não rodou neste computador (não achei o certificado). Ligue ela primeiro.');
  process.exit(1);
}

const req = request({
  host: '127.0.0.1', port: PORT, path: '/api/codigo', method: 'POST',
  ca, servername: 'localhost', headers: { 'x-controle': 'parear', 'content-length': 0 },
  timeout: 5000,
}, (res) => {
  let corpo = '';
  res.on('data', (c) => { corpo += c; });
  res.on('end', () => {
    let dados = {};
    try { dados = JSON.parse(corpo); } catch { /* abaixo */ }
    if (res.statusCode !== 200 || !dados.codigo) {
      console.error(`A ponte recusou: ${dados.erro ?? res.statusCode}`);
      process.exit(1);
    }
    const minutos = Math.round((dados.expira - Date.now()) / 60_000);
    const link = NOME ? `${NOME}.local:${PORT}` : `IP-do-computador:${PORT}`;
    console.log(`
  Código para parear:   ${dados.codigo.slice(0, 3)} ${dados.codigo.slice(3)}
  Vale ${minutos} minutos e serve para um celular só.

  1. No celular (no Wi-Fi de casa), abra  http://${link}
  2. Na primeira vez, instale o certificado como a página explica.
  3. Abra o controle e digite o código.

  Impressão digital do certificado (confira se é a mesma que o celular mostra):
  ${dados.impressao}
`);
  });
});
req.on('timeout', () => req.destroy(new Error('sem resposta')));
req.on('error', (e) => {
  console.error(`Não consegui falar com a ponte em https://localhost:${PORT} (${e.code ?? e.message}). Ela está ligada?`);
  process.exit(1);
});
req.end();
