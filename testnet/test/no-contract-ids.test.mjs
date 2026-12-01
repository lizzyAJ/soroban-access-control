/**
 * Scans documentation and harness files for Stellar contract-ID-shaped strings
 * (C[A-Z2-7]{55}) and fails if any are found.
 *
 * This prevents accidentally committing a live contract ID until the owner
 * deliberately records a run in a later part of the project.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');

// A Stellar contract address: C followed by 55 uppercase base-32 characters.
const CONTRACT_ID_RE = /\bC[A-Z2-7]{55}\b/g;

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

test('no Stellar contract-ID-shaped strings committed', () => {
  const files = collectFiles();
  const hits = [];

  for (const filePath of files) {
    let content;
    try {
      content = readFileSync(filePath, 'utf8');
    } catch {
      continue; // skip binary or unreadable files
    }

    const matches = content.match(CONTRACT_ID_RE);
    if (matches) {
      // Record relative path for readability.
      const rel = filePath.replace(REPO_ROOT + '/', '');
      for (const m of matches) {
        hits.push(`${rel}: ${m}`);
      }
    }
  }

  assert.deepEqual(
    hits,
    [],
    `Found contract-ID-shaped strings in repo files:\n  ${hits.join('\n  ')}\n\nRemove them or update this test deliberately when recording a live run.`,
  );
});
