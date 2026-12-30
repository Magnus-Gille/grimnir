#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildLaunchPlan,
  loadRepoManifest,
  validateSandboxManifest,
  REPO_ROOT,
} from '../../scripts/sandbox/grimnir-sandbox.mjs';
import {
  createEgressProxy,
  isAllowedTarget,
  parseAllowRule,
} from '../../scripts/sandbox/egress-proxy.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
assert.equal(path.resolve(__dirname, '../..'), REPO_ROOT);

// 1. Validate committed sandbox manifests
for (const repo of ['gille-inference', '_template']) {
  const manifest = loadRepoManifest(repo);
  const res = validateSandboxManifest(manifest);
  assert.equal(res.valid, true, `${repo} should be valid: ${JSON.stringify(res)}`);
}

// 2. Fail-closed semantic validation
{
  const bad = structuredClone(loadRepoManifest('gille-inference'));
  bad.profiles.ops.turbo_allowed = true;
  const res = validateSandboxManifest(bad);
  assert.equal(res.valid, false, 'turbo_allowed=true with m5=host-ops must fail closed');
  assert.ok(res.semanticErrors.some((e) => e.includes('host-ops')));
}
{
  const bad = structuredClone(loadRepoManifest('gille-inference'));
  bad.profiles.code.secrets.keychain = 'login.keychain-db';
  const res = validateSandboxManifest(bad);
  assert.equal(res.valid, false, 'login.keychain-db must be rejected by schema');
}
{
  const bad = structuredClone(loadRepoManifest('_template'));
  bad.profiles.code.secrets.inject_env.push('M5_API_KEY');
  const res = validateSandboxManifest(bad);
  assert.equal(res.valid, false, 'M5_API_KEY cannot be injected when m5=none');
}

// 3. Launcher plan & --turbo guard
{
  const plan = buildLaunchPlan('gille-inference', 'code', {
    turbo: true,
    homeDir: '/home/example',
    env: { GRIMNIR_M5_GATEWAY_URL: 'https://inference.gille.ai' },
  });
  assert.equal(plan.ssh.alias, 'sandbox-gille-inference');
  assert.equal(plan.stateVolume, 'grimnir-sbx-gille-inference-code-gemini');
  assert.equal(plan.nodeModulesVolume, 'grimnir-sbx-gille-inference-code-node-modules');
  assert.equal(plan.ssh.host, '127.0.0.1');
  assert.ok(plan.ssh.port >= 22200 && plan.ssh.port < 22300);
  assert.equal(plan.secrets.keychain, 'agent.keychain-db');
  assert.equal(plan.network.containerNetwork, 'grimnir-isolated');
  assert.equal(plan.network.egressMode, 'enforce');
  assert.equal(plan.m5GatewayUrl, 'https://inference.gille.ai');
  assert.ok(plan.network.allowedHosts.includes('inference.gille.ai:443'));
  assert.ok(plan.network.allowedHosts.includes('aicode.googleapis.com:443'));
  assert.ok(plan.network.allowedHosts.includes('api.github.com:443'));
  assert.doesNotMatch(JSON.stringify(plan.mounts), /Keychains|\.ssh|Documents/);

  assert.throws(
    () => buildLaunchPlan('gille-inference', 'ops', { turbo: true }),
    /prohibits Turbo mode/,
  );
}

// 4. Allowlist rule matching
{
  const rules = ['api.github.com:443', '*.npmjs.org:443', 'internal.example:8080'].map(parseAllowRule);
  assert.equal(isAllowedTarget('api.github.com', 443, rules), true);
  assert.equal(isAllowedTarget('api.github.com', 80, rules), false);
  assert.equal(isAllowedTarget('registry.npmjs.org', 443, rules), true);
  assert.equal(isAllowedTarget('npmjs.org', 443, rules), false);
  assert.equal(isAllowedTarget('evil.example', 443, rules), false);
}

// 5. Live hermetic HTTP + CONNECT egress proxy tests (enforce + audit)
async function runProxyTests() {
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('TARGET_OK');
  });
  await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = targetServer.address().port;

  const events = [];
  const enforceProxy = createEgressProxy({
    mode: 'enforce',
    profile: 'gille-inference:code',
    allow: [`127.0.0.1:${targetPort}`],
    onEvent: (e) => events.push(e),
  });
  await new Promise((resolve) => enforceProxy.listen(0, '127.0.0.1', resolve));
  const enforcePort = enforceProxy.address().port;

  const auditEvents = [];
  const auditProxy = createEgressProxy({
    mode: 'audit',
    profile: 'gille-inference:code',
    allow: ['api.github.com:443'],
    onEvent: (e) => auditEvents.push(e),
  });
  await new Promise((resolve) => auditProxy.listen(0, '127.0.0.1', resolve));
  const auditPort = auditProxy.address().port;

  try {
    // Allowed CONNECT succeeds
    const allowedStatus = await new Promise((resolve, reject) => {
      const sock = net.connect(enforcePort, '127.0.0.1', () => {
        sock.write(`CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\n\r\n`);
      });
      sock.once('data', (chunk) => {
        sock.destroy();
        resolve(chunk.toString('utf8'));
      });
      sock.on('error', reject);
    });
    assert.match(allowedStatus, /^HTTP\/1\.1 200 Connection Established/);

    // Disallowed CONNECT blocked in enforce mode (403)
    const blockedStatus = await new Promise((resolve, reject) => {
      const sock = net.connect(enforcePort, '127.0.0.1', () => {
        sock.write('CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example:443\r\n\r\n');
      });
      sock.once('data', (chunk) => {
        sock.destroy();
        resolve(chunk.toString('utf8'));
      });
      sock.on('error', reject);
    });
    assert.match(blockedStatus, /^HTTP\/1\.1 403 Forbidden/);
    assert.ok(events.some((e) => e.action === 'blocked' && e.host === 'evil.example' && e.port === 443));

    // Disallowed target allowed in audit mode with would_block event
    const auditStatus = await new Promise((resolve, reject) => {
      const sock = net.connect(auditPort, '127.0.0.1', () => {
        sock.write(`CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\n\r\n`);
      });
      sock.once('data', (chunk) => {
        sock.destroy();
        resolve(chunk.toString('utf8'));
      });
      sock.on('error', reject);
    });
    assert.match(auditStatus, /^HTTP\/1\.1 200 Connection Established/);
    assert.ok(auditEvents.some((e) => e.action === 'would_block' && e.host === '127.0.0.1' && e.port === targetPort));
  } finally {
    enforceProxy.close();
    auditProxy.close();
    targetServer.close();
  }
}

await runProxyTests();

// 6. CLI validate & --dry-run
{
  const out = execFileSync(process.execPath, ['scripts/sandbox/grimnir-sandbox.mjs', 'validate'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.match(out, /OK gille-inference\.json/);
  assert.match(out, /OK _template\.json/);
}

// 7. Complementary macOS host-guard.sh
{
  const guard = path.join(REPO_ROOT, 'scripts/sandbox/host-guard.sh');
  const blocked1 = spawnSync('bash', [guard, 'security delete-keychain login.keychain-db'], { encoding: 'utf8' });
  assert.equal(blocked1.status, 126);
  const blocked2 = spawnSync('bash', [guard, 'rm -f ~/Library/Keychains/login.keychain-db'], { encoding: 'utf8' });
  assert.equal(blocked2.status, 126);
  const blocked3 = spawnSync('bash', [guard, 'security delete-generic-password -s foo'], { encoding: 'utf8' });
  assert.equal(blocked3.status, 126);
  const allowed = spawnSync('bash', [guard, 'git status -sb && npm test'], { encoding: 'utf8' });
  assert.equal(allowed.status, 0);
}

// 8. Ensure Lima host config never mounts home/Keychains/.ssh
{
  const limaYaml = fs.readFileSync(path.join(REPO_ROOT, 'scripts/sandbox/lima-host.yaml'), 'utf8');
  assert.doesNotMatch(limaYaml, /location:\s*["']?~["']?\s*$/m);
  assert.match(limaYaml, /loadDotSSHPubKeys:\s*false/);
  assert.match(limaYaml, /forwardAgent:\s*false/);
}

console.log('sandbox contract, egress proxy, launcher, and host-guard tests: PASS');
