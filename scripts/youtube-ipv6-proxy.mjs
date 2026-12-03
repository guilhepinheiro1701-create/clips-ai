#!/usr/bin/env node
/**
 * An HTTPS proxy for yt-dlp's YouTube requests that leaves over IPv6.
 *
 * Why: YouTube answers some home IPv4 addresses with "Sign in to confirm
 * you're not a bot" while the same home's IPv6 works. Docker gives app
 * containers IPv4 only, so this runs on the host's network instead
 * (network_mode: host) and yt-dlp reaches it with --proxy.
 *
 * Deliberately narrow, since it runs on the host:
 *   - listens on PROXY_BIND only (the apps' internal bridge, not the LAN);
 *   - serves only clients inside PROXY_CLIENTS (a CIDR, e.g. 10.21.0.0/16);
 *   - only CONNECT tunnels, only to port 443, only to YouTube's domains.
 * The tunnel carries TLS end to end; nothing is decrypted here.
 */
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';

const BIND = process.env.PROXY_BIND || '127.0.0.1';
const PORT = Number(process.env.PROXY_PORT || 8796);
const CLIENTS = process.env.PROXY_CLIENTS || '127.0.0.0/8';

export const ALLOWED_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'youtubei.googleapis.com',
  'googlevideo.com',
  'ytimg.com',
  'ggpht.com',
  'google.com',
  'gstatic.com',
];

export function allowedHost(host) {
  const h = String(host).toLowerCase().replace(/\.$/, '');
  return ALLOWED_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
}

function toInt(ip) {
  return ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

/** Is an IPv4 address (or an IPv4-mapped IPv6 one) inside an IPv4 CIDR? */
export function inCidr(address, cidr) {
  const ip = String(address).replace(/^::ffff:/i, '');
  if (!net.isIPv4(ip)) return false;
  const [base, bits] = cidr.split('/');
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (toInt(ip) & mask) === (toInt(base) & mask);
}

/** IPv6 first, which is the point; IPv4 only for a host that has no IPv6. */
async function resolve(host) {
  try {
    return (await dns.lookup(host, { family: 6 })).address;
  } catch {
    return (await dns.lookup(host, { family: 4 })).address;
  }
}

export function createProxy() {
  const server = http.createServer((req, res) => {
    res.writeHead(405, { 'content-type': 'text/plain' }).end('CONNECT only\n');
  });

  server.on('connect', async (req, client, head) => {
    const refuse = (status) => {
      client.end(`HTTP/1.1 ${status}\r\n\r\n`);
    };
    client.on('error', () => client.destroy());

    if (!inCidr(client.remoteAddress ?? '', CLIENTS)) return refuse('403 Forbidden');
    const match = /^([^:]+):(\d+)$/.exec(req.url ?? '');
    if (!match || match[2] !== '443' || !allowedHost(match[1])) return refuse('403 Forbidden');

    let address;
    try {
      address = await resolve(match[1]);
    } catch {
      return refuse('502 Bad Gateway');
    }
    const upstream = net.connect({ host: address, port: 443 }, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.setTimeout(120_000, () => upstream.destroy());
    upstream.on('error', () => {
      if (!client.writableEnded) refuse('502 Bad Gateway');
      client.destroy();
    });
    client.on('close', () => upstream.destroy());
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createProxy().listen(PORT, BIND, () => {
    console.log(`[youtube-ipv6-proxy] listening on ${BIND}:${PORT} for ${CLIENTS}`);
  });
}
