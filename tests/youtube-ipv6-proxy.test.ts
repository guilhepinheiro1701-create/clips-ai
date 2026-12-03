/** The YouTube-only IPv6 proxy, and which yt-dlp runs use it. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import net from 'node:net';
import type { Server } from 'node:http';
import { resetEnvCache } from '@/lib/env';
import { youtubeProxyArgs } from '@/video/ytdlp';

process.env.PROXY_CLIENTS = '127.0.0.0/8';
const proxy = await import('../scripts/youtube-ipv6-proxy.mjs');

describe('what the proxy accepts', () => {
  it('tunnels only to YouTube and Google video hosts', () => {
    for (const host of ['www.youtube.com', 'youtu.be', 'rr3---sn-abc.googlevideo.com', 'i.ytimg.com', 'youtube.com.']) {
      expect(proxy.allowedHost(host)).toBe(true);
    }
    for (const host of ['evil.com', 'youtube.com.evil.com', 'notyoutube.com', '10.21.0.1', 'localhost']) {
      expect(proxy.allowedHost(host)).toBe(false);
    }
  });

  it('serves only its own network', () => {
    expect(proxy.inCidr('10.21.0.12', '10.21.0.0/16')).toBe(true);
    expect(proxy.inCidr('::ffff:10.21.4.2', '10.21.0.0/16')).toBe(true);
    expect(proxy.inCidr('192.168.0.50', '10.21.0.0/16')).toBe(false);
    expect(proxy.inCidr('2804::1', '10.21.0.0/16')).toBe(false);
  });
});

describe('the running proxy', () => {
  let server: Server;
  let port = 0;

  beforeAll(async () => {
    server = proxy.createProxy();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as net.AddressInfo).port;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  const ask = (request: string) =>
    new Promise<string>((resolve) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.write(request));
      let answer = '';
      socket.on('data', (d) => (answer += d));
      socket.on('close', () => resolve(answer));
      socket.on('error', () => resolve(answer));
    });

  it('refuses other sites, other ports and plain requests', async () => {
    expect(await ask('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n')).toMatch(/^HTTP\/1.1 403/);
    expect(await ask('CONNECT www.youtube.com:80 HTTP/1.1\r\nHost: www.youtube.com:80\r\n\r\n')).toMatch(/^HTTP\/1.1 403/);
    expect(await ask('GET http://www.youtube.com/ HTTP/1.1\r\nHost: www.youtube.com\r\nConnection: close\r\n\r\n')).toMatch(/^HTTP\/1.1 405/);
  });
});

describe('which yt-dlp runs use it', () => {
  it('only YouTube links, and only when it is configured', () => {
    process.env.YTDLP_YOUTUBE_PROXY = 'http://10.21.0.1:8796';
    resetEnvCache();
    expect(youtubeProxyArgs('https://www.youtube.com/watch?v=abc')).toEqual(['--proxy', 'http://10.21.0.1:8796']);
    expect(youtubeProxyArgs('https://youtu.be/abc')).toEqual(['--proxy', 'http://10.21.0.1:8796']);
    expect(youtubeProxyArgs('https://www.twitch.tv/videos/1')).toEqual([]);
    delete process.env.YTDLP_YOUTUBE_PROXY;
    resetEnvCache();
    expect(youtubeProxyArgs('https://www.youtube.com/watch?v=abc')).toEqual([]);
  });
});
