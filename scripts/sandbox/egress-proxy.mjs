#!/usr/bin/env node

/**
 * Zero-dependency HTTP / HTTPS CONNECT egress allowlist proxy for Grimnir Safe Turbo Sandboxes (ADR-010).
 *
 * - No TLS MITM: filters CONNECT tunnel targets by host:port and forwards raw TCP bytes.
 * - Modes:
 *     - enforce: returns 403 Forbidden for any host:port not on the allowlist.
 *     - audit:   allows traffic while logging `would_block` events so Pilot #1 can calibrate hostnames.
 *
 * Usage:
 *   node scripts/sandbox/egress-proxy.mjs --port 18080 --mode enforce --allow github.com:443,api.github.com:443
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

export const DEV_ALLOWLIST_HOSTS = Object.freeze([
  'github.com:443',
  'api.github.com:443',
  'objects.githubusercontent.com:443',
  'raw.githubusercontent.com:443',
  'release-assets.githubusercontent.com:443',
  '*.actions.githubusercontent.com:443',
  'registry.npmjs.org:443',
  'pypi.org:443',
  'files.pythonhosted.org:443',
  'api.anthropic.com:443',
  'api.openai.com:443',
  'generativelanguage.googleapis.com:443',
  // Antigravity Remote-SSH account & Hub endpoints (calibrated from Pilot #1 audit log, GRIM-271)
  'oauth2.googleapis.com:443',
  'aicode.googleapis.com:443',
  'daily-cloudcode-pa.googleapis.com:443',
  'businessaicode.googleapis.com:443',
  'jetski-webchannel.googleapis.com:443',
  'www.googleapis.com:443',
  'storage.googleapis.com:443',
  'lh3.googleusercontent.com:443',
  'play.googleapis.com:443',
]);

export function parseAllowRule(raw) {
  const trimmed = String(raw || '').trim().toLowerCase();
  if (!trimmed) return null;
  let host = trimmed;
  let port = null;
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > 0 && /^\d+$/.test(trimmed.slice(lastColon + 1))) {
    host = trimmed.slice(0, lastColon);
    port = Number.parseInt(trimmed.slice(lastColon + 1), 10);
  }
  const wildcard = host.startsWith('*.');
  const suffix = wildcard ? host.slice(2) : host;
  if (!suffix || /\s/.test(suffix)) return null;
  return { raw: trimmed, host, wildcard, suffix, port };
}

export function isAllowedTarget(targetHost, targetPort, rules) {
  const host = String(targetHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const port = Number(targetPort);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return false;
  for (const rule of rules) {
    if (rule.port !== null && rule.port !== port) continue;
    if (rule.wildcard) {
      if (host.endsWith(`.${rule.suffix}`) && host.length > rule.suffix.length + 1) return true;
    } else if (host === rule.suffix) {
      return true;
    }
  }
  return false;
}

function parseAuthority(authority, defaultPort = 443) {
  const value = String(authority || '').trim();
  if (!value) return null;
  if (value.startsWith('[')) {
    const close = value.indexOf(']');
    if (close < 0) return null;
    const host = value.slice(1, close);
    const rest = value.slice(close + 1);
    const port = rest.startsWith(':') ? Number.parseInt(rest.slice(1), 10) : defaultPort;
    return Number.isInteger(port) ? { host, port } : null;
  }
  const colon = value.lastIndexOf(':');
  if (colon > 0) {
    const host = value.slice(0, colon);
    const port = Number.parseInt(value.slice(colon + 1), 10);
    return Number.isInteger(port) ? { host, port } : null;
  }
  return { host: value, port: defaultPort };
}

export function createEgressProxy({
  mode = 'enforce',
  allow = [],
  profile = 'default',
  onEvent = null,
} = {}) {
  if (mode !== 'enforce' && mode !== 'audit') {
    throw new Error(`Invalid egress proxy mode: ${mode}`);
  }
  const rules = allow.map(parseAllowRule).filter(Boolean);
  const emit = (event) => {
    const payload = { ts: new Date().toISOString(), profile, mode, ...event };
    if (typeof onEvent === 'function') onEvent(payload);
    else process.stderr.write(`${JSON.stringify(payload)}\n`);
  };

  const server = http.createServer((req, res) => {
    let target;
    try {
      const parsed = new URL(req.url);
      target = {
        host: parsed.hostname,
        port: parsed.port ? Number.parseInt(parsed.port, 10) : (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
      };
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad Request: absolute URI required\n');
      return;
    }

    const allowed = isAllowedTarget(target.host, target.port, rules);
    if (!allowed) {
      if (mode === 'enforce') {
        emit({ action: 'blocked', method: req.method, host: target.host, port: target.port });
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end(`Forbidden by Grimnir egress policy (${profile}): ${target.host}:${target.port}\n`);
        return;
      }
      emit({ action: 'would_block', method: req.method, host: target.host, port: target.port });
    } else {
      emit({ action: 'allowed', method: req.method, host: target.host, port: target.port });
    }

    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    const upstream = http.request(
      { host: target.host, port: target.port, method: req.method, path: target.path, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode || 502, upRes.headers);
        upRes.pipe(res);
      },
    );
    upstream.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end(`Bad Gateway: ${err.message}\n`);
      }
    });
    req.pipe(upstream);
  });

  server.on('connect', (req, clientSocket, head) => {
    const target = parseAuthority(req.url, 443);
    if (!target) {
      clientSocket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const allowed = isAllowedTarget(target.host, target.port, rules);
    if (!allowed) {
      if (mode === 'enforce') {
        emit({ action: 'blocked', method: 'CONNECT', host: target.host, port: target.port });
        clientSocket.write(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nForbidden by Grimnir egress policy (${profile}): ${target.host}:${target.port}\r\n`);
        clientSocket.destroy();
        return;
      }
      emit({ action: 'would_block', method: 'CONNECT', host: target.host, port: target.port });
    } else {
      emit({ action: 'allowed', method: 'CONNECT', host: target.host, port: target.port });
    }

    const upstream = net.connect(target.port, target.host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });

    upstream.on('error', () => {
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      clientSocket.destroy();
    });
    clientSocket.on('error', () => upstream.destroy());
  });

  return server;
}

if (process.argv[1] && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  let host = '127.0.0.1';
  let port = 18080;
  let mode = 'enforce';
  let profile = 'default';
  let allow = [...DEV_ALLOWLIST_HOSTS];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--host' && args[i + 1]) { host = args[i + 1]; i += 1; }
    else if (args[i] === '--port' && args[i + 1]) { port = Number.parseInt(args[i + 1], 10); i += 1; }
    else if (args[i] === '--mode' && args[i + 1]) { mode = args[i + 1]; i += 1; }
    else if (args[i] === '--profile' && args[i + 1]) { profile = args[i + 1]; i += 1; }
    else if (args[i] === '--allow' && args[i + 1]) { allow = args[i + 1].split(',').filter(Boolean); i += 1; }
  }
  const server = createEgressProxy({ mode, allow, profile });
  server.listen(port, host, () => {
    process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), event: 'listening', host, port, mode, profile, rules: allow.length })}\n`);
  });
}
