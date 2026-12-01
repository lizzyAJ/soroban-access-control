/**
 * Scans documentation and harness files for Stellar contract-ID-shaped strings
 * (C[A-Z2-7]{55}) and fails if any are found, with one narrow allowlist exception.
 *
 * This repo's own deployed demo contract ID may appear in a fixed set of
 * documentation files. Any other ID-shaped string anywhere, and this ID in
 * any file not on that list, still fails.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  unlinkSync,
  mkdirSync,
  rmdirSync,
} from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrKey } from '@stellar/stellar-sdk';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');

// A Stellar contract address: C followed by 55 uppercase base-32 characters.
const CONTRACT_ID_RE = /\bC[A-Z2-7]{55}\b/g;

// ---------------------------------------------------------------------------
// Allowlist — this repo's own deployed demo contract ID.
//
// This ID may appear only in the files listed in ALLOWED_FILES.  Any other
// ID-shaped string anywhere still fails.  Any file not in ALLOWED_FILES that
// contains even this ID still fails.
// ---------------------------------------------------------------------------

/** The one real contract ID this repo deployed. */
const DEPLOYED_CONTRACT_ID = 'CAEQODXPSMCFM4K63XU4UZZZOYK2E3A2SMBAJO3AHHMLT4WJG3JGKDM6';

/**
 * Repo-root-relative paths where DEPLOYED_CONTRACT_ID is allowed.
 * Paths are compared after stripping the REPO_ROOT prefix + '/'.
 *
 * The test file itself is in this list because it declares the ID as the
 * allowlist constant.  It does not appear anywhere else in testnet/.
 */
const ALLOWED_FILES = new Set([
  'docs/testnet-run.md',
  'README.md',
  'docs/claims-audit.md',
  'testnet/test/no-contract-ids.test.mjs',
]);

// ---------------------------------------------------------------------------
// File collection (same as before)
// ---------------------------------------------------------------------------

/**
 * Collect all files to scan.
 * Directories: docs/, testnet/ (excluding node_modules), and specific files.
 */
function collectFiles() {
  const files = [];

  // Specific root-level files.
  for (const name of ['README.md', 'SECURITY.md', 'CHANGELOG.md', 'ROADMAP.md']) {
    files.push(join(REPO_ROOT, name));
  }

  // docs/ — all files.
  walkDir(join(REPO_ROOT, 'docs'), files);

  // testnet/ — all files, excluding node_modules.
  walkDir(join(REPO_ROOT, 'testnet'), files, ['node_modules']);

  return files;
}

function walkDir(dir, out, exclude = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return; // directory may not exist
  }
  for (const entry of entries) {
    if (exclude.includes(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkDir(full, out, exclude);
    } else {
      out.push(full);
    }
  }
}

// ---------------------------------------------------------------------------
// Core scan logic — shared by the main test and the unit tests below.
// ---------------------------------------------------------------------------

/**
 * Scan `files` for contract-ID-shaped strings, applying the allowlist.
 *
 * Returns an array of `"rel/path: ID"` strings for every violation:
 *   - Any ID that is NOT DEPLOYED_CONTRACT_ID, anywhere.
 *   - DEPLOYED_CONTRACT_ID in a file NOT in ALLOWED_FILES.
 *
 * @param {string[]} files - absolute paths
 * @param {string} repoRoot - stripped from paths for the allowlist lookup
 * @returns {string[]}
 */
function scanFiles(files, repoRoot) {
  const hits = [];

  for (const filePath of files) {
    let content;
    try {
      content = readFileSync(filePath, 'utf8');
    } catch {
      continue; // skip binary or unreadable files
    }

    const matches = content.match(CONTRACT_ID_RE);
    if (!matches) continue;

    const rel = filePath.replace(repoRoot + '/', '');
    const fileAllowed = ALLOWED_FILES.has(rel);

    for (const id of matches) {
      const isOwnId = id === DEPLOYED_CONTRACT_ID;
      if (isOwnId && fileAllowed) continue; // explicitly allowed
      hits.push(`${rel}: ${id}`);
    }
  }

  return hits;
}

// ---------------------------------------------------------------------------
// Main guard test
// ---------------------------------------------------------------------------

test('no Stellar contract-ID-shaped strings committed (with allowlist)', () => {
  const files = collectFiles();
  const hits = scanFiles(files, REPO_ROOT);

  assert.deepEqual(
    hits,
    [],
    `Found disallowed contract-ID-shaped strings in repo files:\n  ${hits.join('\n  ')}\n\n` +
    `The deployed contract ID (${DEPLOYED_CONTRACT_ID}) is allowed only in:\n` +
    `  ${[...ALLOWED_FILES].join('\n  ')}\n` +
    `Any other ID, or this ID in any other file, is not allowed until deliberately recorded.`,
  );
});

// ---------------------------------------------------------------------------
// Unit tests for the allowlist logic
// ---------------------------------------------------------------------------

describe('no-contract-ids allowlist logic', () => {
  // Build the "other" ID from known bytes using StrKey so no literal
  // contract-ID string appears in this source file.
  const ownId = DEPLOYED_CONTRACT_ID;
  const otherId = StrKey.encodeContract(
    Buffer.from('0101010101010101010101010101010101010101010101010101010101010101', 'hex'),
  );

  // Sanity checks on the constructed IDs.
  assert.match(otherId, /^C[A-Z2-7]{55}$/, 'otherId must be a valid contract address shape');
  assert.notEqual(otherId, ownId, 'otherId must differ from ownId');

  /**
   * Write content to a temp file, run scanFiles with the given fakeRoot,
   * then delete the file.  Returns the hits array.
   *
   * fakeRootSuffix is stripped from the temp file's absolute path to form
   * the relative path that ALLOWED_FILES is compared against.
   */
  function withTempFile(relPath, content, fn) {
    const fakeRoot = join(REPO_ROOT, '_tmp_scan_test');
    const fullPath = join(fakeRoot, relPath);
    const dir = fullPath.replace(/\/[^/]+$/, '');
    mkdirSync(dir, { recursive: true });
    writeFileSync(fullPath, content);
    try {
      return fn(fullPath, fakeRoot);
    } finally {
      // Clean up: remove the file and walk up removing empty dirs.
      try { unlinkSync(fullPath); } catch { /* ignore */ }
      let d = dir;
      while (d !== fakeRoot && d.startsWith(fakeRoot)) {
        try { rmdirSync(d); } catch { break; }
        d = d.replace(/\/[^/]+$/, '');
      }
      try { rmdirSync(fakeRoot); } catch { /* ignore */ }
    }
  }

  test('deployed ID in docs/testnet-run.md passes', () => {
    const hits = withTempFile(
      'docs/testnet-run.md',
      `See contract ${ownId} for details.\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.deepEqual(hits, [], `ID in docs/testnet-run.md must not be flagged, got: ${hits}`);
  });

  test('deployed ID in README.md passes', () => {
    const hits = withTempFile(
      'README.md',
      `Deployed: ${ownId}\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.deepEqual(hits, [], `ID in README.md must not be flagged`);
  });

  test('deployed ID in docs/claims-audit.md passes', () => {
    const hits = withTempFile(
      'docs/claims-audit.md',
      `Run: ${ownId}\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.deepEqual(hits, [], `ID in docs/claims-audit.md must not be flagged`);
  });

  test('deployed ID in a src-like path fails', () => {
    const hits = withTempFile(
      'src/config.rs',
      `const C: &str = "${ownId}";\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.ok(hits.length > 0, 'ID in src/config.rs must be flagged');
    assert.ok(hits.some((h) => h.includes(ownId)), 'hit must mention the own ID');
  });

  test('deployed ID in testnet/harness.mjs (not in allowlist) fails', () => {
    const hits = withTempFile(
      'testnet/harness.mjs',
      `const id = '${ownId}';\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.ok(hits.length > 0, 'ID in testnet/harness.mjs must be flagged');
  });

  test('a different well-formed ID in docs/testnet-run.md fails', () => {
    const hits = withTempFile(
      'docs/testnet-run.md',
      `contract: ${otherId}\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.ok(hits.length > 0, 'a different ID in docs/testnet-run.md must be flagged');
    assert.ok(hits.some((h) => h.includes(otherId)), 'hit must mention the other ID');
  });

  test('a different well-formed ID anywhere fails', () => {
    const hits = withTempFile(
      'docs/claims-audit.md',
      `other: ${otherId}\n`,
      (path, root) => scanFiles([path], root),
    );
    assert.ok(hits.length > 0, 'any other ID must always be flagged');
  });
});
