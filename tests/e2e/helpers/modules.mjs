import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export const E2E_DIR = path.resolve(import.meta.dirname, '..');
export const REPO_ROOT = path.resolve(E2E_DIR, '../..');

/**
 * Safely dynamically import a repository ESM module without causing top-level
 * import crashes when in-progress milestone modules do not yet exist.
 *
 * @param {string} relPath Path relative to repository root (e.g. 'daemon/policy.mjs')
 * @returns {Promise<Record<string, any>>}
 */
export async function requireModule(relPath) {
  const abs = path.resolve(REPO_ROOT, relPath);
  assert.ok(
    fs.existsSync(abs),
    `Expected module "${relPath}" to exist per PROJECT.md (missing at ${abs})`,
  );
  return import(pathToFileURL(abs).href);
}

/**
 * Assert that a named export exists on a loaded module and return it.
 *
 * @param {Record<string, any>} mod Imported module namespace
 * @param {string} exportName Expected export name
 * @param {string} relPath Relative module path for diagnostics
 * @returns {any}
 */
export function requireExport(mod, exportName, relPath) {
  assert.ok(
    mod && Object.prototype.hasOwnProperty.call(mod, exportName) && mod[exportName] !== undefined,
    `Expected named export "${exportName}" from "${relPath}" per PROJECT.md (available: ${
      mod ? Object.keys(mod).join(', ') || '(none)' : '(null)'
    })`,
  );
  return mod[exportName];
}

/**
 * Resolve a repository-relative file path.
 * @param {string} relPath
 * @returns {string}
 */
export function repoPath(relPath) {
  return path.resolve(REPO_ROOT, relPath);
}

/**
 * Read a repository-relative UTF-8 text file, asserting existence first.
 * @param {string} relPath
 * @returns {string}
 */
export function readRepoText(relPath) {
  const abs = repoPath(relPath);
  assert.ok(fs.existsSync(abs), `Expected file "${relPath}" to exist per PROJECT.md`);
  return fs.readFileSync(abs, 'utf8');
}
