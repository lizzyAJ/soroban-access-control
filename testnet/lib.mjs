/**
 * lib.mjs — Pure helpers for the soroban-access-control test-network harness.
 *
 * All functions are side-effect-free unless noted. No network calls are made
 * directly here; callers inject `fetch` where needed. No real keys are read
 * from disk.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

import {
  xdr,
  Operation,
  TransactionBuilder,
  Keypair,
  Address,
  StrKey,
  authorizeEntry,
  rpc as SorobanRpc,
} from '@stellar/stellar-sdk';

// ---------------------------------------------------------------------------
// Error code map — derived from access-control/src/errors.rs
// ---------------------------------------------------------------------------

/**
 * Map from AccessError numeric code to its variant name.
 * Keep in sync with the enum in access-control/src/errors.rs.
 */
export const ERROR_CODE_NAMES = {
  1: 'NotInitialised',
  2: 'AlreadyInitialised',
  3: 'Unauthorised',
  4: 'MissingRole',
  5: 'Paused',
  6: 'NotPaused',
  7: 'NoPendingOwner',
  8: 'TransferExpired',
  9: 'InvalidDuration',
  10: 'AlreadyPaused',
  11: 'RoleNotFound',
};

/**
 * Returns the name for a given error code, or `"Unknown(<code>)"` if not found.
 * @param {number} code
 * @returns {string}
 */
export function errorCodeName(code) {
  return ERROR_CODE_NAMES[code] ?? `Unknown(${code})`;
}

// ---------------------------------------------------------------------------
// Raw JSON-RPC transaction fetcher
// ---------------------------------------------------------------------------

/**
 * POST a raw JSON-RPC `getTransaction` call and return the `result` object.
 * Never uses `server.getTransaction` from the SDK (its result parser throws on
 * current test-network metadata).
 *
 * @param {string} rpcUrl  - Horizon RPC endpoint URL
 * @param {string} txHash  - hex transaction hash
 * @param {function} fetchFn - `fetch`-compatible function (injected for tests)
 * @returns {Promise<object>} raw `result` from the JSON-RPC response
 */
export async function rpcGetTransaction(rpcUrl, txHash, fetchFn = fetch) {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'getTransaction',
    params: { hash: txHash },
  });
  const resp = await fetchFn(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const json = await resp.json();
  if (json.error) {
    throw new Error(`getTransaction RPC error: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

// ---------------------------------------------------------------------------
// Transaction polling
// ---------------------------------------------------------------------------

const TERMINAL_STATUSES = new Set(['SUCCESS', 'FAILED']);
const POLL_INTERVAL_MS = 2_000;
const DEFAULT_POLL_TIMEOUT_MS = 90_000;

/**
 * Poll `getTransaction` until the transaction reaches a terminal state.
 *
 * - Stops on `SUCCESS` or `FAILED`.
 * - Keeps polling on `NOT_FOUND` or `PENDING`.
 * - On `FAILED`: throws with the hash and raw `resultXdr` in the message.
 * - On timeout: throws with the last seen status and the hash.
 * - Fetch/parse errors are always propagated (never swallowed).
 *
 * @param {string} rpcUrl
 * @param {string} txHash
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.pollIntervalMs]
 * @param {function} [opts.fetchFn]
 * @returns {Promise<object>} raw result from getTransaction on SUCCESS
 */
export async function pollTransaction(rpcUrl, txHash, opts = {}) {
  const {
    timeoutMs = DEFAULT_POLL_TIMEOUT_MS,
    pollIntervalMs = POLL_INTERVAL_MS,
    fetchFn = fetch,
  } = opts;
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 'NOT_FOUND';

  while (Date.now() < deadline) {
    // Fetch errors propagate; we do NOT catch them.
    const result = await rpcGetTransaction(rpcUrl, txHash, fetchFn);
    lastStatus = result.status ?? 'UNKNOWN';

    if (TERMINAL_STATUSES.has(lastStatus)) {
      if (lastStatus === 'FAILED') {
        throw new Error(
          `Transaction FAILED\nhash: ${txHash}\nresultXdr: ${result.resultXdr ?? '(none)'}\nresult: ${JSON.stringify(result)}`,
        );
      }
      return result;
    }

    await sleep(pollIntervalMs);
  }

  throw new Error(
    `Transaction poll timed out after ${timeoutMs}ms\nhash: ${txHash}\nlast status: ${lastStatus}`,
  );
}

// ---------------------------------------------------------------------------
// Simulation auth helpers
// ---------------------------------------------------------------------------

/**
 * Returns the auth entries from a simulation result.
 * Auth lives at `sim.result.auth`, not `sim.auth`.
 * Returns `[]` if the field is absent or malformed.
 *
 * @param {object} sim - parsed simulation result
 * @returns {xdr.SorobanAuthorizationEntry[]}
 */
export function getSimAuth(sim) {
  if (sim == null || typeof sim !== 'object') return [];
  const result = sim.result;
  if (result == null || typeof result !== 'object') return [];
  const auth = result.auth;
  if (!Array.isArray(auth)) return [];
  return auth;
}

/**
 * Returns a new simulation result with `result.auth` replaced by `entries`.
 * Non-mutating; tolerant of missing fields.
 *
 * @param {object} sim
 * @param {xdr.SorobanAuthorizationEntry[]} entries
 * @returns {object}
 */
export function withSimAuth(sim, entries) {
  if (sim == null || typeof sim !== 'object') {
    return { result: { auth: entries } };
  }
  return {
    ...sim,
    result: {
      ...(sim.result ?? {}),
      auth: entries,
    },
  };
}

// ---------------------------------------------------------------------------
// Contract error code extraction from diagnostic events
// ---------------------------------------------------------------------------

/**
 * Extracts contract error codes from a simulation result.
 *
 * Walks:
 *  - `sim.events` (array of `xdr.DiagnosticEvent`, already parsed by the SDK)
 *  - topics and data of every event, recursively through vec and map
 *  - `sim.error` string as a fallback (matches `Error(Contract, #<n>)`)
 *
 * Never throws on a malformed event.
 *
 * @param {object} sim - parsed simulation result
 * @returns {{ codes: number[], summaries: string[] }}
 *   `codes` are in encounter order; `summaries` are human-readable event descriptions
 */
export function extractContractErrorCodes(sim) {
  const codes = [];
  const summaries = [];

  const addCode = (c) => {
    if (!codes.includes(c)) codes.push(c);
  };

  // Walk a single ScVal recursively.
  function walkScVal(val) {
    if (val == null) return;
    try {
      const type = val.switch().name;
      if (type === 'scvError') {
        const err = val.error();
        if (err.switch().name === 'sceContract') {
          addCode(err.contractCode());
        }
      } else if (type === 'scvVec') {
        const items = val.vec();
        if (Array.isArray(items)) {
          for (const item of items) walkScVal(item);
        }
      } else if (type === 'scvMap') {
        const entries = val.map();
        if (Array.isArray(entries)) {
          for (const entry of entries) {
            try { walkScVal(entry.key()); } catch { /* skip */ }
            try { walkScVal(entry.val()); } catch { /* skip */ }
          }
        }
      }
    } catch {
      // Malformed val — skip silently.
    }
  }

  // Walk one DiagnosticEvent.
  function walkEvent(diagEvent, idx) {
    try {
      const event = diagEvent.event();
      const body = event.body();
      const v0 = body.v0();
      const topics = v0.topics();
      const data = v0.data();

      let summary = `event[${idx}]`;
      try {
        const topicStrs = Array.isArray(topics)
          ? topics.map((t) => {
              try { return scValSummary(t); } catch { return '?'; }
            })
          : [];
        summary += ` topics=[${topicStrs.join(', ')}]`;
      } catch { /* skip */ }
      try {
        summary += ` data=${scValSummary(data)}`;
      } catch { /* skip */ }
      summaries.push(summary);

      if (Array.isArray(topics)) {
        for (const t of topics) walkScVal(t);
      }
      walkScVal(data);
    } catch {
      summaries.push(`event[${idx}] (malformed — skipped)`);
    }
  }

  if (sim?.events && Array.isArray(sim.events)) {
    sim.events.forEach((e, i) => walkEvent(e, i));
  }

  // Fallback: scan sim.error string for contract error codes.
  if (typeof sim?.error === 'string') {
    for (const m of sim.error.matchAll(/Error\s*\(\s*Contract\s*,\s*#(\d+)\s*\)/gi)) {
      addCode(Number(m[1]));
    }
    // Also match the XDR variant: "contractCode: <n>"
    for (const m of sim.error.matchAll(/contractCode:\s*(\d+)/g)) {
      addCode(Number(m[1]));
    }
  }

  return { codes, summaries };
}

/** Format a ScVal for a readable summary string. Never throws. */
function scValSummary(val) {
  try {
    const t = val.switch().name;
    if (t === 'scvError') {
      const err = val.error();
      const etype = err.switch().name;
      if (etype === 'sceContract') return `Error(Contract, #${err.contractCode()})`;
      return `Error(${etype})`;
    }
    if (t === 'scvSymbol') return `sym:${val.sym()}`;
    if (t === 'scvString') return `str:${val.str()}`;
    if (t === 'scvU32') return `u32:${val.u32()}`;
    if (t === 'scvI32') return `i32:${val.i32()}`;
    if (t === 'scvBool') return `bool:${val.b()}`;
    if (t === 'scvVoid') return 'void';
    if (t === 'scvVec') return `vec(${val.vec()?.length ?? '?'})`;
    if (t === 'scvMap') return `map(${val.map()?.length ?? '?'})`;
    return t;
  } catch {
    return '(unreadable)';
  }
}

// ---------------------------------------------------------------------------
// Strict error code judge
// ---------------------------------------------------------------------------

/**
 * Check that a simulation rejected with exactly the expected error code(s).
 *
 * @param {object} sim - parsed simulation result
 * @param {number|number[]} expectedCodes - expected AccessError code(s)
 * @returns {{ pass: boolean, message: string }}
 */
export function judgeRejection(sim, expectedCodes) {
  const expected = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  const { codes, summaries } = extractContractErrorCodes(sim);

  // The simulation must be an error.
  if (SorobanRpc.Api.isSimulationSuccess(sim)) {
    return {
      pass: false,
      message: `Expected rejection with ${expected.map(errorCodeName).join('/')} but simulation succeeded`,
    };
  }

  const missing = expected.filter((c) => !codes.includes(c));
  const extra = codes.filter((c) => !expected.includes(c));

  if (missing.length === 0) {
    // All expected codes found — pass.
    return {
      pass: true,
      message: `Correctly rejected with ${expected.map((c) => `${errorCodeName(c)}(${c})`).join(', ')}`,
    };
  }

  const eventLines = summaries.length > 0 ? `\nEvents:\n  ${summaries.join('\n  ')}` : '';
  return {
    pass: false,
    message:
      `Expected ${expected.map((c) => `${errorCodeName(c)}(${c})`).join(', ')}` +
      ` but found ${codes.length === 0 ? 'no contract error codes' : codes.map((c) => `${errorCodeName(c)}(${c})`).join(', ')}.` +
      (extra.length > 0 ? ` Unexpected extra: ${extra.map((c) => `${errorCodeName(c)}(${c})`).join(', ')}.` : '') +
      eventLines,
  };
}

// ---------------------------------------------------------------------------
// Contract ID derivation — no network, pure
// ---------------------------------------------------------------------------

/**
 * Derive the contract ID that the Soroban host will assign to a
 * `createCustomContract` / `createCustomContractV2` deploy.
 *
 * The host computes:
 *   preimage = HashIdPreimage::envelopeTypeContractId {
 *     networkId   = SHA-256(networkPassphrase),
 *     contractIdPreimage = ContractIdPreimage::fromAddress {
 *       address = deployer's ScAddress,
 *       salt    = 32-byte random salt,
 *     },
 *   }
 *   contractId = SHA-256(preimage.toXDR())
 *   contractAddress = StrKey.encodeContract(contractId)
 *
 * References:
 *   - Soroban host source: `soroban-env-host/src/host/metered_ops.rs`
 *     `create_contract_internal`, which calls `get_contract_id_preimage`.
 *   - XDR types: `HashIdPreimageContractId`, `ContractIdPreimage`,
 *     `ContractIdPreimageFromAddress` (from `@stellar/stellar-base`).
 *
 * @param {object} opts
 * @param {string} opts.networkPassphrase   - e.g. Networks.TESTNET
 * @param {string} opts.deployerAddress     - G… Stellar address of deploying account
 * @param {Buffer|Uint8Array} opts.salt     - 32-byte salt used in the deploy operation
 * @returns {string} 56-character contract address starting with "C"
 */
export function deriveContractId({ networkPassphrase, deployerAddress, salt }) {
  // networkId = SHA-256(networkPassphrase bytes)
  const networkId = createHash('sha256').update(networkPassphrase).digest();

  // Build ContractIdPreimage of kind "from address"
  const contractIdPreimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: new Address(deployerAddress).toScAddress(),
      salt: Buffer.from(salt),
    }),
  );

  // Wrap in HashIdPreimageContractId and select the envelopeTypeContractId arm
  const hashIdPreimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId,
      contractIdPreimage,
    }),
  );

  // contractId = SHA-256(XDR bytes of the full preimage)
  const contractIdBytes = createHash('sha256').update(hashIdPreimage.toXDR()).digest();

  // Encode as Stellar contract address (C…, 56 characters)
  return StrKey.encodeContract(contractIdBytes);
}

// ---------------------------------------------------------------------------
// SHA-256 helpers
// ---------------------------------------------------------------------------

/**
 * Returns the SHA-256 hash of `bytes` as a Buffer.
 * @param {Buffer|Uint8Array} bytes
 * @returns {Buffer}
 */
export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest();
}

/**
 * Returns the SHA-256 hash of `bytes` as a lowercase hex string.
 * @param {Buffer|Uint8Array} bytes
 * @returns {string}
 */
export function sha256hex(bytes) {
  return sha256(bytes).toString('hex');
}

// ---------------------------------------------------------------------------
// WASM loading
// ---------------------------------------------------------------------------

/** Package name output file for the demo contract. */
export const DEMO_WASM_FILENAME = 'soroban_access_demo.wasm';

/**
 * Resolves the path to the demo WASM release build.
 * @returns {string} absolute path
 */
export function demoWasmPath() {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(join(here, '..', 'target', 'wasm32v1-none', 'release', DEMO_WASM_FILENAME));
}

// ---------------------------------------------------------------------------
// Message truncation
// ---------------------------------------------------------------------------

/**
 * Truncates a string to at most `maxLen` characters, appending `…` if cut.
 * @param {string} text
 * @param {number} maxLen
 * @returns {string}
 */
export function truncate(text, maxLen) {
  if (typeof text !== 'string') text = String(text);
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + '…';
}

export const SCREEN_MAX = 1_000;
export const SUMMARY_MAX = 300;

// ---------------------------------------------------------------------------
// Ledger-wait helper
// ---------------------------------------------------------------------------

const LEDGER_POLL_MS = 5_000;
const LEDGER_WAIT_TIMEOUT_MS = 300_000; // 5 minutes

/**
 * Wait until the network's latest ledger sequence reaches `targetLedger`.
 *
 * Uses `getLatestLedgerFn` (injected for tests) instead of a live RPC call.
 * Throws if `timeoutMs` elapses before the target is reached.
 *
 * @param {number} targetLedger
 * @param {function(): Promise<number>} getLatestLedgerFn - returns current seq
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.pollIntervalMs]
 * @returns {Promise<number>} the ledger sequence that satisfied the condition
 */
export async function waitForLedger(targetLedger, getLatestLedgerFn, opts = {}) {
  const { timeoutMs = LEDGER_WAIT_TIMEOUT_MS, pollIntervalMs = LEDGER_POLL_MS } = opts;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const current = await getLatestLedgerFn();
    if (current >= targetLedger) return current;
    await sleep(pollIntervalMs);
  }

  const current = await getLatestLedgerFn();
  throw new Error(
    `waitForLedger timed out: target=${targetLedger}, reached=${current}, timeout=${timeoutMs}ms`,
  );
}

// ---------------------------------------------------------------------------
// Constructor argument verification helper
// ---------------------------------------------------------------------------

/**
 * Build a `createCustomContract` operation containing owner constructor args.
 * Returns the built operation for inspection or inclusion in a transaction.
 *
 * The `address` option is the deployer's address (required by the SDK for the
 * contract-ID preimage). `constructorArgs` holds the `__constructor` arguments.
 *
 * @param {Buffer} wasmHash      - 32-byte WASM hash
 * @param {Buffer} salt          - 32-byte random salt
 * @param {string} deployerAddress - Stellar address of the deploying account (G...)
 * @param {string} ownerAddress  - Stellar address to pass as the owner arg (G...)
 * @param {string} [sourceAccount] - optional source for the operation
 * @returns {object} Operation object
 */
export function buildDeployOperation(wasmHash, salt, deployerAddress, ownerAddress, sourceAccount) {
  const ownerScVal = new Address(ownerAddress).toScVal();
  return Operation.createCustomContract({
    wasmHash,
    salt,
    address: new Address(deployerAddress),
    constructorArgs: [ownerScVal],
    ...(sourceAccount ? { source: sourceAccount } : {}),
  });
}

// ---------------------------------------------------------------------------
// Friendbot retry
// ---------------------------------------------------------------------------

const FRIENDBOT_RETRIES = 3;
const FRIENDBOT_RETRY_DELAY_MS = 2_000;

/**
 * Fund a Stellar testnet account via Friendbot, retrying a few times.
 *
 * @param {string} address
 * @param {function} [fetchFn]
 * @returns {Promise<void>}
 */
export async function fundAccount(address, fetchFn = fetch) {
  const url = `https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`;
  let lastError;
  for (let attempt = 1; attempt <= FRIENDBOT_RETRIES; attempt++) {
    try {
      const resp = await fetchFn(url);
      if (resp.ok) return;
      const text = await resp.text().catch(() => '(no body)');
      lastError = new Error(`Friendbot HTTP ${resp.status} for ${address}: ${truncate(text, 200)}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < FRIENDBOT_RETRIES) await sleep(FRIENDBOT_RETRY_DELAY_MS);
  }
  throw new Error(`Failed to fund ${address} after ${FRIENDBOT_RETRIES} attempts: ${lastError?.message}`);
}

// ---------------------------------------------------------------------------
// Explorer URL helpers
// ---------------------------------------------------------------------------

export const EXPLORER_BASE = 'https://stellar.expert/explorer/testnet';

/** Returns an explorer URL for a transaction hash. */
export function txUrl(hash) {
  return `${EXPLORER_BASE}/tx/${hash}`;
}

/** Returns an explorer URL for a contract address. */
export function contractUrl(id) {
  return `${EXPLORER_BASE}/contract/${id}`;
}

// ---------------------------------------------------------------------------
// callWithAuth — sign-simulate-assemble-submit cycle
// ---------------------------------------------------------------------------

/**
 * Simulate, sign any required auth entries, re-simulate if auth was added,
 * assemble, sign, submit, and poll a Soroban transaction.
 *
 * Rules:
 * - If `caller` !== `source`, auth entries for `caller` are signed with
 *   `callerKeypair` using `authorizeEntry` with a valid-until ledger that is
 *   `AUTH_LEDGER_BUFFER` ahead of the latest ledger.
 * - Signed entries replace the simulation result via `withSimAuth`.
 * - The assembled transaction is signed with `sourceKeypair`.
 *
 * @param {object} opts
 * @param {object} opts.server           - `SorobanRpc.Server` instance
 * @param {string} opts.rpcUrl           - raw RPC URL for polling
 * @param {string} opts.networkPassphrase
 * @param {object} opts.sourceAccount    - `Account` object (from server.getAccount)
 * @param {Keypair} opts.sourceKeypair
 * @param {Keypair} opts.callerKeypair   - may equal sourceKeypair
 * @param {object} opts.operation        - Stellar Operation
 * @param {function} [opts.fetchFn]      - injected fetch for polling
 * @returns {Promise<object>} raw poll result on SUCCESS
 */
export async function callWithAuth(opts) {
  const {
    server,
    rpcUrl,
    networkPassphrase,
    sourceAccount,
    sourceKeypair,
    callerKeypair,
    operation,
    fetchFn = fetch,
  } = opts;

  const AUTH_LEDGER_BUFFER = 100;

  // Build a base transaction for simulation.
  const baseTx = new TransactionBuilder(sourceAccount, {
    fee: '1000000', // generous base fee; assembleTransaction will override soroban fee
    networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(300)
    .build();

  // First simulation.
  const sim = await server.simulateTransaction(baseTx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation error: ${sim.error}`);
  }
  if (SorobanRpc.Api.isSimulationRestore(sim)) {
    throw new Error('Simulation requires restore; not handled in this call path');
  }

  // Check whether any auth entries need to be signed by the caller.
  const rawAuth = getSimAuth(sim);
  const callerAddress = callerKeypair.publicKey();
  const sourceAddress = sourceKeypair.publicKey();

  let simForAssemble = sim;

  if (rawAuth.length > 0 && callerAddress !== sourceAddress) {
    // Sign entries that belong to the caller (not the source, whose auth is
    // carried by the transaction signature itself).
    const latestLedger = await server.getLatestLedger();
    const validUntil = latestLedger.sequence + AUTH_LEDGER_BUFFER;

    const signedEntries = await Promise.all(
      rawAuth.map((entry) => {
        try {
          // Check if this entry's credential is for the caller address.
          const creds = entry.credentials();
          if (creds.switch().name === 'sorobanCredentialsAddress') {
            const entryAddress = creds.address().address().accountId().ed25519().toString('hex');
            const callerRaw = Keypair.fromPublicKey(callerAddress).rawPublicKey().toString('hex');
            if (entryAddress === callerRaw) {
              return authorizeEntry(entry, callerKeypair, validUntil, networkPassphrase);
            }
          }
        } catch {
          // If we cannot read the credential, sign it anyway (conservative).
        }
        return authorizeEntry(entry, callerKeypair, validUntil, networkPassphrase);
      }),
    );

    simForAssemble = withSimAuth(sim, signedEntries);
  }

  // Assemble transaction (sets soroban data, fee, and auth).
  const assembled = SorobanRpc.assembleTransaction(baseTx, simForAssemble).build();

  // Sign with source key.
  assembled.sign(sourceKeypair);

  // Submit.
  const sendResult = await server.sendTransaction(assembled);
  if (sendResult.status === 'ERROR') {
    throw new Error(`sendTransaction error: ${JSON.stringify(sendResult)}`);
  }

  const txHash = sendResult.hash;

  // Poll with raw JSON-RPC.
  const pollResult = await pollTransaction(rpcUrl, txHash, { fetchFn });
  return { hash: txHash, result: pollResult };
}

// ---------------------------------------------------------------------------
// Raw JSON-RPC helpers for read-only queries
// ---------------------------------------------------------------------------

/**
 * POST a raw JSON-RPC call with any method and params.
 *
 * @param {string} rpcUrl
 * @param {string} method
 * @param {object} params
 * @param {function} [fetchFn]
 * @returns {Promise<object>} the `result` field
 */
export async function rpcCall(rpcUrl, method, params, fetchFn = fetch) {
  const resp = await fetchFn(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await resp.json();
  if (json.error) {
    throw new Error(`${method} RPC error: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

/**
 * Fetch ledger entries via raw JSON-RPC `getLedgerEntries`.
 * Returns the raw result object.
 *
 * @param {string} rpcUrl
 * @param {string[]} keys - base64-encoded XDR LedgerKey strings
 * @param {function} [fetchFn]
 * @returns {Promise<object>}
 */
export async function getLedgerEntries(rpcUrl, keys, fetchFn = fetch) {
  return rpcCall(rpcUrl, 'getLedgerEntries', { keys }, fetchFn);
}

/**
 * Fetch events via raw JSON-RPC `getEvents`.
 * Returns the raw result object.
 *
 * @param {string} rpcUrl
 * @param {object} params - filters per the Soroban RPC spec
 * @param {function} [fetchFn]
 * @returns {Promise<object>}
 */
export async function getEvents(rpcUrl, params, fetchFn = fetch) {
  return rpcCall(rpcUrl, 'getEvents', params, fetchFn);
}

// ---------------------------------------------------------------------------
// Event topic decoding
// ---------------------------------------------------------------------------

/**
 * Decode the first topic of a contract event (a base64-XDR `ScVal`) into a
 * plain JavaScript string.
 *
 * In this SDK, `scvSymbol.sym()` returns a `Buffer` once the ScVal has been
 * decoded from XDR — comparing it with a string (`=== 'ac_role_g'`) is always
 * false. This helper always returns a real string, or `null` when the topic is
 * not a symbol or cannot be decoded. Never throws.
 *
 * @param {string} topicBase64 - base64 XDR of the topic ScVal
 * @returns {string|null} the symbol as a string, or null
 */
export function decodeEventTopicName(topicBase64) {
  if (typeof topicBase64 !== 'string' || topicBase64.length === 0) return null;
  let scval;
  try {
    scval = xdr.ScVal.fromXDR(topicBase64, 'base64');
  } catch {
    return null;
  }
  try {
    if (scval.switch().name !== 'scvSymbol') return null;
    const sym = scval.sym();
    // sym() may be a Buffer (XDR-decoded) or a string; normalise.
    const name = Buffer.isBuffer(sym) ? sym.toString('utf8') : String(sym);
    return typeof name === 'string' && name.length > 0 ? name : null;
  } catch {
    return null;
  }
}

/**
 * Count raw contract events by their first topic name.
 *
 * Each event of the raw `getEvents` response carries a `topic` array of
 * base64-XDR ScVals. The first topic of every access-control / demo event is
 * the event-name symbol (e.g. `ac_role_g`, `value_set`). Non-symbol or
 * undecodable first topics are ignored.
 *
 * @param {Array<{topic: string[]}>} events - raw events from getEvents
 * @returns {Map<string, number>} topic name → count
 */
export function countEventsByTopic(events) {
  const counts = new Map();
  if (!Array.isArray(events)) return counts;
  for (const ev of events) {
    const topics = ev?.topic;
    if (!Array.isArray(topics) || topics.length === 0) continue;
    const name = decodeEventTopicName(topics[0]);
    if (name == null) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Role-entry ledger key builder
// ---------------------------------------------------------------------------

/**
 * Build the XDR `LedgerKey.contractData` for an `AcKey::RoleMember(role, account)`
 * storage entry.
 *
 * The Soroban `#[contracttype]` macro encodes a tuple-enum variant as a
 * `ScVal::Vec([Symbol(variant), ...fields])`.  The snapshot files under
 * `contracts/demo/test_snapshots/` confirm this shape:
 *   `"key": {"vec": [{"symbol": "RoleMember"}, {"symbol": "<role>"}, {"address": "..."}]}`
 *   `"durability": "persistent"`
 *
 * The previous inline code in run.mjs used an `ScVal::Map`, which is wrong and
 * causes a "key not found" error from getLedgerEntries.
 *
 * @param {string} contractId       - C… contract address
 * @param {string} role             - role name, e.g. `"pauser"`
 * @param {string} accountAddress   - G… or C… address of the member
 * @returns {string} base64-encoded XDR `LedgerKey`
 */
export function roleMemberLedgerKey(contractId, role, accountAddress) {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol('RoleMember'),
        xdr.ScVal.scvSymbol(role),
        new Address(accountAddress).toScVal(),
      ]),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
  return key.toXDR('base64');
}

// ---------------------------------------------------------------------------
// getEvents pagination
// ---------------------------------------------------------------------------

/** Upper bound on getEvents pages fetched for one run. */
export const EVENTS_MAX_PAGES = 50;

/**
 * Fetch ALL events for a contract from `startLedger` onwards, following the
 * `cursor` pagination of the raw JSON-RPC `getEvents` method until the RPC
 * stops returning a cursor.
 *
 * @param {string} rpcUrl
 * @param {string} contractId - C… address
 * @param {number} startLedger - first ledger of the deploy
 * @param {object} [opts]
 * @param {function} [opts.fetchFn]
 * @param {number} [opts.pageSize] - events per page (default 200)
 * @param {number} [opts.maxPages] - safety bound (default EVENTS_MAX_PAGES)
 * @returns {Promise<{ events: object[], latestLedger: number, pages: number }>}
 * @throws {Error} when the page bound is hit (with the page count and the
 *                 latest ledger, so a retention problem is visible)
 */
export async function fetchAllContractEvents(rpcUrl, contractId, startLedger, opts = {}) {
  const {
    fetchFn = fetch,
    pageSize = 200,
    maxPages = EVENTS_MAX_PAGES,
  } = opts;

  const filters = [{ type: 'contract', contractIds: [contractId] }];
  const all = [];
  let cursor = null;
  let latestLedger = null;
  let pages = 0;

  for (;;) {
    if (pages >= maxPages) {
      throw new Error(
        `getEvents pagination hit the page bound (${maxPages} pages, ` +
        `${all.length} events so far; latestLedger=${latestLedger}, ` +
        `startLedger=${startLedger}). The run's event set is incomplete.`,
      );
    }

    // First request: send startLedger and no cursor.
    // Follow-up requests: send cursor only — the RPC rejects startLedger+cursor.
    let params;
    if (cursor == null) {
      params = {
        startLedger,
        filters,
        pagination: { limit: pageSize },
      };
    } else {
      params = {
        filters,
        pagination: { cursor, limit: pageSize },
      };
    }

    const result = await rpcCall(rpcUrl, 'getEvents', params, fetchFn);
    if (result?.latestLedger != null) latestLedger = result.latestLedger;
    const events = Array.isArray(result?.events) ? result.events : [];
    all.push(...events);
    pages += 1;

    // Stop when: no events on this page, fewer events than a full page, or no cursor.
    const next = result?.cursor ?? null;
    if (events.length === 0 || events.length < pageSize || next == null) break;
    cursor = next;
  }

  return { events: all, latestLedger, pages };
}

// ---------------------------------------------------------------------------
// Raw getTransaction shape note
// ---------------------------------------------------------------------------

/**
 * The raw JSON-RPC `getTransaction` SUCCESS result contains only:
 *   status, latestLedger, latestLedgerCloseTime, oldestLedger,
 *   oldestLedgerCloseTime, applicationOrder, feeBump, envelopeXdr,
 *   resultXdr, resultMetaXdr, ledger, createdAt
 * (see the Stellar RPC method documentation for getTransaction).
 * There is NO `returnValue` field on the raw result: the SDK's
 * `parseTransactionInfo` builds one by decoding `resultMetaXdr` and reading
 * `meta.v3().sorobanMeta().returnValue()`, and that decode is what throws on
 * current test-network metadata. Never read `returnValue` off a raw result.
 *
 * The `ledger` field IS present on the raw result (the ledger sequence in
 * which the transaction was included) and is safe to use.
 */

/**
 * Return the sorted list of top-level keys of a raw result object.
 * Used by the `HARNESS_DEBUG_RPC=1` switch to reveal the actual shape of a
 * raw RPC response. Keys only — never the XDR payloads.
 *
 * @param {object} rawResult
 * @returns {string[]}
 */
export function rawResultKeys(rawResult) {
  if (rawResult == null || typeof rawResult !== 'object') return [];
  return Object.keys(rawResult).sort();
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/** Returns a promise that resolves after `ms` milliseconds. */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Returns the WASM hash and size of a file at `wasmPath`.
 * @param {string} wasmPath
 * @returns {{ wasmBytes: Buffer, hashHex: string, sizeBytes: number }}
 */
export function loadWasm(wasmPath) {
  const wasmBytes = readFileSync(wasmPath);
  return {
    wasmBytes,
    hashHex: sha256hex(wasmBytes),
    sizeBytes: wasmBytes.length,
  };
}
