#!/usr/bin/env node

/**
 * Generates an objective v1 Code Health artifact bundle for Magnus-Gille/grimnir
 * using zero external dependencies (Node 22 built-ins + Grimnir's v1 contract).
 *
 * Usage:
 *   node scripts/code-health/generate.mjs --out dist/code-health
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateObjective } from '../lib/code-health-objective.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const SLOTS_PATH = path.join(__dirname, 'slots.json');
const SCHEMA_PATH = path.join(REPO_ROOT, 'docs', 'code-health-objective-v1.schema.json');
const CI_WORKFLOW_REL = '.github/workflows/ci.yml';
const COMPLEXITY_THRESHOLD = 15;
const COMPLEXITY_ANALYZER_VERSION = '1.0.0';
const METRIC_VERSION = 'objective-metrics-v1';
const WINDOW_DAYS = 28;
const DAY_MS = 24 * 60 * 60 * 1000;
const CI_PRIORITY = ['failure', 'infra_failure', 'unknown', 'pending', 'cancelled', 'skipped', 'success'];

const NODE_TEST_SUITES = [
  ['--test', 'scripts/tests/operational-registry.test.js', 'scripts/tests/operational-public-registry.test.js'],
  ['tests/scripts/test-code-health-schema.mjs'],
  ['tests/scripts/test-code-health-policy.mjs'],
  ['tests/scripts/validate-code-health-objective.mjs'],
  ['tests/scripts/validate-code-health-agent.mjs'],
  ['tests/scripts/validate-autonomy-contract.mjs'],
  ['tests/scripts/validate-autonomy-contract-v2.mjs'],
  ['tests/scripts/validate-placement.test.mjs'],
  ['tests/scripts/validate-portability-acceptance.mjs'],
  ['tests/scripts/validate-node-substrate-contract.mjs'],
  ['tests/scripts/validate-maintenance-policy-contract.mjs'],
  ['tests/scripts/validate-physical-agent-control.mjs'],
  ['tests/scripts/validate-operational-observability-contract.mjs'],
  ['tests/scripts/test-system-roi-ledger.mjs'],
  ['tests/scripts/test-github-actions-policy.mjs'],
];

function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function isoSeconds(date = new Date()) {
  return new Date(date).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function parseArgs(argv) {
  let outDir = path.join(REPO_ROOT, 'dist', 'code-health');
  let skipCoverage = false;
  let skipCi = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === '--skip-coverage') {
      skipCoverage = true;
    } else if (argv[i] === '--skip-ci') {
      skipCi = true;
    }
  }
  return { outDir, skipCoverage, skipCi };
}

function listSourceFiles(rootDir) {
  const scriptsRoot = path.join(rootDir, 'scripts');
  const files = [];
  const excludedPrefixes = ['scripts/tests/', 'scripts/test/', 'scripts/code-health/'];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).split(path.sep).join('/');
      if (excludedPrefixes.some((p) => rel === p.slice(0, -1) || rel.startsWith(p))) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
        files.push(rel);
      }
    }
  }
  walk(scriptsRoot);
  return files.sort();
}

function resolveCommitSha() {
  const fromEnv = (process.env.GITHUB_SHA || '').trim();
  if (/^[a-f0-9]{40}$/.test(fromEnv)) return fromEnv;
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'instanceof', 'typeof', 'void', 'delete', 'new', 'do', 'else', 'yield', 'await', 'of',
]);
const REGEX_PREV_PUNCT = new Set([
  '(', '[', '{', ',', ';', ':', '?', '=', '+=', '-=', '*=', '/=', '%=', '&&=', '||=', '??=',
  '!', '~', '+', '-', '*', '/', '%', '&', '|', '^', '<', '>', '<=', '>=', '==', '!=', '===', '!==',
  '&&', '||', '??', '=>', '...',
]);

function canPrecedeRegex(prev) {
  if (!prev) return true;
  if (prev.type === 'id') return REGEX_PREV_KEYWORDS.has(prev.value);
  if (prev.type === 'punct') return REGEX_PREV_PUNCT.has(prev.value);
  return false;
}

function tokenizeJs(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  const templateBraceDepths = [];
  let braceDepth = 0;

  // Strip shebang
  if (source.startsWith('#!')) {
    while (i < len && source[i] !== '\n') i += 1;
  }

  function readTemplateChunk() {
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] === '\n') line += 1;
        i += 2;
        continue;
      }
      if (ch === '`') {
        i += 1;
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        braceDepth += 1;
        templateBraceDepths.push(braceDepth);
        tokens.push({ type: 'punct', value: '${', line });
        return;
      }
      if (ch === '\n') line += 1;
      i += 1;
    }
  }

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }

    // Comments
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }

    // Strings
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const startLine = line;
      i += 1;
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\') {
          if (source[i + 1] === '\n') line += 1;
          i += 2;
          continue;
        }
        if (source[i] === '\n') line += 1;
        i += 1;
      }
      i += 1;
      tokens.push({ type: 'str', value: quote, line: startLine });
      continue;
    }

    // Template literals
    if (ch === '`') {
      const startLine = line;
      i += 1;
      tokens.push({ type: 'str', value: '`', line: startLine });
      readTemplateChunk();
      continue;
    }

    // Closing brace may resume a template literal
    if (ch === '}') {
      if (templateBraceDepths.length > 0 && templateBraceDepths[templateBraceDepths.length - 1] === braceDepth) {
        templateBraceDepths.pop();
        braceDepth -= 1;
        i += 1;
        tokens.push({ type: 'punct', value: '}', line });
        readTemplateChunk();
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      tokens.push({ type: 'punct', value: '}', line });
      i += 1;
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      tokens.push({ type: 'punct', value: '{', line });
      i += 1;
      continue;
    }

    // Regex literal
    if (ch === '/' && canPrecedeRegex(tokens[tokens.length - 1])) {
      const startLine = line;
      i += 1;
      let inClass = false;
      while (i < len) {
        const c = source[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i += 1;
          break;
        } else if (c === '\n') {
          break;
        }
        i += 1;
      }
      while (i < len && /[a-z]/i.test(source[i])) i += 1;
      tokens.push({ type: 'regex', value: '//', line: startLine });
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      tokens.push({ type: 'id', value: source.slice(start, i), line });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[0-9a-fA-FxXoObBn._]/.test(source[i])) i += 1;
      tokens.push({ type: 'num', value: source.slice(start, i), line });
      continue;
    }

    // Multi-char punctuators
    const three = source.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '&&=' || three === '||=' || three === '??=' || three === '...') {
      tokens.push({ type: 'punct', value: three, line });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === '=>' || two === '&&' || two === '||' || two === '??' || two === '?.'
      || two === '==' || two === '!=' || two === '<=' || two === '>='
      || two === '+=' || two === '-=' || two === '*=' || two === '/=' || two === '%='
    ) {
      tokens.push({ type: 'punct', value: two, line });
      i += 2;
      continue;
    }

    tokens.push({ type: 'punct', value: ch, line });
    i += 1;
  }

  return tokens;
}

const NON_METHOD_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'throw', 'typeof',
  'new', 'delete', 'void', 'await', 'yield', 'case', 'else', 'do', 'try', 'finally', 'function',
]);
const METHOD_PREV_TOKENS = new Set(['{', '}', ';', ',', 'static', 'async', 'get', 'set', '*']);
const DECISION_KEYWORDS = new Set(['if', 'for', 'while', 'case', 'catch']);
const DECISION_PUNCTS = new Set(['?', '&&', '||', '??', '&&=', '||=', '??=']);

function analyzeFileComplexity(source) {
  const tokens = tokenizeJs(source);
  const functions = [];
  const stack = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;

  function pushFunction(line, isExpr) {
    const fn = {
      line,
      complexity: 1,
      braceDepth,
      parenDepth,
      bracketDepth,
      isExpr,
    };
    functions.push(fn);
    stack.push(fn);
  }

  function closeEndedExprArrows(tok) {
    while (stack.length > 0 && stack[stack.length - 1].isExpr) {
      const top = stack[stack.length - 1];
      const atBase = braceDepth === top.braceDepth && parenDepth === top.parenDepth && bracketDepth === top.bracketDepth;
      if (atBase && (tok.value === ',' || tok.value === ';')) {
        stack.pop();
        continue;
      }
      if (braceDepth < top.braceDepth || parenDepth < top.parenDepth || bracketDepth < top.bracketDepth) {
        stack.pop();
        continue;
      }
      break;
    }
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    if (tok.type === 'punct' && tok.value === '(') parenDepth += 1;
    else if (tok.type === 'punct' && tok.value === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      closeEndedExprArrows(tok);
    } else if (tok.type === 'punct' && tok.value === '[') bracketDepth += 1;
    else if (tok.type === 'punct' && tok.value === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      closeEndedExprArrows(tok);
    } else if (tok.type === 'punct' && (tok.value === '{' || tok.value === '${')) {
      braceDepth += 1;
    } else if (tok.type === 'punct' && tok.value === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      closeEndedExprArrows(tok);
      while (stack.length > 0 && !stack[stack.length - 1].isExpr && braceDepth < stack[stack.length - 1].braceDepth) {
        stack.pop();
      }
    } else if (tok.type === 'punct' && (tok.value === ',' || tok.value === ';')) {
      closeEndedExprArrows(tok);
    }

    // 1. `function` keyword
    if (tok.type === 'id' && tok.value === 'function') {
      let j = i + 1;
      if (tokens[j] && tokens[j].value === '*') j += 1;
      if (tokens[j] && tokens[j].type === 'id') j += 1;
      if (tokens[j] && tokens[j].value === '(') {
        let depth = 1;
        j += 1;
        while (j < tokens.length && depth > 0) {
          if (tokens[j].value === '(') depth += 1;
          else if (tokens[j].value === ')') depth -= 1;
          j += 1;
        }
        if (tokens[j] && tokens[j].value === '{') {
          // Will enter `{` at index j; push frame expecting braceDepth + 1
          const fn = { line: tok.line, complexity: 1, braceDepth: braceDepth + 1, parenDepth, bracketDepth, isExpr: false };
          functions.push(fn);
          stack.push(fn);
          // Skip parameter list and open brace? No — just mark pending? Better: advance i to j - 1 so `{` increments braceDepth cleanly
          // Actually parameter defaults can't be skipped if they have nested functions, so set braceDepth target = braceDepth + 1 and let normal loop proceed!
          // Wait: if params contain `{}` defaults, braceDepth goes up and back down before body `{`.
          // That's safe because braceDepth returns to original before body `{`, and never goes below `braceDepth + 1` until after body `}` ONLY if we wait until body `{`.
          // Fix: undo immediate push and instead tag token index `j` as a function body start!
          functions.pop();
          stack.pop();
          tokens[j]._fnStartLine = tok.line;
        }
      }
      continue;
    }

    // 2. Method definition: `name(...) {`
    if (
      tok.type === 'id'
      && !NON_METHOD_KEYWORDS.has(tok.value)
      && next && next.value === '('
      && prev && METHOD_PREV_TOKENS.has(prev.value)
    ) {
      let j = i + 2;
      let depth = 1;
      while (j < tokens.length && depth > 0) {
        if (tokens[j].value === '(') depth += 1;
        else if (tokens[j].value === ')') depth -= 1;
        j += 1;
      }
      if (tokens[j] && tokens[j].value === '{') {
        tokens[j]._fnStartLine = tok.line;
      }
    }

    // 3. Arrow function `=>`
    if (tok.type === 'punct' && tok.value === '=>') {
      if (next && next.value === '{') {
        next._fnStartLine = tok.line;
      } else {
        pushFunction(tok.line, true);
      }
      continue;
    }

    // Enter tagged function body `{`
    if (tok._fnStartLine !== undefined) {
      pushFunction(tok._fnStartLine, false);
      continue;
    }

    // Count cyclomatic decision points inside the innermost active function
    if (stack.length > 0) {
      if (
        (tok.type === 'id' && DECISION_KEYWORDS.has(tok.value))
        || (tok.type === 'punct' && DECISION_PUNCTS.has(tok.value))
      ) {
        stack[stack.length - 1].complexity += 1;
      }
    }
  }

  return functions;
}

function measureComplexity(sourceFiles) {
  let eligibleFunctions = 0;
  let aboveThreshold = 0;
  const highFunctions = [];

  for (const rel of sourceFiles) {
    const source = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    const fns = analyzeFileComplexity(source);
    for (const fn of fns) {
      eligibleFunctions += 1;
      if (fn.complexity > COMPLEXITY_THRESHOLD) {
        aboveThreshold += 1;
        highFunctions.push({ file: rel, line: fn.line, complexity: fn.complexity });
      }
    }
  }

  highFunctions.sort((a, b) => b.complexity - a.complexity || a.file.localeCompare(b.file) || a.line - b.line);
  return {
    tool: { name: 'grimnir-js-complexity', version: COMPLEXITY_ANALYZER_VERSION },
    configDigest: sha256(JSON.stringify({
      algorithm: 'cyclomatic-complexity-v1',
      threshold: COMPLEXITY_THRESHOLD,
      analyzer: COMPLEXITY_ANALYZER_VERSION,
    })),
    payload: {
      algorithm: 'cyclomatic-complexity-v1',
      threshold: COMPLEXITY_THRESHOLD,
      eligible_functions: eligibleFunctions,
      above_threshold_functions: aboveThreshold,
    },
    evidence: {
      threshold: COMPLEXITY_THRESHOLD,
      eligible_functions: eligibleFunctions,
      above_threshold_functions: aboveThreshold,
      top: highFunctions.slice(0, 30),
    },
  };
}

function buildLineStarts(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function isExecutableLine(rawLine) {
  const trimmed = rawLine.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/')) return false;
  if (trimmed === '{' || trimmed === '}' || trimmed === '};' || trimmed === ');' || trimmed === '],') return false;
  if (trimmed.startsWith('#!')) return false;
  return true;
}

function measureCoverage(sourceFiles) {
  const covDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grimnir-v8-cov-'));
  try {
    for (const args of NODE_TEST_SUITES) {
      const proc = spawnSync(process.execPath, args, {
        cwd: REPO_ROOT,
        env: { ...process.env, NODE_V8_COVERAGE: covDir },
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
      });
      if (proc.status !== 0) {
        throw new Error(`Coverage test suite failed (${args.join(' ')}): exit ${proc.status}: ${(proc.stderr || proc.stdout || '').slice(0, 400)}`);
      }
    }

    const inventorySet = new Set(sourceFiles);
    const fileLines = new Map();

    for (const entry of fs.readdirSync(covDir)) {
      if (!entry.endsWith('.json')) continue;
      const doc = JSON.parse(fs.readFileSync(path.join(covDir, entry), 'utf8'));
      const scripts = Array.isArray(doc.result) ? doc.result : [];
      for (const script of scripts) {
        if (!script.url || !script.url.startsWith('file://')) continue;
        let filePath;
        try {
          filePath = fileURLToPath(script.url);
        } catch {
          continue;
        }
        const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join('/');
        if (!inventorySet.has(rel)) continue;

        const source = fs.readFileSync(filePath, 'utf8');
        const lines = source.split(/\r?\n/);
        const lineStarts = buildLineStarts(source);
        const execFlags = lines.map(isExecutableLine);

        // Compute per-line max count from this script's V8 ranges
        const ranges = [];
        for (const fn of script.functions || []) {
          for (const r of fn.ranges || []) {
            ranges.push(r);
          }
        }
        ranges.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);

        const scriptLineCounts = new Map();
        for (const range of ranges) {
          const startLine = offsetToLine(lineStarts, range.startOffset);
          const endOffset = Math.max(range.startOffset, range.endOffset - 1);
          const endLine = offsetToLine(lineStarts, endOffset);
          for (let ln = startLine; ln <= endLine; ln += 1) {
            if (!execFlags[ln]) continue;
            scriptLineCounts.set(ln, range.count);
          }
        }

        if (!fileLines.has(rel)) fileLines.set(rel, new Map());
        const acc = fileLines.get(rel);
        for (const [ln, count] of scriptLineCounts.entries()) {
          acc.set(ln, Math.max(acc.get(ln) || 0, count));
        }
      }
    }

    let covered = 0;
    let eligible = 0;
    for (const lineMap of fileLines.values()) {
      for (const hits of lineMap.values()) {
        eligible += 1;
        if (hits > 0) covered += 1;
      }
    }

    const nodeVersion = process.versions.node;
    return {
      tool: { name: 'node-v8-coverage', version: nodeVersion },
      configDigest: sha256(JSON.stringify({ measure: 'lines', node: nodeVersion, suites: NODE_TEST_SUITES })),
      payload: {
        profile_refs: ['ref:coverage-profile-clean'],
        measure: 'lines',
        covered,
        eligible,
        emitted_source_files: fileLines.size,
        eligible_source_files: sourceFiles.length,
        includes_inline_tests: false,
        clean_profiles: true,
        source_inventory: 'complete-declared-inventory',
      },
      evidence: {
        covered,
        eligible,
        emitted_source_files: fileLines.size,
        eligible_source_files: sourceFiles.length,
        suites_run: NODE_TEST_SUITES.length,
      },
    };
  } finally {
    fs.rmSync(covDir, { recursive: true, force: true });
  }
}

function mapConclusion(conclusion, status) {
  if (status && status !== 'completed') return 'pending';
  if (conclusion === 'success') return 'success';
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'action_required') return 'failure';
  if (conclusion === 'cancelled') return 'cancelled';
  if (conclusion === 'skipped' || conclusion === 'neutral') return 'skipped';
  if (conclusion === 'startup_failure' || conclusion === 'stale') return 'infra_failure';
  return 'unknown';
}

async function ghGet(url, token) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'grimnir-code-health-producer/1.0',
    },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}`);
  return res.json();
}

async function measureCiFirstAttempt(owner, repo, observedAtDate) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  if (!token) return null;

  const workflowBytes = fs.readFileSync(path.join(REPO_ROOT, CI_WORKFLOW_REL));
  const workflowConfigDigest = sha256(workflowBytes);
  const windowEndMs = Date.UTC(
    observedAtDate.getUTCFullYear(),
    observedAtDate.getUTCMonth(),
    observedAtDate.getUTCDate()
  );
  const windowStartMs = windowEndMs - WINDOW_DAYS * DAY_MS;
  const windowStart = isoSeconds(windowStartMs);
  const windowEnd = isoSeconds(windowEndMs);

  const rawRuns = [];
  for (let page = 1; page <= 5; page += 1) {
    const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&page=${page}`;
    const body = await ghGet(url, token);
    const items = Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
    for (const run of items) {
      const createdMs = Date.parse(run.created_at);
      if (!Number.isFinite(createdMs)) continue;
      if (createdMs >= windowStartMs && createdMs < windowEndMs) rawRuns.push(run);
    }
    if (items.length < 100) break;
    const oldest = Date.parse(items[items.length - 1].created_at);
    if (Number.isFinite(oldest) && oldest < windowStartMs) break;
  }

  rawRuns.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  const runs = [];
  const runEvidenceRefs = {};
  for (const run of rawRuns) {
    const jobsBody = await ghGet(`https://api.github.com/repos/${owner}/${repo}/actions/runs/${run.id}/attempts/1/jobs?per_page=50`, token);
    const ghJobs = Array.isArray(jobsBody.jobs) ? jobsBody.jobs : [];
    const shellcheckJob = ghJobs.find((j) => String(j.name || '').toLowerCase() === 'shellcheck') || null;
    const testJob = ghJobs.find((j) => String(j.name || '').toLowerCase() === 'test') || null;

    const jobs = [
      {
        job_ref: 'ref:job-shellcheck',
        conclusion: shellcheckJob ? mapConclusion(shellcheckJob.conclusion, shellcheckJob.status) : 'unknown',
      },
      {
        job_ref: 'ref:job-test',
        conclusion: testJob ? mapConclusion(testJob.conclusion, testJob.status) : 'unknown',
      },
    ];
    const overallConclusion = CI_PRIORITY.find((c) => jobs.some((j) => j.conclusion === c)) || 'unknown';
    const runRef = `ref:ci-run-${run.id}`;
    runEvidenceRefs[runRef] = { kind: 'github-run', run_id: run.id, attempt: 1 };
    runs.push({
      run_ref: runRef,
      commit: run.head_sha,
      created_at: isoSeconds(run.created_at),
      attempt: 1,
      latest_attempt: Math.max(1, Number(run.run_attempt) || 1),
      jobs,
      overall_conclusion: overallConclusion,
    });
  }

  return {
    tool: { name: 'github-actions-api', version: '2022-11-28' },
    configDigest: workflowConfigDigest,
    scopeDigest: sha256(JSON.stringify({ branch: 'main', event: 'push', workflow: CI_WORKFLOW_REL, expected_jobs: ['shellcheck', 'test'] })),
    runEvidenceRefs,
    payload: {
      branch: 'main',
      event: 'push',
      workflow_ref: 'ref:workflow-ci-main',
      workflow_config_digest: { algorithm: 'sha256', value: workflowConfigDigest },
      expected_job_refs: ['ref:job-shellcheck', 'ref:job-test'],
      window_start: windowStart,
      window_end: windowEnd,
      runs,
      expected_run_count: runs.length,
      run_inventory_ref: 'ref:ci-run-inventory',
    },
    evidence: { window_start: windowStart, window_end: windowEnd, run_count: runs.length, run_ids: rawRuns.map((r) => r.id) },
  };
}

function unknownMetric(slotRef, unit, observedAt) {
  return {
    slot_ref: slotRef,
    status: 'unknown',
    reason: 'not-collected',
    observed_at: observedAt,
    unit,
    source: null,
    population: null,
    payload: null,
  };
}

function collectRefs(value, out, isRoot = true) {
  if (typeof value === 'string') {
    if (value.startsWith('ref:')) out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, out, false);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (isRoot && k === 'snapshot_id') continue;
      collectRefs(v, out, false);
    }
  }
}

async function main() {
  const { outDir, skipCoverage, skipCi } = parseArgs(process.argv.slice(2));
  const registry = JSON.parse(fs.readFileSync(SLOTS_PATH, 'utf8'));
  const owner = registry.repository.owner;
  const repo = registry.repository.name;
  const commit = resolveCommitSha();
  const observedDate = new Date();
  const observedAt = isoSeconds(observedDate);
  const runId = Math.max(1, Number.parseInt(process.env.GITHUB_RUN_ID || '1', 10) || 1);
  const attempt = Math.max(1, Number.parseInt(process.env.GITHUB_RUN_ATTEMPT || '1', 10) || 1);
  const runRef = `ref:github-run-${runId}-attempt-${attempt}`;

  const slotsByMetric = new Map(registry.slots.map((s) => [s.metric, s]));
  const sourceFiles = listSourceFiles(REPO_ROOT);
  const srcScopeDigest = sha256(JSON.stringify(sourceFiles));

  fs.mkdirSync(path.join(outDir, 'snapshots'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'evidence'), { recursive: true });

  const writeJson = (relPath, data) => {
    const full = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  };

  writeJson('evidence/slots.json', registry);
  writeJson('evidence/inventory.json', { files: sourceFiles, sha256: srcScopeDigest });

  const refs = {
    [runRef]: { kind: 'github-run', run_id: runId, attempt },
    'ref:inventory-src': { kind: 'artifact-file', path: 'evidence/inventory.json' },
  };
  for (const slot of registry.slots) {
    refs[slot.slot_ref] = { kind: 'artifact-file', path: 'evidence/slots.json' };
  }

  const complexity = measureComplexity(sourceFiles);
  writeJson('evidence/complexity.json', complexity.evidence);
  refs['ref:complexity-summary'] = { kind: 'artifact-file', path: 'evidence/complexity.json' };
  const complexSlot = slotsByMetric.get('complex_functions');

  let coverageMetric = unknownMetric(slotsByMetric.get('coverage').slot_ref, 'lines', observedAt);
  if (!skipCoverage) {
    const cov = measureCoverage(sourceFiles);
    writeJson('evidence/coverage.json', cov.evidence);
    refs['ref:coverage-profile-clean'] = { kind: 'artifact-file', path: 'evidence/coverage.json' };
    const covSlot = slotsByMetric.get('coverage');
    coverageMetric = {
      slot_ref: covSlot.slot_ref,
      status: 'measured',
      reason: null,
      observed_at: observedAt,
      unit: 'lines',
      source: {
        run_ref: runRef,
        attempt,
        tool: cov.tool,
        language: covSlot.language,
        platform: covSlot.platform,
        feature_refs: [],
        metric_version: METRIC_VERSION,
        scope_version: covSlot.scope_version,
        config_digest: { algorithm: 'sha256', value: cov.configDigest },
        scope_digest: { algorithm: 'sha256', value: srcScopeDigest },
      },
      population: { included_refs: ['ref:inventory-src'], excluded_refs: [] },
      payload: cov.payload,
    };
  }

  let ciMetric = unknownMetric(slotsByMetric.get('ci_first_attempt').slot_ref, 'runs', observedAt);
  if (!skipCi) {
    const ci = await measureCiFirstAttempt(owner, repo, observedDate);
    if (ci) {
      writeJson('evidence/ci.json', ci.evidence);
      refs['ref:workflow-ci-main'] = { kind: 'source', path: CI_WORKFLOW_REL, line: 1 };
      refs['ref:job-shellcheck'] = { kind: 'source', path: CI_WORKFLOW_REL, line: 9 };
      refs['ref:job-test'] = { kind: 'source', path: CI_WORKFLOW_REL, line: 16 };
      refs['ref:ci-run-inventory'] = { kind: 'artifact-file', path: 'evidence/ci.json' };
      Object.assign(refs, ci.runEvidenceRefs);
      const ciSlot = slotsByMetric.get('ci_first_attempt');
      ciMetric = {
        slot_ref: ciSlot.slot_ref,
        status: 'measured',
        reason: null,
        observed_at: observedAt,
        unit: 'runs',
        source: {
          run_ref: runRef,
          attempt,
          tool: ci.tool,
          language: ciSlot.language,
          platform: ciSlot.platform,
          feature_refs: [],
          metric_version: METRIC_VERSION,
          scope_version: ciSlot.scope_version,
          config_digest: { algorithm: 'sha256', value: ci.configDigest },
          scope_digest: { algorithm: 'sha256', value: ci.scopeDigest },
        },
        population: { included_refs: ['ref:ci-run-inventory'], excluded_refs: [] },
        payload: ci.payload,
      };
    }
  }

  const snapshot = {
    contract_version: '1.0',
    snapshot_id: `ref:grimnir-objective-${commit.slice(0, 12)}-${runId}-${attempt}`,
    supersedes_ref: null,
    correction_ref: null,
    repository: { owner, name: repo },
    commit,
    observed_at: observedAt,
    metrics: {
      complex_functions: {
        slot_ref: complexSlot.slot_ref,
        status: 'measured',
        reason: null,
        observed_at: observedAt,
        unit: 'functions',
        source: {
          run_ref: runRef,
          attempt,
          tool: complexity.tool,
          language: complexSlot.language,
          platform: complexSlot.platform,
          feature_refs: [],
          metric_version: METRIC_VERSION,
          scope_version: complexSlot.scope_version,
          config_digest: { algorithm: 'sha256', value: complexity.configDigest },
          scope_digest: { algorithm: 'sha256', value: srcScopeDigest },
        },
        population: { included_refs: ['ref:inventory-src', 'ref:complexity-summary'], excluded_refs: [] },
        payload: complexity.payload,
      },
      unused_candidates: unknownMetric(slotsByMetric.get('unused_candidates').slot_ref, 'candidates', observedAt),
      coverage: coverageMetric,
      ci_first_attempt: ciMetric,
      confirmed_regressions: unknownMetric(slotsByMetric.get('confirmed_regressions').slot_ref, 'regressions', observedAt),
    },
  };

  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const validation = validateObjective(schema, snapshot);
  if (!validation.valid) {
    console.error('Generated objective snapshot failed contract validation:', JSON.stringify({
      schemaErrors: validation.schemaErrors,
      semanticErrors: validation.semanticErrors,
    }, null, 2));
    process.exit(1);
  }

  const usedRefs = new Set();
  collectRefs(snapshot, usedRefs, true);
  const unresolvedRefs = [...usedRefs].filter((r) => !(r in refs));
  if (unresolvedRefs.length > 0) {
    console.error('Unresolved evidence-index refs in snapshot:', unresolvedRefs);
    process.exit(1);
  }

  writeJson('snapshots/grimnir.json', snapshot);
  writeJson('evidence-index.json', { version: '1.0', refs });
  writeJson('manifest.json', {
    contract_version: '1.0',
    repo_owner: owner,
    repo_name: repo,
    commit_sha: commit,
    snapshots: ['snapshots/grimnir.json'],
    evidence_index: 'evidence-index.json',
  });

  console.log(`Generated valid objective bundle in ${outDir}:`);
  console.log(`  complex_functions: ${complexity.payload.above_threshold_functions}/${complexity.payload.eligible_functions} above ${COMPLEXITY_THRESHOLD}`);
  console.log(`  coverage: ${coverageMetric.status === 'measured' ? `${coverageMetric.payload.covered}/${coverageMetric.payload.eligible} lines (${Math.round((coverageMetric.payload.covered / Math.max(1, coverageMetric.payload.eligible)) * 100)}%)` : coverageMetric.status}`);
  console.log(`  ci_first_attempt: ${ciMetric.status === 'measured' ? `${ciMetric.payload.runs.length} runs` : ciMetric.status}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
