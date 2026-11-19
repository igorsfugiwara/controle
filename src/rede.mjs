// Endereços: quais IPs são "de casa" e qual nome o navegador usou para chegar aqui.
import { networkInterfaces } from 'node:os';

/** IP de rede doméstica (10/8, 172.16/12, 192.168/16). */
export function ipPrivado(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip ?? ''));
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** IPs do computador na rede de casa (sem a rede virtual do libvirt). */
export function ipsDaRede() {
  return [...new Set(Object.values(networkInterfaces()).flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal && ipPrivado(n.address) && !n.address.startsWith('192.168.122.'))
    .map((n) => n.address))];
}

/** "controle.local:8787" → "controle.local"; "[::1]:8787" → "::1". */
export function nomeDoHost(host) {
  const h = String(host ?? '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']'));
  return h.replace(/:\d+$/, '');
}

export function ehLoopback(endereco) {
  return endereco === '127.0.0.1' || endereco === '::1' || endereco === '::ffff:127.0.0.1';
}
