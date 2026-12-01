#!/usr/bin/env node
/**
 * run.mjs — test-network harness for soroban-access-control.
 *
 * Usage:
 *   node run.mjs --preflight     Check environment only; no network calls.
 *   node run.mjs                 Full run against Stellar testnet.
 *
 * Environment:
 *   HARNESS_DEBUG_SIM=1          Print raw error strings and base64 diagnostic
 *                                events for every rejection check (off by default;
 *                                never changes pass/fail).
 *
 * On completion the script writes a full log to last-run.txt (git-ignored) and
 * exits with code 0 (all pass) or 1 (any failure).
 */

import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import process from 'node:process';

import {
  Keypair,
  Address,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
  scValToNative,
  rpc as SorobanRpc,
  authorizeEntry,
} from '@stellar/stellar-sdk';

import {
  rpcGetTransaction,
  pollTransaction,
  getSimAuth,
  withSimAuth,
  extractContractErrorCodes,
  judgeRejection,
  errorCodeName,
  buildDeployOperation,
  fundAccount,
  truncate,
  waitForLedger,
  sha256,
  loadWasm,
  demoWasmPath,
  DEMO_WASM_FILENAME,
  txUrl,
  contractUrl,
  rpcCall,
  getLedgerEntries,
  deriveContractId,
  rawResultKeys,
  decodeEventTopicName,
  countEventsByTopic,
  fetchAllContractEvents,
  roleMemberLedgerKey,
  SCREEN_MAX,
  SUMMARY_MAX,
} from './lib.mjs';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const NETWORK_PASSPHRASE = Networks.TESTNET;
const RPC_URL = 'https://soroban-testnet.stellar.org';
const DEBUG_SIM = process.env.HARNESS_DEBUG_SIM === '1';
const DEBUG_RPC = process.env.HARNESS_DEBUG_RPC === '1';

function debugRpcKeys(label, rawResult) {
  if (!DEBUG_RPC) return;
  log(`  [DEBUG-RPC] ${label}: keys = [${rawResultKeys(rawResult).join(', ')}]`);
}

// ---------------------------------------------------------------------------
// Logging — write to both stdout and last-run.txt
// ---------------------------------------------------------------------------

const logLines = [];

function log(...args) {
  const line = args.join(' ');
  logLines.push(line);
  console.log(line);
}

function logSection(title) {
  const bar = '─'.repeat(60);
  log('');
  log(bar);
  log(`  ${title}`);
  log(bar);
}

async function flushLog() {
  try {
    await writeFile('last-run.txt', logLines.join('\n') + '\n');
  } catch {
    // Non-fatal — the console output is the primary record.
  }
}

// ---------------------------------------------------------------------------
// Check result tracking
// ---------------------------------------------------------------------------

const checks = [];
let lastFailedStep = null; // tracks the most recent failed step name

function recordCheck(id, label, pass, message, detail = '') {
  checks.push({ id, label, pass, message, detail });
  const icon = pass ? '✔' : '✖';
  log(`${icon} ${id}: ${label}`);
  if (!pass || message) {
    log(`  ${truncate(message, SCREEN_MAX)}`);
  }
  if (!pass) lastFailedStep = id;
}

function skipCheck(id, label, reason) {
  checks.push({ id, label, pass: null, message: `SKIPPED: ${reason}` });
  log(`○ ${id}: ${label} — SKIPPED (${reason})`);
}

// ---------------------------------------------------------------------------
// Event tally — expected events, counted from successful on-chain calls
// ---------------------------------------------------------------------------

/** Documented event topics (docs/design.md §7 / events.rs / demo lib.rs). */
const EVENT_TOPICS = {
  ac_role_g: 'role granted',
  ac_role_r: 'role revoked',
  ac_renoun: 'role renounced',
  ac_adm_s: 'role admin set',
  ac_paused: 'paused',
  ac_unpaus: 'unpaused',
  ac_own_s: 'ownership transfer started',
  ac_own_a: 'ownership accepted',
  ac_own_c: 'ownership cancelled',
  value_set: 'value set',
};

/**
 * Map from demo contract method to the event topic it emits when it actually
 * changes state. Methods that never emit an event (bump_instance, bump_role)
 * are absent.
 */
const METHOD_EVENT_TOPIC = {
  grant_role: 'ac_role_g',
  revoke_role: 'ac_role_r',
  renounce_role: 'ac_renoun',
  set_role_admin: 'ac_adm_s',
  pause: 'ac_paused',
  unpause: 'ac_unpaus',
  transfer_ownership: 'ac_own_s',
  accept_ownership: 'ac_own_a',
  cancel_ownership_transfer: 'ac_own_c',
  set_value: 'value_set',
};

/** topic → expected number of events. */
const eventTally = new Map(
  Object.keys(EVENT_TOPICS).map((t) => [t, 0]),
);

/**
 * Record one expected event. Called by onChainCall for a transaction that
 * really succeeded on-chain and really changed state.
 */
function tallyEvent(topic, by = 1) {
  if (!eventTally.has(topic)) eventTally.set(topic, 0);
  eventTally.set(topic, eventTally.get(topic) + by);
}

// ---------------------------------------------------------------------------
// Preflight
// ---------------------------------------------------------------------------

async function preflight() {
  logSection('Preflight checks');
  let ok = true;

  // Node version ≥ 20
  const nodeMajor = Number(process.version.slice(1).split('.')[0]);
  if (nodeMajor >= 20) {
    log(`✔ Node ${process.version} (≥20)`);
  } else {
    log(`✖ Node ${process.version} — requires ≥20`);
    ok = false;
  }

  // SDK version exactly 13.3.0
  try {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const pkg = require('./node_modules/@stellar/stellar-sdk/package.json');
    const ver = pkg.version;
    if (ver === '13.3.0') {
      log(`✔ @stellar/stellar-sdk version 13.3.0`);
    } else {
      log(`✖ @stellar/stellar-sdk version is ${ver}, expected 13.3.0`);
      ok = false;
    }
  } catch (err) {
    log(`✖ Could not read SDK version: ${err.message}`);
    ok = false;
  }

  // WASM file exists
  const wasmPath = demoWasmPath();
  if (existsSync(wasmPath)) {
    log(`✔ WASM file found: ${DEMO_WASM_FILENAME}`);
  } else {
    log(`✖ WASM file not found at: ${wasmPath}`);
    log(`  Build it with: cargo build --release --target wasm32v1-none`);
    ok = false;
  }

  // Helpers import
  try {
    const lib = await import('./lib.mjs');
    const required = [
      'rpcGetTransaction', 'pollTransaction', 'getSimAuth', 'withSimAuth',
      'extractContractErrorCodes', 'judgeRejection', 'buildDeployOperation',
      'fundAccount', 'callWithAuth', 'deriveContractId', 'rawResultKeys',
      'roleMemberLedgerKey',
    ];
    const missing = required.filter((n) => typeof lib[n] !== 'function');
    if (missing.length === 0) {
      log(`✔ All required helpers importable from lib.mjs`);
    } else {
      log(`✖ Missing helpers: ${missing.join(', ')}`);
      ok = false;
    }
  } catch (err) {
    log(`✖ Failed to import lib.mjs: ${err.message}`);
    ok = false;
  }

  log('');
  log(ok ? '✔ Preflight passed.' : '✖ Preflight FAILED — fix the above before running the full harness.');
  return ok;
}

// ---------------------------------------------------------------------------
// SDK version check at import time
// ---------------------------------------------------------------------------

async function checkSdkVersion() {
  try {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const pkg = require('./node_modules/@stellar/stellar-sdk/package.json');
    if (pkg.version !== '13.3.0') {
      throw new Error(`Expected @stellar/stellar-sdk@13.3.0, found ${pkg.version}`);
    }
  } catch (err) {
    throw new Error(`SDK version check failed: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Helpers for contract calls
// ---------------------------------------------------------------------------

/** Create a SorobanRpc.Server instance. */
function makeServer() {
  return new SorobanRpc.Server(RPC_URL, { allowHttp: false });
}

/**
 * Simulate a read-only call and return the decoded return value.
 * Uses `scValToNative` on the raw return value.
 */
async function readCall(server, contractId, method, args, callerAddress) {
  const callerScAddr = new Address(callerAddress).toScAddress();
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: new Address(contractId).toScAddress(),
      functionName: method,
      args: args,
    }),
  );
  const op = Operation.invokeHostFunction({ func, auth: [] });

  const dummyAccount = {
    accountId: () => callerAddress,
    sequenceNumber: () => '0',
    incrementSequenceNumber: () => {},
  };
  const tx = new TransactionBuilder(dummyAccount, {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(300)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error(`readCall ${method} simulation error: ${sim.error}`);
  }
  const retval = sim.result?.retval;
  if (retval == null) return undefined;
  return scValToNative(retval);
}

/**
 * Simulate a state-changing call and return the rejection details.
 * Used for checking that a call is correctly rejected.
 */
async function simCall(server, contractId, method, args, callerAddress) {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: new Address(contractId).toScAddress(),
      functionName: method,
      args: args,
    }),
  );
  const op = Operation.invokeHostFunction({ func, auth: [] });
  const dummyAccount = {
    accountId: () => callerAddress,
    sequenceNumber: () => '0',
    incrementSequenceNumber: () => {},
  };
  const tx = new TransactionBuilder(dummyAccount, {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(300)
    .build();

  return server.simulateTransaction(tx);
}

/**
 * Build an invokeContract operation for the demo.
 */
function invokeOp(contractId, method, args) {
  return Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contractId).toScAddress(),
        functionName: method,
        args,
      }),
    ),
    auth: [],
  });
}

/**
 * Run a state-changing call with auth, print hash and explorer link, return hash.
 * Pass `eventTopic` to record one expected event in the run tally.
 */
async function onChainCall(server, contractId, method, args, sourceKp, callerKp, eventTopic) {
  const sourceAcc = await server.getAccount(sourceKp.publicKey());
  const { createRequire } = await import('node:module');
  const { callWithAuth } = await import('./lib.mjs');
  const { hash, result } = await callWithAuth({
    server,
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    sourceAccount: sourceAcc,
    sourceKeypair: sourceKp,
    callerKeypair: callerKp,
    operation: invokeOp(contractId, method, args),
  });
  log(`  tx: ${txUrl(hash)}`);
  if (eventTopic != null) tallyEvent(eventTopic);
  return { hash, result };
}

// ---------------------------------------------------------------------------
// ScVal builders
// ---------------------------------------------------------------------------

function symVal(s) { return xdr.ScVal.scvSymbol(s); }
function addrVal(a) { return new Address(a).toScVal(); }
function u32Val(n) { return xdr.ScVal.scvU32(n); }

// ---------------------------------------------------------------------------
// Debug print for rejections
// ---------------------------------------------------------------------------

function debugRejection(label, sim) {
  if (!DEBUG_SIM) return;
  log(`  [DEBUG:${label}] error: ${sim?.error ?? '(none)'}`);
  if (sim?.events?.length) {
    for (const [i, ev] of sim.events.entries()) {
      try {
        log(`  [DEBUG:${label}] event[${i}]: ${ev.toXDR('base64')}`);
      } catch { /* skip */ }
    }
  }
}

// ---------------------------------------------------------------------------
// Upload WASM
// ---------------------------------------------------------------------------

async function uploadWasm(server, wasmBytes, deployerKp) {
  const sourceAcc = await server.getAccount(deployerKp.publicKey());
  const op = Operation.uploadContractWasm({ wasm: wasmBytes });
  const baseTx = new TransactionBuilder(sourceAcc, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(300)
    .build();

  const sim = await server.simulateTransaction(baseTx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error(`WASM upload simulation error: ${sim.error}`);
  }

  const assembled = SorobanRpc.assembleTransaction(baseTx, sim).build();
  assembled.sign(deployerKp);
  const send = await server.sendTransaction(assembled);
  if (send.status === 'ERROR') throw new Error(`WASM upload send error: ${JSON.stringify(send)}`);
  const result = await pollTransaction(RPC_URL, send.hash);
  log(`  WASM upload tx: ${txUrl(send.hash)}`);
  return send.hash;
}

// ---------------------------------------------------------------------------
// Deploy contract
// ---------------------------------------------------------------------------

/**
 * Derive, deploy and verify a contract.
 *
 * The contract ID is derived locally (see `deriveContractId` in lib.mjs) with
 * the same `deployerAddress` and `salt` that go into the deploy operation,
 * because the raw `getTransaction` result has no `returnValue` field (the
 * SDK builds one only by decoding `resultMetaXdr`, whose parser throws on
 * current test-network metadata).
 *
 * The `ledger` field on the raw SUCCESS result — the ledger sequence in
 * which the transaction landed — is used as the first ledger. This field is
 * documented on the raw getTransaction result (it is what the SDK's
 * `parseTransactionInfo` copies into `info.ledger` straight from
 * `raw.ledger`), so it does not depend on the broken metadata parsing.
 *
 * After a successful deploy, the derived ID is verified by a read-only
 * simulation of `owner()`. Only a verified ID is returned.
 */
async function deployContract(server, wasmBytes, deployerKp, ownerKp) {
  const wasmHash = sha256(wasmBytes);
  const salt = randomBytes(32);
  const deployerAddress = deployerKp.publicKey();
  const ownerAddress = ownerKp.publicKey();

  // Derive the contract ID before submitting, so it is known even if
  // anything after the deploy fails.
  const derivedContractId = deriveContractId({
    networkPassphrase: NETWORK_PASSPHRASE,
    deployerAddress,
    salt,
  });
  const saltHex = salt.toString('hex');

  // Print the salt before submitting, so the deploy is identifiable even if
  // submission or polling fails.
  log(`  Salt (hex): ${saltHex}`);

  const sourceAcc = await server.getAccount(deployerAddress);
  const op = buildDeployOperation(wasmHash, salt, deployerAddress, ownerAddress);

  const baseTx = new TransactionBuilder(sourceAcc, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(300)
    .build();

  // Simulate to get auth entries.
  const sim = await server.simulateTransaction(baseTx);
  if (SorobanRpc.Api.isSimulationError(sim)) {
    throw new Error(`Deploy simulation error: ${sim.error}`);
  }

  // The constructor calls owner.require_auth(). The auth entry may be for
  // the owner (a different account from the deployer). Sign it.
  const rawAuth = getSimAuth(sim);
  const latestLedger = await server.getLatestLedger();
  const validUntil = latestLedger.sequence + 100;

  let simForAssemble = sim;
  if (rawAuth.length > 0) {
    const signedEntries = await Promise.all(
      rawAuth.map((entry) =>
        authorizeEntry(entry, ownerKp, validUntil, NETWORK_PASSPHRASE),
      ),
    );
    simForAssemble = withSimAuth(sim, signedEntries);
  }

  const assembled = SorobanRpc.assembleTransaction(baseTx, simForAssemble).build();
  // The deployer (source account) signs the transaction envelope.
  assembled.sign(deployerKp);
  // If the deployer is not the owner, the owner must also sign (for the auth entry).
  if (deployerKp.publicKey() !== ownerKp.publicKey()) {
    assembled.sign(ownerKp);
  }

  const send = await server.sendTransaction(assembled);
  if (send.status === 'ERROR') throw new Error(`Deploy send error: ${JSON.stringify(send)}`);

  const pollResult = await pollTransaction(RPC_URL, send.hash);
  debugRpcKeys('getTransaction(deploy)', pollResult);
  log(`  Deploy tx: ${txUrl(send.hash)}`);

  // The raw result has `ledger` but no `returnValue`; use `ledger` for the
  // first ledger. See the shape note in lib.mjs.
  const firstLedger = pollResult.ledger ?? null;

  // Verify the derived contract ID against the network before it is used
  // anywhere: simulate a read-only `owner()` call on the derived address and
  // require it to return the owner's address.
  let ownerRead;
  try {
    ownerRead = await readCall(server, derivedContractId, 'owner', [], deployerAddress);
  } catch (err) {
    throw new Error(
      `Derived contract ID could not be verified.\n` +
      `Derived contract ID: ${derivedContractId}\n` +
      `Deploy transaction:  ${send.hash}\n` +
      `Explorer:            ${txUrl(send.hash)}\n` +
      `Salt (hex):          ${saltHex}\n` +
      `Simulation error:    ${err.message}`,
    );
  }
  if (ownerRead !== ownerAddress) {
    throw new Error(
      `Derived contract ID failed verification.\n` +
      `Derived contract ID: ${derivedContractId}\n` +
      `Deploy transaction:  ${send.hash}\n` +
      `Explorer:            ${txUrl(send.hash)}\n` +
      `Salt (hex):          ${saltHex}\n` +
      `owner() simulation returned ${JSON.stringify(ownerRead)}, ` +
      `expected ${ownerAddress}. The deploy may have failed silently or the ` +
      `derivation is wrong — do not use this ID.`,
    );
  }

  return { contractId: derivedContractId, deployHash: send.hash, firstLedger, saltHex };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const isPreflightOnly = args.includes('--preflight');

  logSection('soroban-access-control testnet harness');

  if (isPreflightOnly) {
    const ok = await preflight();
    await flushLog();
    process.exit(ok ? 0 : 1);
  }

  // Always run preflight first.
  const preOk = await preflight();
  if (!preOk) {
    log('\n✖ Preflight failed — aborting.');
    await flushLog();
    process.exit(1);
  }

  // Check SDK version.
  await checkSdkVersion();

  // Load WASM.
  const wasmPath = demoWasmPath();
  const { wasmBytes, hashHex, sizeBytes } = loadWasm(wasmPath);
  logSection('WASM info');
  log(`  File:    ${DEMO_WASM_FILENAME}`);
  log(`  SHA-256: ${hashHex}`);
  log(`  Size:    ${sizeBytes} bytes`);

  // Create funded accounts.
  logSection('Funding accounts');
  const ownerKp = Keypair.random();
  const operatorAKp = Keypair.random(); // operator A
  const operatorDKp = Keypair.random(); // operator D (C7)
  const pauserBKp = Keypair.random();   // pauser B
  const adminCKp = Keypair.random();    // role admin C
  const outsiderKp = Keypair.random();  // outsider
  const newOwnerKp = Keypair.random();  // new owner (C10)
  const deployerKp = ownerKp;           // deployer = owner (so deployer signs constructor auth)

  const accounts = [
    ['owner/deployer', ownerKp],
    ['operatorA', operatorAKp],
    ['operatorD', operatorDKp],
    ['pauserB', pauserBKp],
    ['adminC', adminCKp],
    ['outsider', outsiderKp],
    ['newOwner', newOwnerKp],
  ];

  for (const [name, kp] of accounts) {
    log(`  Funding ${name} (${kp.publicKey()})…`);
    await fundAccount(kp.publicKey());
    log(`    ✔ funded`);
  }

  const server = makeServer();

  // Upload WASM.
  logSection('WASM upload');
  await uploadWasm(server, wasmBytes, deployerKp);

  // Deploy contract.
  logSection('Contract deploy');
  let contractId, deployHash, firstLedger, saltHex;
  try {
    ({ contractId, deployHash, firstLedger, saltHex } = await deployContract(
      server,
      wasmBytes,
      deployerKp,
      ownerKp,
    ));
  } catch (deployErr) {
    // deployContract's error messages already carry the derived ID, the
    // deploy transaction hash, the salt, and the simulation error. The
    // deploy tx link and salt were logged before submission.
    log(`\n✖ Deploy failed: ${deployErr.message}`);
    await flushLog();
    process.exit(1);
  }
  log(`  Contract ID: ${contractId}`);
  log(`  Explorer:    ${contractUrl(contractId)}`);
  log(`  First ledger: ${firstLedger ?? '(unknown)'}`);
  log(`  Salt (hex):   ${saltHex}`);;

  // ---------------------------------------------------------------------------
  // Checks
  // ---------------------------------------------------------------------------
  logSection('Checks');

  // C1 — constructor
  {
    let pass = true;
    let msg = '';
    try {
      const owner = await readCall(server, contractId, 'owner', [], ownerKp.publicKey());
      if (owner === ownerKp.publicKey()) {
        msg = `owner() = ${owner} ✔`;
      } else {
        pass = false;
        msg = `owner() = ${owner}, expected ${ownerKp.publicKey()}`;
      }
    } catch (err) {
      pass = false;
      msg = `owner() threw: ${err.message}`;
    }
    // Second __constructor call: check it is rejected.
    let constructorRejected = false;
    try {
      const sim = await simCall(server, contractId, '__constructor', [addrVal(outsiderKp.publicKey())], outsiderKp.publicKey());
      constructorRejected = SorobanRpc.Api.isSimulationError(sim);
      if (!constructorRejected) {
        pass = false;
        msg += '; second __constructor was NOT rejected';
      }
      debugRejection('C1-constructor2', sim);
    } catch (err) {
      // A throw from simulateTransaction also counts as rejection.
      constructorRejected = true;
    }
    if (constructorRejected) msg += '; second __constructor rejected ✔';
    recordCheck('C1', 'constructor', pass, msg);
  }

  // C2 — grant role
  if (lastFailedStep !== 'C1') {
    let pass = true;
    let msg = '';
    try {
      await onChainCall(
        server, contractId, 'grant_role',
        [addrVal(ownerKp.publicKey()), symVal('operator'), addrVal(operatorAKp.publicKey())],
        ownerKp, ownerKp, 'ac_role_g',
      );
      const hasRole = await readCall(server, contractId, 'has_role',
        [symVal('operator'), addrVal(operatorAKp.publicKey())], ownerKp.publicKey());
      const count = await readCall(server, contractId, 'role_member_count',
        [symVal('operator')], ownerKp.publicKey());
      if (hasRole === true && count === 1) {
        msg = `has_role=true, count=1 ✔`;
      } else {
        pass = false;
        msg = `has_role=${hasRole}, count=${count}`;
      }
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C2', 'grant role', pass, msg);
  } else {
    skipCheck('C2', 'grant role', 'C1 failed');
  }

  // C3 — protected call
  const c3Dep = checks.find((c) => c.id === 'C2')?.pass;
  if (c3Dep) {
    let pass = true;
    let msg = '';
    try {
      await onChainCall(
        server, contractId, 'set_value',
        [addrVal(operatorAKp.publicKey()), u32Val(42)],
        operatorAKp, operatorAKp, 'value_set',
      );
      const val = await readCall(server, contractId, 'get_value', [], ownerKp.publicKey());
      if (Number(val) === 42) {
        msg = `get_value()=42 ✔`;
      } else {
        pass = false;
        msg = `get_value()=${val}, expected 42`;
      }
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C3', 'protected call by operator', pass, msg);
  } else {
    skipCheck('C3', 'protected call by operator', 'C2 failed or skipped');
  }

  // C4 — missing role
  {
    let pass = true;
    let msg = '';
    try {
      const sim = await simCall(server, contractId, 'set_value',
        [addrVal(outsiderKp.publicKey()), u32Val(99)], outsiderKp.publicKey());
      debugRejection('C4', sim);
      const verdict = judgeRejection(sim, 4); // MissingRole
      if (verdict.pass) {
        msg = `Outsider's set_value rejected with MissingRole ✔`;
      } else {
        pass = false;
        msg = verdict.message;
      }
    } catch (err) {
      pass = false;
      msg = `unexpected throw: ${err.message}`;
    }
    recordCheck('C4', 'missing role rejection', pass, msg);
  }

  // C5 — not the owner
  {
    let pass = true;
    let msg = '';
    try {
      const sim = await simCall(server, contractId, 'grant_role',
        [addrVal(outsiderKp.publicKey()), symVal('operator'), addrVal(outsiderKp.publicKey())],
        outsiderKp.publicKey());
      debugRejection('C5', sim);
      const verdict = judgeRejection(sim, 3); // Unauthorised
      if (verdict.pass) {
        msg = `Outsider's grant_role rejected with Unauthorised ✔`;
      } else {
        pass = false;
        msg = verdict.message;
      }
    } catch (err) {
      pass = false;
      msg = `unexpected throw: ${err.message}`;
    }
    recordCheck('C5', 'unauthorised grant rejection', pass, msg);
  }

  // C6 — pause
  const c6Dep = checks.find((c) => c.id === 'C2')?.pass && checks.find((c) => c.id === 'C3')?.pass;
  if (c6Dep) {
    let pass = true;
    let msg = '';
    try {
      // Grant pauser to B.
      await onChainCall(server, contractId, 'grant_role',
        [addrVal(ownerKp.publicKey()), symVal('pauser'), addrVal(pauserBKp.publicKey())],
        ownerKp, ownerKp, 'ac_role_g');

      // B pauses.
      await onChainCall(server, contractId, 'pause',
        [addrVal(pauserBKp.publicKey())], pauserBKp, pauserBKp, 'ac_paused');

      const paused = await readCall(server, contractId, 'is_paused', [], ownerKp.publicKey());
      if (paused !== true) { pass = false; msg += `is_paused=false after pause; `; }

      // Operator set_value rejected with Paused.
      const simPaused = await simCall(server, contractId, 'set_value',
        [addrVal(operatorAKp.publicKey()), u32Val(0)], operatorAKp.publicKey());
      debugRejection('C6-paused', simPaused);
      const pausedVerdict = judgeRejection(simPaused, 5); // Paused
      if (!pausedVerdict.pass) { pass = false; msg += `set_value not rejected with Paused: ${pausedVerdict.message}; `; }

      // B's unpause rejected with Unauthorised.
      const simUnpause = await simCall(server, contractId, 'unpause',
        [addrVal(pauserBKp.publicKey())], pauserBKp.publicKey());
      debugRejection('C6-unpause', simUnpause);
      const unpauseVerdict = judgeRejection(simUnpause, 3); // Unauthorised
      if (!unpauseVerdict.pass) { pass = false; msg += `pauser unpause not rejected with Unauthorised: ${unpauseVerdict.message}; `; }

      // Owner unpauses.
      await onChainCall(server, contractId, 'unpause',
        [addrVal(ownerKp.publicKey())], ownerKp, ownerKp, 'ac_unpaus');

      const unpaused = await readCall(server, contractId, 'is_paused', [], ownerKp.publicKey());
      if (unpaused !== false) { pass = false; msg += `is_paused=true after unpause; `; }

      // Operator can set_value again.
      await onChainCall(server, contractId, 'set_value',
        [addrVal(operatorAKp.publicKey()), u32Val(100)], operatorAKp, operatorAKp, 'value_set');

      // Pausing twice rejected with AlreadyPaused.
      await onChainCall(server, contractId, 'pause',
        [addrVal(pauserBKp.publicKey())], pauserBKp, pauserBKp, 'ac_paused');
      const simDouble = await simCall(server, contractId, 'pause',
        [addrVal(pauserBKp.publicKey())], pauserBKp.publicKey());
      debugRejection('C6-double', simDouble);
      const doubleVerdict = judgeRejection(simDouble, 10); // AlreadyPaused
      if (!doubleVerdict.pass) { pass = false; msg += `double pause not rejected with AlreadyPaused: ${doubleVerdict.message}; `; }

      // Owner unpauses to restore state for later checks.
      await onChainCall(server, contractId, 'unpause',
        [addrVal(ownerKp.publicKey())], ownerKp, ownerKp, 'ac_unpaus');

      if (pass) msg = 'pause/unpause cycle, AlreadyPaused ✔';
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C6', 'pause', pass, msg);
  } else {
    skipCheck('C6', 'pause', 'C2 or C3 failed or skipped');
  }

  // C7 — role admin
  {
    let pass = true;
    let msg = '';
    try {
      // Owner sets operator's admin role to 'admin'.
      await onChainCall(server, contractId, 'set_role_admin',
        [addrVal(ownerKp.publicKey()), symVal('operator'), symVal('admin')],
        ownerKp, ownerKp, 'ac_adm_s');

      // Owner grants 'admin' to C.
      await onChainCall(server, contractId, 'grant_role',
        [addrVal(ownerKp.publicKey()), symVal('admin'), addrVal(adminCKp.publicKey())],
        ownerKp, ownerKp, 'ac_role_g');

      // C grants 'operator' to D.
      await onChainCall(server, contractId, 'grant_role',
        [addrVal(adminCKp.publicKey()), symVal('operator'), addrVal(operatorDKp.publicKey())],
        adminCKp, adminCKp, 'ac_role_g');

      // D can set_value.
      await onChainCall(server, contractId, 'set_value',
        [addrVal(operatorDKp.publicKey()), u32Val(200)], operatorDKp, operatorDKp, 'value_set');

      // Owner moves admin role to 'pauser' (so 'admin' holders lose grant authority).
      await onChainCall(server, contractId, 'set_role_admin',
        [addrVal(ownerKp.publicKey()), symVal('operator'), symVal('pauser')],
        ownerKp, ownerKp, 'ac_adm_s');

      // C's next grant_role is rejected with Unauthorised.
      const simC = await simCall(server, contractId, 'grant_role',
        [addrVal(adminCKp.publicKey()), symVal('operator'), addrVal(outsiderKp.publicKey())],
        adminCKp.publicKey());
      debugRejection('C7-c-grant', simC);
      const cVerdict = judgeRejection(simC, 3); // Unauthorised
      if (!cVerdict.pass) { pass = false; msg += `C's grant not rejected with Unauthorised: ${cVerdict.message}; `; }

      if (pass) msg = 'admin delegation, D can set_value, C loses authority ✔';
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C7', 'role admin', pass, msg);
  }

  // C8 — revoke and renounce
  const c8Dep = checks.find((c) => c.id === 'C2')?.pass && checks.find((c) => c.id === 'C7')?.pass;
  if (c8Dep) {
    let pass = true;
    let msg = '';
    try {
      // Count before.
      const countBefore = await readCall(server, contractId, 'role_member_count',
        [symVal('operator')], ownerKp.publicKey());

      // Owner revokes D.
      await onChainCall(server, contractId, 'revoke_role',
        [addrVal(ownerKp.publicKey()), symVal('operator'), addrVal(operatorDKp.publicKey())],
        ownerKp, ownerKp, 'ac_role_r');

      const dHasRole = await readCall(server, contractId, 'has_role',
        [symVal('operator'), addrVal(operatorDKp.publicKey())], ownerKp.publicKey());
      const countAfterRevoke = await readCall(server, contractId, 'role_member_count',
        [symVal('operator')], ownerKp.publicKey());

      if (dHasRole !== false) { pass = false; msg += `D still has operator after revoke; `; }
      if (Number(countAfterRevoke) !== Number(countBefore) - 1) {
        pass = false;
        msg += `count after revoke: ${countAfterRevoke} (expected ${Number(countBefore)-1}); `;
      }

      // A renounces.
      await onChainCall(server, contractId, 'renounce_role',
        [addrVal(operatorAKp.publicKey()), symVal('operator')], operatorAKp, operatorAKp, 'ac_renoun');

      const aHasRole = await readCall(server, contractId, 'has_role',
        [symVal('operator'), addrVal(operatorAKp.publicKey())], ownerKp.publicKey());
      const countAfterRenounce = await readCall(server, contractId, 'role_member_count',
        [symVal('operator')], ownerKp.publicKey());

      if (aHasRole !== false) { pass = false; msg += `A still has operator after renounce; `; }

      // Revoking D again (non-member) succeeds without changing count.
      // This is a no-op — no event is emitted and we do NOT tally it.
      await onChainCall(server, contractId, 'revoke_role',
        [addrVal(ownerKp.publicKey()), symVal('operator'), addrVal(operatorDKp.publicKey())],
        ownerKp, ownerKp);

      const countAfterNoopRevoke = await readCall(server, contractId, 'role_member_count',
        [symVal('operator')], ownerKp.publicKey());
      if (Number(countAfterNoopRevoke) !== Number(countAfterRenounce)) {
        pass = false;
        msg += `noop revoke changed count: ${countAfterRenounce} → ${countAfterNoopRevoke}; `;
      }

      if (pass) msg = `revoke D, renounce A, noop revoke leaves count unchanged ✔`;
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C8', 'revoke and renounce', pass, msg);
  } else {
    skipCheck('C8', 'revoke and renounce', 'C2 or C7 failed or skipped');
  }

  // C9 — events: MOVED to run after C10 and C11 (see below). The events of
  // ownership transfer (C10) and TTL (C11) do not exist when this check used
  // to run; it now runs last, so every event of the run is already on chain.

  // C10 — ownership transfer
  {
    let pass = true;
    let msg = '';
    try {
      // InvalidDuration: 0 is rejected.
      const simZero = await simCall(server, contractId, 'transfer_ownership',
        [addrVal(ownerKp.publicKey()), addrVal(newOwnerKp.publicKey()), u32Val(0)],
        ownerKp.publicKey());
      debugRejection('C10-zero', simZero);
      const zeroVerdict = judgeRejection(simZero, 9); // InvalidDuration
      if (!zeroVerdict.pass) { pass = false; msg += `zero duration not rejected: ${zeroVerdict.message}; `; }

      // Start transfer with valid duration.
      await onChainCall(server, contractId, 'transfer_ownership',
        [addrVal(ownerKp.publicKey()), addrVal(newOwnerKp.publicKey()), u32Val(500)],
        ownerKp, ownerKp, 'ac_own_s');

      // Wrong account accept rejected.
      const simWrong = await simCall(server, contractId, 'accept_ownership',
        [addrVal(outsiderKp.publicKey())], outsiderKp.publicKey());
      debugRejection('C10-wrong', simWrong);
      const wrongVerdict = judgeRejection(simWrong, 3); // Unauthorised
      if (!wrongVerdict.pass) { pass = false; msg += `wrong accept not Unauthorised: ${wrongVerdict.message}; `; }

      // New owner accepts.
      await onChainCall(server, contractId, 'accept_ownership',
        [addrVal(newOwnerKp.publicKey())], newOwnerKp, newOwnerKp, 'ac_own_a');

      const newOwner = await readCall(server, contractId, 'owner', [], newOwnerKp.publicKey());
      if (newOwner !== newOwnerKp.publicKey()) {
        pass = false; msg += `owner()=${newOwner} after accept; `;
      }

      // Old owner's pause rejected.
      const simOldPause = await simCall(server, contractId, 'pause',
        [addrVal(ownerKp.publicKey())], ownerKp.publicKey());
      debugRejection('C10-old-pause', simOldPause);
      const oldPauseVerdict = judgeRejection(simOldPause, 3); // Unauthorised
      if (!oldPauseVerdict.pass) { pass = false; msg += `old owner pause not Unauthorised; `; }

      // Old owner's transfer rejected.
      const simOldTransfer = await simCall(server, contractId, 'transfer_ownership',
        [addrVal(ownerKp.publicKey()), addrVal(outsiderKp.publicKey()), u32Val(100)],
        ownerKp.publicKey());
      debugRejection('C10-old-transfer', simOldTransfer);
      const oldTransferVerdict = judgeRejection(simOldTransfer, 3); // Unauthorised
      if (!oldTransferVerdict.pass) { pass = false; msg += `old owner transfer not Unauthorised; `; }

      // New owner can pause.
      await onChainCall(server, contractId, 'pause',
        [addrVal(newOwnerKp.publicKey())], newOwnerKp, newOwnerKp, 'ac_paused');
      await onChainCall(server, contractId, 'unpause',
        [addrVal(newOwnerKp.publicKey())], newOwnerKp, newOwnerKp, 'ac_unpaus');

      // Test expired transfer: start a transfer with very short validity (10 ledgers),
      // wait for it to expire, then try to accept.
      const latestLedger = await server.getLatestLedger();
      const expiryLedger = latestLedger.sequence + 15; // expire soon

      await onChainCall(server, contractId, 'transfer_ownership',
        [addrVal(newOwnerKp.publicKey()), addrVal(outsiderKp.publicKey()), u32Val(10)],
        newOwnerKp, newOwnerKp, 'ac_own_s');

      log(`  Waiting for transfer to expire (target ledger ≈ ${expiryLedger})…`);
      await waitForLedger(expiryLedger, async () => {
        const ll = await server.getLatestLedger();
        return ll.sequence;
      }, { pollIntervalMs: 5_000 });

      const simExpired = await simCall(server, contractId, 'accept_ownership',
        [addrVal(outsiderKp.publicKey())], outsiderKp.publicKey());
      debugRejection('C10-expired', simExpired);
      const expiredVerdict = judgeRejection(simExpired, 8); // TransferExpired
      if (!expiredVerdict.pass) { pass = false; msg += `expired accept not TransferExpired: ${expiredVerdict.message}; `; }

      if (pass) msg = 'full ownership cycle, old owner locked out, expired transfer rejected ✔';
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C10', 'ownership transfer', pass, msg);
  }

  // C11 — TTL
  const c11Dep = checks.find((c) => c.id === 'C2')?.pass;
  if (c11Dep) {
    let pass = true;
    let msg = '';
    try {
      // Build ledger key for the contract instance.
      const instanceKey = xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Address(contractId).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent(),
        }),
      ).toXDR('base64');

      const entriesResult = await getLedgerEntries(RPC_URL, [instanceKey]);
      const entries = entriesResult?.entries ?? [];

      let instanceLiveUntilBefore = null;
      if (entries.length > 0 && entries[0].liveUntilLedgerSeq != null) {
        instanceLiveUntilBefore = entries[0].liveUntilLedgerSeq;
        log(`  Instance liveUntilLedgerSeq before bump: ${instanceLiveUntilBefore}`);
      } else {
        pass = false;
        msg += `Could not read instance TTL; `;
      }

      // Call bump_instance. This exercises the call path regardless of whether
      // the TTL is below threshold (the test network usually has a fresh entry
      // already well above the threshold; this cannot be forced in a single run).
      const curOwner = checks.find((c) => c.id === 'C10')?.pass ? newOwnerKp : ownerKp;
      await onChainCall(server, contractId, 'bump_instance', [], curOwner, curOwner);

      const entriesAfter = await getLedgerEntries(RPC_URL, [instanceKey]);
      const instanceLiveUntilAfter = entriesAfter?.entries?.[0]?.liveUntilLedgerSeq ?? null;
      log(`  Instance liveUntilLedgerSeq after bump: ${instanceLiveUntilAfter}`);

      const INSTANCE_THRESHOLD = 100_800;
      if (instanceLiveUntilBefore != null && instanceLiveUntilAfter != null) {
        const latestLedger = await server.getLatestLedger();
        const remainingBefore = instanceLiveUntilBefore - latestLedger.sequence;
        if (remainingBefore < INSTANCE_THRESHOLD) {
          if (instanceLiveUntilAfter > instanceLiveUntilBefore) {
            msg += `instance TTL extended (${instanceLiveUntilBefore}→${instanceLiveUntilAfter}) ✔; `;
          } else {
            pass = false;
            msg += `instance TTL not extended after bump (${instanceLiveUntilBefore}→${instanceLiveUntilAfter}); `;
          }
        } else {
          // The instance already has more than the threshold of life left.
          // bump_instance correctly did nothing, but we cannot observe an
          // extension on this run. The unit tests (test_bump_instance_extends_ttl)
          // prove the extension; this run proves only the call path works.
          msg += `bump_instance: extension not observable this run — entry already had ` +
            `${remainingBefore} ledgers of life left (threshold ${INSTANCE_THRESHOLD}); ` +
            `extension is proven by unit tests, not by this run; `;
        }
      }

      // bump_role on a live member: pauserB still holds the pauser role.
      // Run the call on-chain and confirm has_role is still true afterwards.
      // Also read liveUntilLedgerSeq before and after via getLedgerEntries.
      //
      // AcKey::RoleMember(role, account) encodes as a Vec, not a Map:
      //   ScVal::Vec([Symbol("RoleMember"), Symbol(role), Address(account)])
      // This matches the snapshot files under contracts/demo/test_snapshots/.
      const pauserRoleMemberKey = roleMemberLedgerKey(contractId, 'pauser', pauserBKp.publicKey());

      const memberBefore = await getLedgerEntries(RPC_URL, [pauserRoleMemberKey]);
      const memberLiveBefore = memberBefore?.entries?.[0]?.liveUntilLedgerSeq ?? null;
      log(`  Pauser B RoleMember liveUntilLedgerSeq before bump_role: ${memberLiveBefore ?? '(key not found)'}`);

      if (memberLiveBefore == null) {
        pass = false;
        msg += `bump_role: could not read liveUntilLedgerSeq for pauser B's RoleMember entry before bump — key not found; `;
      }

      // Call bump_role on a live member.
      await onChainCall(server, contractId, 'bump_role',
        [symVal('pauser'), addrVal(pauserBKp.publicKey())], curOwner, curOwner);

      const memberAfter = await getLedgerEntries(RPC_URL, [pauserRoleMemberKey]);
      const memberLiveAfter = memberAfter?.entries?.[0]?.liveUntilLedgerSeq ?? null;
      log(`  Pauser B RoleMember liveUntilLedgerSeq after  bump_role: ${memberLiveAfter ?? '(key not found)'}`);

      // Confirm pauserB still holds the role.
      const bStillHasRole = await readCall(server, contractId, 'has_role',
        [symVal('pauser'), addrVal(pauserBKp.publicKey())], curOwner.publicKey());
      if (bStillHasRole !== true) {
        pass = false;
        msg += `bump_role on live member changed membership: has_role=${bStillHasRole}; `;
      } else {
        const latestLedger = await server.getLatestLedger();
        const ROLE_THRESHOLD = 100_800;
        const memberRemaining = memberLiveBefore != null
          ? memberLiveBefore - latestLedger.sequence : null;
        if (memberLiveBefore != null && memberLiveAfter != null) {
          if (memberRemaining != null && memberRemaining < ROLE_THRESHOLD) {
            if (memberLiveAfter > memberLiveBefore) {
              msg += `bump_role on live member extended TTL (${memberLiveBefore}→${memberLiveAfter}) ✔; `;
            } else {
              pass = false;
              msg += `bump_role on live member did not extend TTL (${memberLiveBefore}→${memberLiveAfter}); `;
            }
          } else {
            // The entry already has more than the threshold of life left.
            // bump_role correctly does nothing, so the extension is not observable
            // on this run. Only the sandboxed unit tests prove the extension.
            msg += `bump_role(pauser B): member still has role ✔; ` +
              `extension not observable this run: remaining life ${memberRemaining ?? '?'} ` +
              `is above threshold ${ROLE_THRESHOLD}; ` +
              `unit tests cover the extension; `;
          }
        } else if (memberLiveBefore == null) {
          // Already handled above with a FAIL.
          msg += `bump_role(pauser B): member still has role ✔; liveUntilLedgerSeq unreadable before bump; `;
        } else {
          // After-bump read failed; not fatal but noted.
          msg += `bump_role(pauser B): member still has role ✔; liveUntilLedgerSeq unreadable after bump; `;
        }
      }

      // bump_role on a non-member is rejected with RoleNotFound.
      // operatorD was revoked in C8, so operatorD is a non-member now.
      const simBumpNonMember = await simCall(server, contractId, 'bump_role',
        [symVal('operator'), addrVal(operatorDKp.publicKey())], curOwner.publicKey());
      debugRejection('C11-bump-nonmember', simBumpNonMember);
      const bumpVerdict = judgeRejection(simBumpNonMember, 11); // RoleNotFound
      if (!bumpVerdict.pass) { pass = false; msg += `bump_role non-member: ${bumpVerdict.message}; `; }
      else msg += `bump_role(non-member) rejected with RoleNotFound ✔`;

      log(`  What this check does not prove: that bump_instance or bump_role actually extended`);
      log(`  the TTL this run if the entry was already above the library's threshold (~7 days).`);
      log(`  The extension is proven by unit tests that read the real TTL values.`);
    } catch (err) {
      pass = false;
      msg = err.message;
    }
    recordCheck('C11', 'TTL', pass, msg);
  } else {
    skipCheck('C11', 'TTL', 'C2 failed or skipped');
  }

  // C9 — events (runs last, after C10 and C11, so all events of the run exist)
  //
  // C9 moved here from between C8 and C10. The ownership events (ac_own_s,
  // ac_own_a) are produced by C10 and cannot exist when C9 used to run. By
  // running last, C9 can compare exact counts for every documented topic.
  if (firstLedger != null) {
    let pass = true;
    let msg = '';
    try {
      // Fetch ALL events for this contract from the first ledger, paginating.
      const { events, latestLedger: evLatest, pages } = await fetchAllContractEvents(
        RPC_URL, contractId, firstLedger,
      );
      log(`  Fetched ${events.length} event(s) across ${pages} page(s), ` +
        `startLedger=${firstLedger}, latestLedger=${evLatest}`);

      // Count by topic name. decodeEventTopicName normalises Buffer to string.
      const found = countEventsByTopic(events);

      // Print unique topic names for diagnostics.
      const uniqueTopics = [...found.keys()].sort();
      log(`  Event topics seen: ${uniqueTopics.length > 0 ? uniqueTopics.join(', ') : '(none)'}`);

      // Build a comparison table: expected (from tally) vs found (from chain).
      const rows = [];
      let anyMismatch = false;
      for (const [topic, label] of Object.entries(EVENT_TOPICS)) {
        const expected = eventTally.get(topic) ?? 0;
        const actual = found.get(topic) ?? 0;
        const match = expected === actual;
        if (!match) anyMismatch = true;
        rows.push({ topic, label, expected, actual, match });
      }

      log('');
      log('  Topic            Exp  Got  Match');
      log('  ─────────────────────────────────');
      for (const { topic, expected, actual, match } of rows) {
        const icon = match ? '✔' : '✖';
        log(`  ${icon} ${topic.padEnd(12)}   ${String(expected).padStart(3)}  ${String(actual).padStart(3)}`);
      }
      log('');

      if (anyMismatch) {
        pass = false;
        const mismatches = rows.filter((r) => !r.match)
          .map((r) => `${r.topic}: expected ${r.expected}, found ${r.actual}`)
          .join('; ');
        msg = `Event count mismatches: ${mismatches}`;
        // Add ledger range so a retention problem is visible.
        msg += ` (startLedger=${firstLedger}, latestLedger=${evLatest})`;
      } else {
        const total = [...found.values()].reduce((a, b) => a + b, 0);
        msg = `All ${total} event(s) matched expected counts ✔`;
      }
    } catch (err) {
      pass = false;
      msg = `getEvents failed: ${err.message}`;
    }
    recordCheck('C9', 'events (exact counts, runs last)', pass, msg);
  } else {
    skipCheck('C9', 'events', 'firstLedger unknown');
  }

  // ---------------------------------------------------------------------------
  // Summary table
  // ---------------------------------------------------------------------------
  logSection('Summary');
  let anyFail = false;
  for (const c of checks) {
    const status = c.pass === null ? 'SKIPPED' : c.pass ? 'PASS' : 'FAIL';
    if (!c.pass && c.pass !== null) anyFail = true;
    log(`  ${status.padEnd(7)} ${c.id}: ${c.label}`);
    if (!c.pass) {
      log(`         ${truncate(c.message, SUMMARY_MAX)}`);
    }
  }
  log('');
  if (anyFail) {
    log('✖ Some checks FAILED — see above.');
  } else {
    log('✔ All executed checks passed.');
  }
  log('');
  log('NOTE: This run does NOT constitute a security audit.');
  log('      See docs/testnet.md for what this script proves and what it does not.');

  await flushLog();
  process.exit(anyFail ? 1 : 0);
}

main().catch(async (err) => {
  log(`\n✖ Fatal error: ${err.message}`);
  if (err.stack) log(err.stack);
  await flushLog();
  process.exit(1);
});
