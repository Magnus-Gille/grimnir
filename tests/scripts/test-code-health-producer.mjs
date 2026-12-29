#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateObjective } from '../../scripts/lib/code-health-objective.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const SCHEMA_PATH = path.join(REPO_ROOT, 'docs', 'code-health-objective-v1.schema.json');

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grimnir-code-health-test-'));
try {
  execFileSync(
    process.execPath,
    ['scripts/code-health/generate.mjs', '--out', outDir, '--skip-coverage', '--skip-ci'],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, GITHUB_RUN_ID: '424242', GITHUB_RUN_ATTEMPT: '1' },
      stdio: 'pipe',
    }
  );

  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  const evidenceIndex = JSON.parse(fs.readFileSync(path.join(outDir, 'evidence-index.json'), 'utf8'));
  const snapshot = JSON.parse(fs.readFileSync(path.join(outDir, 'snapshots', 'grimnir.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));

  assert.deepEqual(
    Object.keys(manifest).sort(),
    ['commit_sha', 'contract_version', 'evidence_index', 'repo_name', 'repo_owner', 'snapshots']
  );
  assert.equal(manifest.repo_owner, 'Magnus-Gille');
  assert.equal(manifest.repo_name, 'grimnir');
  assert.deepEqual(manifest.snapshots, ['snapshots/grimnir.json']);
  assert.equal(manifest.evidence_index, 'evidence-index.json');

  const result = validateObjective(schema, snapshot);
  assert.equal(result.valid, true, JSON.stringify(result));

  assert.equal(snapshot.metrics.complex_functions.status, 'measured');
  assert.equal(snapshot.metrics.complex_functions.source.run_ref, 'ref:github-run-424242-attempt-1');
  assert.ok(snapshot.metrics.complex_functions.payload.eligible_functions > 50);
  assert.equal(snapshot.metrics.unused_candidates.status, 'unknown');
  assert.equal(snapshot.metrics.confirmed_regressions.status, 'unknown');

  const allowedKinds = new Set(['artifact-file', 'source', 'github-run']);
  for (const [ref, entry] of Object.entries(evidenceIndex.refs)) {
    assert.ok(ref.startsWith('ref:'), `invalid ref key: ${ref}`);
    assert.ok(allowedKinds.has(entry.kind), `invalid evidence kind for ${ref}: ${entry.kind}`);
    if (entry.kind === 'artifact-file') {
      assert.ok(fs.existsSync(path.join(outDir, entry.path)), `missing artifact file ${entry.path}`);
    }
  }

  console.log('code-health producer smoke test passed');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
