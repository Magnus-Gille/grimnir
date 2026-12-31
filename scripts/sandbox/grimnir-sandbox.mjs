#!/usr/bin/env node

/**
 * Grimnir Safe Turbo Sandbox launcher & validator (ADR-010, GRIM-270).
 *
 * Manages 100% OSS Lima-hosted per-project containers with:
 *   - Centralized deny-by-default capability profiles in grimnir/sandboxes/<repo>.json
 *   - Scoped secrets read from agent.keychain-db (never login.keychain-db)
 *   - Loopback SSH Host entries in ~/.ssh/config.d/grimnir-sandboxes (for Antigravity, IDEs & CLIs)
 *   - Internal container network + HTTP/CONNECT egress allowlist proxy (audit | enforce)
 *
 * Usage:
 *   node scripts/sandbox/grimnir-sandbox.mjs validate [repo]
 *   node scripts/sandbox/grimnir-sandbox.mjs list
 *   node scripts/sandbox/grimnir-sandbox.mjs up <repo> [profile] [--turbo] [--egress-mode=audit|enforce] [--dry-run]
 *   node scripts/sandbox/grimnir-sandbox.mjs down <repo> [profile]
 *   node scripts/sandbox/grimnir-sandbox.mjs ssh <repo> [profile]
 *   node scripts/sandbox/grimnir-sandbox.mjs verify <repo> [profile]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateSchema } from '../lib/code-health-schema.mjs';
import { DEV_ALLOWLIST_HOSTS } from './egress-proxy.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '../..');
export const SANDBOXES_DIR = path.join(REPO_ROOT, 'sandboxes');
export const SCHEMA_PATH = path.join(REPO_ROOT, 'docs', 'sandbox-profile-v1.schema.json');
export const LIMA_INSTANCE = 'grimnir-sandbox-host';
export const BASE_IMAGE = 'grimnir-sandbox:v1';
export const ISOLATED_NETWORK = 'grimnir-isolated';
const SSH_PORT_BASE = 22200;
const SSH_PORT_SPAN = 100;

export function validateSandboxManifest(manifest, schema = null) {
  const activeSchema = schema || JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const envelopeSchema = {
    type: 'object',
    additionalProperties: false,
    required: activeSchema.required,
    properties: {
      schema_version: activeSchema.properties.schema_version,
      repository: activeSchema.properties.repository,
      default_profile: activeSchema.properties.default_profile,
      profiles: { type: 'object' },
    },
  };
  const envelopeCheck = { ...manifest, profiles: manifest && typeof manifest.profiles === 'object' && !Array.isArray(manifest.profiles) ? {} : manifest?.profiles };
  const schemaErrors = validateSchema(
    { ...envelopeSchema, properties: { ...envelopeSchema.properties, profiles: { type: 'object', additionalProperties: false, properties: {} } } },
    envelopeCheck,
  );
  if (schemaErrors.length > 0) {
    return { valid: false, schemaErrors, semanticErrors: [] };
  }

  const profileSchema = {
    ...activeSchema.$defs.profile,
    $defs: activeSchema.$defs,
  };
  const profileErrors = [];
  for (const [name, profile] of Object.entries(manifest.profiles)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) {
      profileErrors.push(`$.profiles.${name}: invalid profile name`);
      continue;
    }
    for (const err of validateSchema(profileSchema, profile)) {
      profileErrors.push(err.replace(/^\$/, `$.profiles.${name}`));
    }
  }
  if (profileErrors.length > 0) {
    return { valid: false, schemaErrors: profileErrors, semanticErrors: [] };
  }

  const semanticErrors = [];
  if (!Object.prototype.hasOwnProperty.call(manifest.profiles, manifest.default_profile)) {
    semanticErrors.push(`$.default_profile: "${manifest.default_profile}" is not defined in profiles`);
  }

  for (const [name, profile] of Object.entries(manifest.profiles)) {
    const p = `$.profiles.${name}`;
    if (profile.turbo_allowed && profile.m5 === 'host-ops') {
      semanticErrors.push(`${p}: turbo_allowed cannot be true when m5 is "host-ops"`);
    }
    if (profile.turbo_allowed && profile.remote_hosts.length > 0) {
      semanticErrors.push(`${p}: turbo_allowed cannot be true when remote_hosts is non-empty`);
    }
    if (profile.secrets.keychain !== 'agent.keychain-db') {
      semanticErrors.push(`${p}.secrets.keychain: must be "agent.keychain-db" (never login.keychain-db)`);
    }
    if (profile.git_github.mode === 'repo-scoped-pat') {
      if (!profile.git_github.token_env) {
        semanticErrors.push(`${p}.git_github.token_env: required when mode is "repo-scoped-pat"`);
      } else if (!profile.secrets.inject_env.includes(profile.git_github.token_env)) {
        semanticErrors.push(`${p}.secrets.inject_env: must include "${profile.git_github.token_env}" for repo-scoped-pat`);
      }
    }
    if (profile.m5 === 'none' && profile.secrets.inject_env.includes('M5_API_KEY')) {
      semanticErrors.push(`${p}.secrets.inject_env: cannot inject M5_API_KEY when m5 is "none"`);
    }
  }

  return {
    valid: semanticErrors.length === 0,
    schemaErrors: [],
    semanticErrors,
  };
}

export function deterministicSshPort(repoName, profileName) {
  const digest = crypto.createHash('sha256').update(`${repoName}:${profileName}`).digest();
  return SSH_PORT_BASE + (digest.readUInt16BE(0) % SSH_PORT_SPAN);
}

export function allocateSshPort(repoName, profileName, alias, sshConfigPath) {
  const usedByOther = new Set();
  if (sshConfigPath && fs.existsSync(sshConfigPath)) {
    const content = fs.readFileSync(sshConfigPath, 'utf8');
    const blockRe = /# BEGIN grimnir-sandbox (\S+)\n([\s\S]*?)# END grimnir-sandbox \1/g;
    let m;
    while ((m = blockRe.exec(content)) !== null) {
      const blockAlias = m[1];
      const portMatch = m[2].match(/^\s*Port\s+(\d+)/m);
      if (!portMatch) continue;
      const p = Number.parseInt(portMatch[1], 10);
      if (blockAlias === alias) return p;
      usedByOther.add(p);
    }
  }
  const base = deterministicSshPort(repoName, profileName);
  for (let offset = 0; offset < SSH_PORT_SPAN; offset += 1) {
    const candidate = SSH_PORT_BASE + (((base - SSH_PORT_BASE) + offset) % SSH_PORT_SPAN);
    if (!usedByOther.has(candidate)) return candidate;
  }
  throw new Error(`No free sandbox SSH ports in range ${SSH_PORT_BASE}-${SSH_PORT_BASE + SSH_PORT_SPAN - 1}`);
}

export function sshHostAlias(repoName, profileName, defaultProfile) {
  return profileName === defaultProfile
    ? `sandbox-${repoName}`
    : `sandbox-${repoName}-${profileName}`;
}

export function containerNameFor(repoName, profileName) {
  return `grimnir-sbx-${repoName}-${profileName}`.replace(/[^a-z0-9-]/gi, '-').toLowerCase();
}

export function resolveM5GatewayUrl(env = process.env, homeDir = os.homedir()) {
  const fromEnv = (env.GRIMNIR_M5_GATEWAY_URL || env.M5_GATEWAY_URL || '').trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const cfgPath = path.join(homeDir, '.config', 'm5', 'config.json');
  if (!fs.existsSync(cfgPath)) return '';
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const raw = cfg?.profiles?.antigravity?.publicGatewayUrl
      || cfg?.profiles?.claude?.publicGatewayUrl
      || cfg?.profiles?.codex?.publicGatewayUrl
      || '';
    return String(raw).trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function hostPortFromUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    return `${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)}`;
  } catch {
    return '';
  }
}

export function resolveAllowedEgressHosts(profile, env = process.env, homeDir = os.homedir()) {
  if (profile.network === 'none') return [];
  if (profile.network === 'internet') return ['*'];

  const hosts = [];
  if (profile.network === 'dev-allowlist') {
    hosts.push(...DEV_ALLOWLIST_HOSTS);
  }
  if (profile.m5 === 'inference' || profile.m5 === 'compute') {
    const m5Host = (env.GRIMNIR_M5_INFERENCE_ENDPOINT || '').trim()
      || hostPortFromUrl(resolveM5GatewayUrl(env, homeDir));
    if (m5Host) hosts.push(m5Host);
  }
  if (profile.grimnir_services.includes('tix')) {
    const tixHost = (env.GRIMNIR_TIX_ENDPOINT || 'tickets-mcp.gille.ai:443').trim();
    if (tixHost) hosts.push(tixHost);
  }
  if (profile.grimnir_services.includes('munin-memory')) {
    const muninHost = (env.GRIMNIR_MUNIN_ENDPOINT || 'munin-memory.gille.ai:443').trim();
    if (muninHost) hosts.push(muninHost);
  }
  if (profile.grimnir_services.includes('heimdall-read')) {
    const heimdallHost = (env.GRIMNIR_HEIMDALL_ENDPOINT || '').trim();
    if (heimdallHost) hosts.push(heimdallHost);
  }
  if (Array.isArray(profile.extra_allowed_hosts)) {
    hosts.push(...profile.extra_allowed_hosts);
  }
  return [...new Set(hosts)].sort();
}

export function loadRepoManifest(repoName) {
  const file = path.join(SANDBOXES_DIR, `${repoName}.json`);
  if (!fs.existsSync(file)) {
    throw new Error(`No sandbox manifest found for "${repoName}" at ${file}`);
  }
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const validation = validateSandboxManifest(manifest);
  if (!validation.valid) {
    throw new Error(`Invalid sandbox manifest ${file}: ${JSON.stringify(validation)}`);
  }
  return manifest;
}

export function buildLaunchPlan(repoName, requestedProfile = null, options = {}) {
  const manifest = loadRepoManifest(repoName);
  const profileName = requestedProfile || manifest.default_profile;
  const profile = manifest.profiles[profileName];
  if (!profile) {
    throw new Error(`Profile "${profileName}" not found in sandboxes/${repoName}.json`);
  }
  if (options.turbo && !profile.turbo_allowed) {
    throw new Error(`Profile "${repoName}:${profileName}" prohibits Turbo mode (turbo_allowed=false).`);
  }

  const egressMode = options.egressMode || profile.egress_mode;
  if (egressMode !== 'audit' && egressMode !== 'enforce') {
    throw new Error(`Invalid egress mode "${egressMode}" (expected audit or enforce)`);
  }

  const alias = sshHostAlias(repoName, profileName, manifest.default_profile);
  const containerName = containerNameFor(repoName, profileName);
  const homeDir = options.homeDir || os.homedir();
  const keyPath = path.join(homeDir, '.config', 'grimnir-sandbox', 'keys', `${repoName}_${profileName}_ed25519`);
  const sshConfigPath = path.join(homeDir, '.ssh', 'config.d', 'grimnir-sandboxes');
  const port = allocateSshPort(repoName, profileName, alias, sshConfigPath);

  const multiRepos = Array.isArray(profile.filesystem.repos) && profile.filesystem.repos.length > 0
    ? profile.filesystem.repos
    : null;

  const mounts = [];
  const nodeModulesVolumes = [];
  const venvVolumes = [];
  if (multiRepos) {
    for (const r of multiRepos) {
      mounts.push({
        source: `/mnt/grimnir-repos/${r}`,
        target: `/workspace/${r}`,
        readonly: !profile.filesystem.repo_rw,
      });
      if (profile.filesystem.worktrees_rw) {
        mounts.push({
          source: `/mnt/grimnir-repos/${r}-worktrees`,
          target: `/workspace-worktrees/${r}`,
          readonly: false,
          optional: true,
        });
      }
      nodeModulesVolumes.push({
        volume: `${containerName}-${r}-node-modules`.replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
        target: `/workspace/${r}/node_modules`,
        requireAnyFile: [`/mnt/grimnir-repos/${r}/package.json`],
      });
      venvVolumes.push({
        volume: `${containerName}-${r}-venv`.replace(/[^a-z0-9-]/gi, '-').toLowerCase(),
        target: `/workspace/${r}/.venv`,
        requireAnyFile: [
          `/mnt/grimnir-repos/${r}/pyproject.toml`,
          `/mnt/grimnir-repos/${r}/requirements.txt`,
        ],
        requireAnyDir: [`/mnt/grimnir-repos/${r}/.venv`],
      });
    }
  } else {
    mounts.push({
      source: `/mnt/grimnir-repos/${repoName}`,
      target: '/workspace',
      readonly: !profile.filesystem.repo_rw,
    });
    if (profile.filesystem.worktrees_rw) {
      mounts.push({
        source: `/mnt/grimnir-repos/${repoName}-worktrees`,
        target: '/workspace-worktrees',
        readonly: false,
        optional: true,
      });
    }
    nodeModulesVolumes.push({
      volume: `${containerName}-node-modules`,
      target: '/workspace/node_modules',
      requireAnyFile: null,
    });
    venvVolumes.push({
      volume: `${containerName}-venv`,
      target: '/workspace/.venv',
      requireAnyFile: [
        `/mnt/grimnir-repos/${repoName}/pyproject.toml`,
        `/mnt/grimnir-repos/${repoName}/requirements.txt`,
      ],
      requireAnyDir: [`/mnt/grimnir-repos/${repoName}/.venv`],
    });
  }

  const networkMode = profile.network === 'none'
    ? 'none'
    : (profile.network === 'internet' ? 'bridge' : ISOLATED_NETWORK);
  const allowedHosts = resolveAllowedEgressHosts(profile, options.env, homeDir);
  const m5GatewayUrl = (profile.m5 === 'inference' || profile.m5 === 'compute')
    ? resolveM5GatewayUrl(options.env, homeDir)
    : '';
  const proxyPort = 18000 + (port - SSH_PORT_BASE);

  const sshConfigBlock = [
    `# BEGIN grimnir-sandbox ${alias}`,
    `Host ${alias}`,
    '  HostName 127.0.0.1',
    `  Port ${port}`,
    '  User agent',
    `  ProxyCommand limactl shell ${LIMA_INSTANCE} -- nerdctl exec -i ${containerName} /usr/sbin/sshd -i`,
    `  IdentityFile ${keyPath}`,
    '  IdentitiesOnly yes',
    '  StrictHostKeyChecking accept-new',
    '  UserKnownHostsFile ~/.config/grimnir-sandbox/known_hosts',
    `# END grimnir-sandbox ${alias}`,
  ].join('\n');

  return {
    repository: manifest.repository,
    profileName,
    profile,
    limaInstance: LIMA_INSTANCE,
    containerName,
    stateVolume: `${containerName}-gemini`,
    nodeModulesVolume: `${containerName}-node-modules`,
    nodeModulesVolumes,
    venvVolumes,
    image: BASE_IMAGE,
    ssh: { alias, host: '127.0.0.1', port, keyPath, sshConfigPath, sshConfigBlock },
    mounts,
    network: {
      tier: profile.network,
      containerNetwork: networkMode,
      egressMode,
      proxyPort,
      allowedHosts,
    },
    secrets: {
      keychain: profile.secrets.keychain,
      injectEnv: [...profile.secrets.inject_env],
    },
    m5GatewayUrl,
    nestedSandbox: profile.nested_sandbox === true,
  };
}

function upsertSshConfig(sshConfigPath, alias, block) {
  fs.mkdirSync(path.dirname(sshConfigPath), { recursive: true, mode: 0o700 });
  const existing = fs.existsSync(sshConfigPath) ? fs.readFileSync(sshConfigPath, 'utf8') : '';
  const pattern = new RegExp(`# BEGIN grimnir-sandbox ${alias}[\\s\\S]*?# END grimnir-sandbox ${alias}\\n?`, 'g');
  const cleaned = existing.replace(pattern, '').trimEnd();
  const next = cleaned ? `${cleaned}\n\n${block}\n` : `${block}\n`;
  fs.writeFileSync(sshConfigPath, next, { encoding: 'utf8', mode: 0o600 });
}

function ensureSandboxKey(keyPath) {
  if (fs.existsSync(keyPath)) return;
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', `grimnir-sandbox:${path.basename(keyPath)}`, '-f', keyPath], {
    stdio: 'pipe',
  });
  fs.chmodSync(keyPath, 0o600);
}

function readAgentKeychainSecret(secretName, homeDir = os.homedir()) {
  const keychainPath = path.join(homeDir, 'Library', 'Keychains', 'agent.keychain-db');
  if (keychainPath.includes('login.keychain')) {
    throw new Error('Refusing to read login.keychain-db');
  }
  if (!fs.existsSync(keychainPath)) return '';
  const proc = spawnSync('security', ['find-generic-password', '-s', `grimnir-sandbox:${secretName}`, '-w', keychainPath], {
    encoding: 'utf8',
  });
  return proc.status === 0 ? proc.stdout.trim() : '';
}

function ensureLimaAvailable() {
  const proc = spawnSync('limactl', ['--version'], { encoding: 'utf8' });
  if (proc.status !== 0) {
    throw new Error('limactl is not installed. Install 100% OSS Lima first: brew install lima');
  }
}

function runUp(plan) {
  ensureLimaAvailable();
  ensureSandboxKey(plan.ssh.keyPath);
  upsertSshConfig(plan.ssh.sshConfigPath, plan.ssh.alias, plan.ssh.sshConfigBlock);

  const listProc = spawnSync('limactl', ['list', '--json'], { encoding: 'utf8' });
  const exists = (listProc.stdout || '').includes(`"name":"${LIMA_INSTANCE}"`);
  if (!exists) {
    execFileSync('limactl', ['start', '--name', LIMA_INSTANCE, '--tty=false', path.join(__dirname, 'lima-host.yaml')], {
      stdio: 'inherit',
    });
  } else {
    execFileSync('limactl', ['start', LIMA_INSTANCE], { stdio: 'inherit' });
  }

  // Ensure isolated container network exists inside Lima
  let proxyUrl = null;
  const sidecarName = plan.containerName.replace('grimnir-sbx-', 'grimnir-egress-');
  if (plan.network.containerNetwork === ISOLATED_NETWORK) {
    spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'network', 'create', '--internal', ISOLATED_NETWORK], {
      stdio: 'pipe',
    });
    spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'rm', '-f', sidecarName], { stdio: 'pipe' });
    const allowArg = plan.network.allowedHosts.join(',');
    execFileSync(
      'limactl',
      ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'run', '-d',
        '--name', sidecarName,
        '--network', 'bridge',
        '--network', ISOLATED_NETWORK,
        '-v', '/mnt/grimnir-repos/grimnir/scripts/sandbox/egress-proxy.mjs:/egress-proxy.mjs:ro',
        plan.image,
        'node', '/egress-proxy.mjs',
        '--host', '0.0.0.0',
        '--port', String(plan.network.proxyPort),
        '--mode', plan.network.egressMode,
        '--profile', `${plan.repository.name}:${plan.profileName}`,
        ...(allowArg ? ['--allow', allowArg] : []),
      ],
      { stdio: 'inherit' },
    );
    const inspectOut = execFileSync(
      'limactl',
      ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'inspect', sidecarName],
      { encoding: 'utf8' },
    );
    const inspected = JSON.parse(inspectOut);
    const proxyIp = inspected?.[0]?.NetworkSettings?.Networks?.[ISOLATED_NETWORK]?.IPAddress;
    if (!proxyIp) {
      throw new Error(`Failed to resolve ${ISOLATED_NETWORK} IP for egress sidecar ${sidecarName}`);
    }
    proxyUrl = `http://${proxyIp}:${plan.network.proxyPort}`;
  }

  // Remove any prior container with the same name for idempotent startup
  spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'rm', '-f', plan.containerName], {
    stdio: 'pipe',
  });

  // Clear stale host key for this loopback port so image rebuilds never trigger SSH warnings
  const knownHostsPath = path.join(os.homedir(), '.config', 'grimnir-sandbox', 'known_hosts');
  if (fs.existsSync(knownHostsPath)) {
    spawnSync('ssh-keygen', ['-R', `[127.0.0.1]:${plan.ssh.port}`, '-f', knownHostsPath], { stdio: 'pipe' });
  }

  // Ensure persistent per-sandbox volumes (isolated inside Lima):
  //   - /home/agent/.gemini: preserves Antigravity conversations & login across restarts
  //   - node_modules volumes: isolate Linux ARM64 ELF native addons from macOS Mach-O binaries (GRIM-276)
  //   - .venv volumes: isolate Linux Python virtualenvs from macOS .venv binaries (GRIM-287)
  spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'volume', 'create', plan.stateVolume], { stdio: 'pipe' });
  const activeOverlayVolumes = [];
  for (const ov of [...plan.nodeModulesVolumes, ...(plan.venvVolumes || [])]) {
    let needed = !ov.requireAnyFile && !ov.requireAnyDir;
    if (!needed && Array.isArray(ov.requireAnyFile)) {
      for (const f of ov.requireAnyFile) {
        if (spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'test', '-f', f], { stdio: 'pipe' }).status === 0) {
          needed = true;
          break;
        }
      }
    }
    if (!needed && Array.isArray(ov.requireAnyDir)) {
      for (const d of ov.requireAnyDir) {
        if (spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'test', '-d', d], { stdio: 'pipe' }).status === 0) {
          needed = true;
          break;
        }
      }
    }
    if (!needed) continue;
    spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'volume', 'create', ov.volume], { stdio: 'pipe' });
    activeOverlayVolumes.push(ov);
  }

  // Build nerdctl run command (nerdctl forbids -d with --rm)
  const pubKey = fs.readFileSync(`${plan.ssh.keyPath}.pub`, 'utf8').trim();
  const args = [
    'shell', LIMA_INSTANCE, '--',
    'nerdctl', 'run', '-d',
    '--name', plan.containerName,
    '--network', plan.network.containerNetwork,
    '-p', `127.0.0.1:${plan.ssh.port}:22`,
    '-v', `${plan.stateVolume}:/home/agent/.gemini`,
    '-e', 'NODE_USE_ENV_PROXY=1',
    '-e', 'GIT_TERMINAL_PROMPT=0',
  ];
  // Opt-in nested unprivileged namespace support (e.g. bwrap for evals tools/sandbox.py, GRIM-288).
  // Container stays non-root, non-privileged, isolated inside Lima VM on grimnir-isolated network.
  if (plan.nestedSandbox) {
    args.push(
      '--security-opt', 'seccomp=unconfined',
      '--security-opt', 'apparmor=unconfined',
      '--security-opt', 'systempaths=unconfined',
    );
  }

  const sshEnvLines = ['NODE_USE_ENV_PROXY=1', 'GIT_TERMINAL_PROMPT=0'];
  if (proxyUrl) {
    args.push('-e', `HTTP_PROXY=${proxyUrl}`, '-e', `HTTPS_PROXY=${proxyUrl}`, '-e', 'NO_PROXY=localhost,127.0.0.1');
    sshEnvLines.push(`HTTP_PROXY=${proxyUrl}`, `HTTPS_PROXY=${proxyUrl}`, 'NO_PROXY=localhost,127.0.0.1');
  }
  if (plan.m5GatewayUrl) {
    args.push('-e', `M5_GATEWAY_URL=${plan.m5GatewayUrl}`, '-e', 'M5_PROFILE=antigravity');
    sshEnvLines.push(`M5_GATEWAY_URL=${plan.m5GatewayUrl}`, 'M5_PROFILE=antigravity');
  }

  let hasMuninToken = false;
  let hasM5Key = false;
  for (const envName of plan.secrets.injectEnv) {
    const val = readAgentKeychainSecret(envName);
    if (val) {
      sshEnvLines.push(`${envName}=${val}`);
      if (envName === 'MUNIN_TOKEN') hasMuninToken = true;
      if (envName === 'M5_API_KEY') hasM5Key = true;
    }
  }

  for (const m of plan.mounts) {
    if (m.optional) {
      const existsProc = spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'test', '-d', m.source], { stdio: 'pipe' });
      if (existsProc.status !== 0) continue;
    }
    args.push('-v', `${m.source}:${m.target}:${m.readonly ? 'ro' : 'rw'}`);
  }
  // Overlay Linux-only node_modules and .venv volumes on top of workspaces (GRIM-276, GRIM-287)
  for (const ov of activeOverlayVolumes) {
    args.push('-v', `${ov.volume}:${ov.target}`);
  }

  args.push(plan.image);
  execFileSync('limactl', args, { stdio: 'inherit' });

  // Inject sandbox-only public key and scoped SSH session environment via stdin (never on argv)
  const chownOverlayCmd = activeOverlayVolumes.length > 0
    ? ` && chown agent:agent ${activeOverlayVolumes.map((ov) => ov.target).join(' ')}`
    : '';
  execFileSync(
    'limactl',
    ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-i', plan.containerName, 'sh', '-lc',
      `printf '%s\\n' ${JSON.stringify(pubKey)} > /home/agent/.ssh/authorized_keys && cat > /home/agent/.ssh/environment && chmod 600 /home/agent/.ssh/authorized_keys /home/agent/.ssh/environment && chown agent:agent /home/agent/.ssh/authorized_keys /home/agent/.ssh/environment && chown -R agent:agent /home/agent/.gemini${chownOverlayCmd}`],
    { input: `${sshEnvLines.join('\n')}\n`, stdio: ['pipe', 'inherit', 'inherit'] },
  );

  // Configure git user.name, user.email, and gh HTTPS credential helper (GRIM-275, GRIM-277)
  const gitName = spawnSync('git', ['config', '--global', '--get', 'user.name'], { encoding: 'utf8' }).stdout?.trim() || '';
  const gitEmail = spawnSync('git', ['config', '--global', '--get', 'user.email'], { encoding: 'utf8' }).stdout?.trim() || '';
  const gitLines = [];
  if (gitName || gitEmail) {
    gitLines.push('[user]');
    if (gitName) gitLines.push(`\tname = ${gitName}`);
    if (gitEmail) gitLines.push(`\temail = ${gitEmail}`);
  }
  gitLines.push(
    '[credential "https://github.com"]',
    '\thelper =',
    '\thelper = !/usr/bin/gh auth git-credential',
    '[credential "https://gist.github.com"]',
    '\thelper =',
    '\thelper = !/usr/bin/gh auth git-credential',
  );
  execFileSync(
    'limactl',
    ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-i', plan.containerName, 'sh', '-lc',
      'cat > /home/agent/.gitconfig && chown agent:agent /home/agent/.gitconfig && chmod 644 /home/agent/.gitconfig'],
    { input: `${gitLines.join('\n')}\n`, stdio: ['pipe', 'inherit', 'inherit'] },
  );

  // Install tix CLI from host when grimnir_services includes tix (GRIM-271)
  if (plan.profile.grimnir_services.includes('tix')) {
    const tixBin = path.join(os.homedir(), '.local', 'bin', 'tix');
    if (fs.existsSync(tixBin)) {
      const tixReal = fs.realpathSync(tixBin);
      const tixLib = path.join(path.dirname(tixReal), 'tix-lib.js');
      execFileSync(
        'limactl',
        ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-i', plan.containerName, 'sh', '-lc', 'cat > /usr/local/bin/tix && chmod 755 /usr/local/bin/tix'],
        { input: fs.readFileSync(tixReal), stdio: ['pipe', 'inherit', 'inherit'] },
      );
      if (fs.existsSync(tixLib)) {
        execFileSync(
          'limactl',
          ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-i', plan.containerName, 'sh', '-lc', 'cat > /usr/local/bin/tix-lib.js && chmod 644 /usr/local/bin/tix-lib.js'],
          { input: fs.readFileSync(tixLib), stdio: ['pipe', 'inherit', 'inherit'] },
        );
      }
    }
  }

  // Install m5 CLI from host + provision Linux protected-profile config & vibe config (GRIM-273, GRIM-278, GRIM-279)
  if (plan.profile.m5 === 'inference' || plan.profile.m5 === 'compute') {
    const m5Which = spawnSync('which', ['m5'], { encoding: 'utf8' }).stdout?.trim() || '';
    if (m5Which && fs.existsSync(m5Which)) {
      const m5Dir = path.dirname(fs.realpathSync(m5Which));
      const tarBuf = execFileSync('tar', ['-cf', '-', '-C', m5Dir, '.']);
      execFileSync(
        'limactl',
        ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-i', plan.containerName, 'sh', '-lc',
          'mkdir -p /usr/local/lib/m5 && tar -xf - -C /usr/local/lib/m5 && ln -sf /usr/local/lib/m5/m5.mjs /usr/local/bin/m5 && chmod 755 /usr/local/lib/m5/m5.mjs'],
        { input: tarBuf, stdio: ['pipe', 'inherit', 'inherit'] },
      );
    }

    // Provision ~/.config/m5/config.json + 0700 credentials/0600 key file (GRIM-278)
    if (plan.m5GatewayUrl && hasM5Key) {
      const m5ConfigJson = JSON.stringify({
        version: 1,
        profiles: { antigravity: { publicGatewayUrl: plan.m5GatewayUrl } },
      }, null, 2);
      execFileSync(
        'limactl',
        ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-u', 'agent', '-i', plan.containerName, 'node', '-e',
          'const fs=require("fs"),path=require("path"),os=require("os"); const cfgText=fs.readFileSync(0,"utf8"); const envTxt=fs.readFileSync("/home/agent/.ssh/environment","utf8"); const m=envTxt.match(/^M5_API_KEY=(.+)$/m); if(!m) process.exit(0); const base=path.join(os.homedir(),".config","m5"); const creds=path.join(base,"credentials"); fs.mkdirSync(path.join(os.homedir(),".config"),{recursive:true,mode:0o700}); fs.mkdirSync(base,{recursive:true,mode:0o700}); fs.mkdirSync(creds,{recursive:true,mode:0o700}); fs.chmodSync(base,0o700); fs.chmodSync(creds,0o700); fs.writeFileSync(path.join(base,"config.json"),cfgText+"\\n",{mode:0o600}); fs.writeFileSync(path.join(creds,"gateway-agent-antigravity"),m[1].trim()+"\\n",{mode:0o600});'],
        { input: m5ConfigJson, stdio: ['pipe', 'inherit', 'inherit'] },
      );
    }

    // Provision ~/.vibe/config.toml routed to M5_GATEWAY_URL/v1 (GRIM-279)
    if (plan.m5GatewayUrl) {
      const hostVibe = path.join(os.homedir(), '.vibe', 'config.toml');
      const apiBase = `${plan.m5GatewayUrl}/v1`;
      let vibeToml;
      if (fs.existsSync(hostVibe)) {
        vibeToml = fs.readFileSync(hostVibe, 'utf8').replace(/^api_base\s*=\s*"[^"]*"/gm, `api_base = "${apiBase}"`);
      } else {
        vibeToml = [
          'active_model = "muse-glimmer-1.5-30b-thinkingless"',
          '',
          '[[providers]]',
          'name = "m5_gateway"',
          `api_base = "${apiBase}"`,
          'api_key_env_var = "M5_API_KEY"',
          'api_style = "openai"',
          'backend = "generic"',
          'tool_result_images = false',
          '',
          '[providers.extra_headers]',
          '"X-Content-Capture" = "none"',
          '"X-M5-Client" = "mistral-vibe"',
          '',
          '[[models]]',
          'name = "muse-glimmer-1.5-30b-thinkingless"',
          'provider = "m5_gateway"',
          'alias = "muse-glimmer-1.5-30b-thinkingless"',
          'temperature = 0.2',
          'input_price = 0.0',
          'output_price = 0.0',
          '',
        ].join('\n');
      }
      execFileSync(
        'limactl',
        ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-u', 'agent', '-i', plan.containerName, 'sh', '-lc',
          'mkdir -p /home/agent/.vibe && cat > /home/agent/.vibe/config.toml && chmod 644 /home/agent/.vibe/config.toml'],
        { input: vibeToml, stdio: ['pipe', 'inherit', 'inherit'] },
      );
    }
  }

  // Write Antigravity + Gemini MCP config for munin-memory from container's ~/.ssh/environment (GRIM-271)
  if (plan.profile.grimnir_services.includes('munin-memory') && hasMuninToken) {
    execFileSync(
      'limactl',
      ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-u', 'agent', plan.containerName, 'node', '-e',
        'const fs=require("fs"),path=require("path"),os=require("os"); const envTxt=fs.readFileSync("/home/agent/.ssh/environment","utf8"); const m=envTxt.match(/^MUNIN_TOKEN=(.+)$/m); if(!m) process.exit(0); const cfg={mcpServers:{"munin-memory":{serverUrl:"https://munin-memory.gille.ai/mcp",headers:{Authorization:"Bearer "+m[1].trim()}}}}; for(const rel of [".gemini/antigravity/mcp_config.json",".gemini/settings.json"]){const f=path.join(os.homedir(),rel); fs.mkdirSync(path.dirname(f),{recursive:true,mode:0o700}); fs.writeFileSync(f,JSON.stringify(cfg,null,2)+"\\n",{mode:0o600});}'],
      { stdio: 'inherit' },
    );
  }

  console.log(`Sandbox ready: ssh ${plan.ssh.alias} (127.0.0.1:${plan.ssh.port})`);
  console.log(`Antigravity / IDE: select SSH Host -> ${plan.ssh.alias}`);
}

function runVerify(plan) {
  ensureLimaAvailable();
  const checkScript = [
    'set -eu',
    'test ! -e "$HOME/Library/Keychains"',
    'test ! -e "/Users"',
    'test ! -e "$HOME/.ssh/id_ed25519"',
    'test ! -e "$HOME/.ssh/id_rsa"',
    'test -d /workspace/.git',
    'echo "SANDBOX_ISOLATION_OK"',
  ].join(' && ');
  const out = execFileSync(
    'limactl',
    ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'exec', '-u', 'agent', plan.containerName, 'sh', '-lc', checkScript],
    { encoding: 'utf8' },
  );
  process.stdout.write(out);
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'list';
  const flags = {
    dryRun: args.includes('--dry-run'),
    turbo: args.includes('--turbo'),
    egressMode: (args.find((a) => a.startsWith('--egress-mode=')) || '').split('=')[1] || null,
  };
  const positional = args.slice(1).filter((a) => !a.startsWith('--'));

  if (cmd === 'list') {
    const files = fs.readdirSync(SANDBOXES_DIR).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort();
    for (const file of files) {
      const m = loadRepoManifest(file.replace(/\.json$/, ''));
      const names = Object.entries(m.profiles).map(([k, v]) => `${k}${v.turbo_allowed ? ' (turbo)' : ' (interactive-only)'}`);
      console.log(`${m.repository.name}: ${names.join(', ')}`);
    }
    return;
  }

  if (cmd === 'validate') {
    const files = positional[0]
      ? [`${positional[0]}.json`]
      : fs.readdirSync(SANDBOXES_DIR).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      const m = JSON.parse(fs.readFileSync(path.join(SANDBOXES_DIR, file), 'utf8'));
      const res = validateSandboxManifest(m);
      if (!res.valid) {
        console.error(`INVALID ${file}:`, JSON.stringify(res, null, 2));
        process.exit(1);
      }
      console.log(`OK ${file} (${Object.keys(m.profiles).join(', ')})`);
    }
    return;
  }

  const repoName = positional[0];
  const profileName = positional[1] || null;
  if (!repoName) {
    console.error('Usage: grimnir-sandbox <up|down|ssh|verify|validate|list> <repo> [profile] [--turbo] [--dry-run]');
    process.exit(2);
  }

  const plan = buildLaunchPlan(repoName, profileName, flags);
  if (cmd === 'up') {
    if (flags.dryRun) {
      console.log(JSON.stringify(plan, null, 2));
      return;
    }
    runUp(plan);
    return;
  }

  if (cmd === 'down') {
    const sidecarName = plan.containerName.replace('grimnir-sbx-', 'grimnir-egress-');
    if (flags.dryRun) {
      console.log(`Would stop containers ${plan.containerName} and ${sidecarName} in ${LIMA_INSTANCE}`);
      return;
    }
    ensureLimaAvailable();
    spawnSync('limactl', ['shell', LIMA_INSTANCE, '--', 'nerdctl', 'rm', '-f', plan.containerName, sidecarName], { stdio: 'inherit' });
    return;
  }

  if (cmd === 'ssh') {
    if (flags.dryRun) {
      console.log(`ssh -F ${plan.ssh.sshConfigPath} ${plan.ssh.alias}`);
      return;
    }
    execFileSync('ssh', ['-F', plan.ssh.sshConfigPath, plan.ssh.alias], { stdio: 'inherit' });
    return;
  }

  if (cmd === 'verify') {
    runVerify(plan);
    return;
  }

  console.error(`Unknown subcommand: ${cmd}`);
  process.exit(2);
}

if (process.argv[1] && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1])) {
  main();
}
