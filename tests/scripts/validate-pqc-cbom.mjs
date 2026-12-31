#!/usr/bin/env node
'use strict';

/**
 * Validator for crypto/cbom.yaml (GRIM-285).
 * Zero external dependencies so it runs identically in grimnir CI (Node 22)
 * and can be mirrored in Heimdall (HEIM-140).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const CBOM_PATH = path.join(ROOT, 'crypto/cbom.yaml');
const DOC_PATH = path.join(ROOT, 'docs/pqc-cbom.md');

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (/^-?\d+$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Minimal strict YAML subset parser supporting block mappings, block sequences
 * (of scalars or mappings), and scalar values.
 */
function parseYaml(text) {
  const rawLines = text.split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const indent = line.match(/^ */)[0].length;
    if (indent % 2 !== 0) {
      throw new Error(`Odd indentation at line ${i + 1}`);
    }
    lines.push({ indent, text: line.slice(indent), lineNo: i + 1 });
  }

  let idx = 0;

  function parseBlock(minIndent) {
    if (idx >= lines.length || lines[idx].indent < minIndent) return null;
    const isSeq = lines[idx].text.startsWith('- ');
    if (isSeq) {
      const arr = [];
      const seqIndent = lines[idx].indent;
      while (idx < lines.length && lines[idx].indent === seqIndent && lines[idx].text.startsWith('- ')) {
        const rest = lines[idx].text.slice(2).trim();
        idx += 1;
        if (!rest.includes(':')) {
          arr.push(parseScalar(rest));
          continue;
        }
        const obj = {};
        const colon = rest.indexOf(':');
        const k = rest.slice(0, colon).trim();
        const v = rest.slice(colon + 1).trim();
        if (v === '') {
          obj[k] = parseBlock(seqIndent + 2);
        } else {
          obj[k] = parseScalar(v);
        }
        while (idx < lines.length && lines[idx].indent > seqIndent) {
          const entry = lines[idx];
          const c = entry.text.indexOf(':');
          if (c === -1) throw new Error(`Expected key: value at line ${entry.lineNo}`);
          const mk = entry.text.slice(0, c).trim();
          const mv = entry.text.slice(c + 1).trim();
          idx += 1;
          if (mv === '') {
            obj[mk] = parseBlock(entry.indent + 2);
          } else {
            obj[mk] = parseScalar(mv);
          }
        }
        arr.push(obj);
      }
      return arr;
    }

    const obj = {};
    const mapIndent = lines[idx].indent;
    while (idx < lines.length && lines[idx].indent === mapIndent && !lines[idx].text.startsWith('- ')) {
      const entry = lines[idx];
      const colon = entry.text.indexOf(':');
      if (colon === -1) throw new Error(`Expected key: value at line ${entry.lineNo}`);
      const k = entry.text.slice(0, colon).trim();
      const v = entry.text.slice(colon + 1).trim();
      idx += 1;
      if (v === '') {
        obj[k] = parseBlock(mapIndent + 2);
      } else {
        obj[k] = parseScalar(v);
      }
    }
    return obj;
  }

  return parseBlock(0);
}

function assertUniqueIds(list, label) {
  if (!Array.isArray(list) || list.length === 0) fail(`${label} must be a non-empty list`);
  const seen = new Set();
  for (const item of list) {
    const id = item.id || item.repo;
    if (!id || typeof id !== 'string') fail(`${label} entry missing string id/repo`);
    if (seen.has(id)) fail(`Duplicate id "${id}" in ${label}`);
    seen.add(id);
  }
}

function checkNoPrivateLeaks(rawText) {
  const forbidden = [
    { name: 'private RFC1918 IP', re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/ },
    { name: 'Tailscale CGNAT IP', re: /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/ },
    { name: 'Tailscale MagicDNS hostname', re: /\.ts\.net\b/i },
    { name: 'private key header', re: /BEGIN [A-Z0-9 ]*PRIVATE KEY/ },
  ];
  for (const rule of forbidden) {
    if (rule.re.test(rawText)) {
      fail(`crypto/cbom.yaml contains forbidden ${rule.name}`);
    }
  }
}

function main() {
  if (!fs.existsSync(CBOM_PATH)) fail(`Missing ${CBOM_PATH}`);
  if (!fs.existsSync(DOC_PATH)) fail(`Missing ${DOC_PATH}`);

  const raw = fs.readFileSync(CBOM_PATH, 'utf8');
  checkNoPrivateLeaks(raw);

  let doc;
  try {
    doc = parseYaml(raw);
  } catch (err) {
    fail(`YAML parse error: ${err.message}`);
  }

  if (doc.schema_version !== 'pqc-cbom-v1') fail(`Unexpected schema_version: ${doc.schema_version}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(doc.baseline_date))) fail('baseline_date must be YYYY-MM-DD');

  const policy = doc.policy;
  if (!policy || typeof policy !== 'object') fail('Missing policy block');
  for (const key of ['root_program_deadline', 'nist_disallowed_deadline', 'cloudflare_p384_leaf_target']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(policy[key]))) fail(`policy.${key} must be YYYY-MM-DD`);
  }
  if (!policy.software_floors || typeof policy.software_floors !== 'object') fail('Missing policy.software_floors');
  for (const sw of ['tailscale', 'cloudflared', 'openssh_pq_kex', 'openssh_mldsa', 'openssl']) {
    if (!policy.software_floors[sw]) fail(`Missing policy.software_floors.${sw}`);
  }

  const validNist = new Set(['ok', 'deprecated', 'disallowed_2028']);
  const validSeverity = new Set(['green', 'yellow', 'red']);
  const validCoverage = new Set(['measured', 'scheduled', 'inventoried', 'unmeasured']);

  assertUniqueIds(policy.algorithms, 'policy.algorithms');
  for (const alg of policy.algorithms) {
    if (!validNist.has(alg.nist_status)) fail(`Invalid nist_status "${alg.nist_status}" for ${alg.id}`);
    if (!validSeverity.has(alg.severity)) fail(`Invalid severity "${alg.severity}" for ${alg.id}`);
  }

  assertUniqueIds(doc.endpoints, 'endpoints');
  for (const ep of doc.endpoints) {
    if (!ep.hostname || typeof ep.hostname !== 'string') fail(`Endpoint ${ep.id} missing hostname`);
    if (!Number.isInteger(ep.port) || ep.port <= 0) fail(`Endpoint ${ep.id} missing valid port`);
    if (!validCoverage.has(ep.coverage)) fail(`Endpoint ${ep.id} invalid coverage "${ep.coverage}"`);
  }

  assertUniqueIds(doc.hosts, 'hosts');
  for (const host of doc.hosts) {
    if (!validCoverage.has(host.coverage)) fail(`Host ${host.id} invalid coverage "${host.coverage}"`);
    if (!Array.isArray(host.probes) || host.probes.length === 0) fail(`Host ${host.id} must list probes`);
  }

  assertUniqueIds(doc.signing_and_identities, 'signing_and_identities');
  for (const item of doc.signing_and_identities) {
    if (!validCoverage.has(item.coverage)) fail(`Identity ${item.id} invalid coverage "${item.coverage}"`);
  }

  assertUniqueIds(doc.code_scans, 'code_scans');

  console.log(
    `OK: crypto/cbom.yaml valid (${policy.algorithms.length} algorithms, `
    + `${doc.endpoints.length} endpoints, ${doc.hosts.length} hosts, `
    + `${doc.signing_and_identities.length} identities, ${doc.code_scans.length} code_scans)`
  );
}

main();
