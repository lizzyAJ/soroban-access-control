/**
 * Offline unit tests for lib.mjs helpers.
 * Run with: node --test test/lib.test.mjs
 * No network calls; no real keys on disk.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  xdr,
  nativeToScVal,
  Address,
  Keypair,
  StrKey,
  Networks,
  Operation,
  TransactionBuilder,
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
  ERROR_CODE_NAMES,
  buildDeployOperation,
  truncate,
  waitForLedger,
  sha256,
  sha256hex,
  DEMO_WASM_FILENAME,
  fetchAllContractEvents,
  EVENTS_MAX_PAGES,
  roleMemberLedgerKey,
} from '../lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');

// ---------------------------------------------------------------------------
// Helpers for building fake DiagnosticEvents in tests
// ---------------------------------------------------------------------------

/** Build a minimal DiagnosticEvent with given topics and data ScVals. */
function makeDiagEvent(topics, data) {
  const v0 = new xdr.ContractEventV0({ topics, data });
  const body = new xdr.ContractEventBody(0, v0);
  const event = new xdr.ContractEvent({
    ext: new xdr.ExtensionPoint(0, undefined),
    contractId: null,
    type: xdr.ContractEventType.contract(),
    body,
  });
  return new xdr.DiagnosticEvent({ inSuccessfulContractCall: true, event });
}

/** Encode a DiagnosticEvent to base64 XDR. */
function diagBase64(topics, data) {
  return makeDiagEvent(topics, data).toXDR('base64');
}

/** Make a contract-error ScVal for a given code. */
function contractErrVal(code) {
  return xdr.ScVal.scvError(xdr.ScError.sceContract(code));
}

/** Build a minimal parsed sim-like object from raw base64 event strings. */
function simWithEvents(base64Events, errorStr) {
  const events = base64Events.map((b) => xdr.DiagnosticEvent.fromXDR(b, 'base64'));
  const sim = { _parsed: true, events, latestLedger: 100 };
  if (errorStr != null) sim.error = errorStr;
  return sim;
}

// ---------------------------------------------------------------------------
// 1. rpcGetTransaction — with injected fake fetch
// ---------------------------------------------------------------------------

describe('rpcGetTransaction', () => {
  test('returns result on success', async () => {
    const fakeResult = { status: 'SUCCESS', ledger: 123456 };
    const fakeFetch = async () => ({
      json: async () => ({ jsonrpc: '2.0', id: 1, result: fakeResult }),
    });
    const result = await rpcGetTransaction('http://fake', 'abc123', fakeFetch);
    assert.deepEqual(result, fakeResult);
  });

  test('throws on RPC error response', async () => {
    const fakeFetch = async () => ({
      json: async () => ({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32600, message: 'Bad union switch' },
      }),
    });
    await assert.rejects(
      rpcGetTransaction('http://fake', 'abc', fakeFetch),
      /getTransaction RPC error/,
    );
  });

  test('propagates fetch network error', async () => {
    const fakeFetch = async () => {
      throw new Error('network failure');
    };
    await assert.rejects(rpcGetTransaction('http://fake', 'abc', fakeFetch), /network failure/);
  });
});

// ---------------------------------------------------------------------------
// 2. pollTransaction
// ---------------------------------------------------------------------------

describe('pollTransaction', () => {
  test('NOT_FOUND then PENDING then SUCCESS resolves', async () => {
    let call = 0;
    const sequence = ['NOT_FOUND', 'PENDING', 'SUCCESS'];
    const fakeFetch = async () => ({
      json: async () => ({
        jsonrpc: '2.0',
        id: 1,
        result: { status: sequence[Math.min(call++, sequence.length - 1)], ledger: 100 },
      }),
    });
    const result = await pollTransaction('http://fake', 'hash1', {
      timeoutMs: 30_000,
      pollIntervalMs: 1,
      fetchFn: fakeFetch,
    });
    assert.equal(result.status, 'SUCCESS');
  });

  test('FAILED includes hash and raw resultXdr in error message', async () => {
    const fakeFetch = async () => ({
      json: async () => ({
        jsonrpc: '2.0',
        id: 1,
        result: { status: 'FAILED', resultXdr: 'AAABAA==', hash: 'deadbeef' },
      }),
    });
    const err = await pollTransaction('http://fake', 'testhash', {
      timeoutMs: 30_000,
      pollIntervalMs: 1,
      fetchFn: fakeFetch,
    }).catch((e) => e);
    assert.ok(err instanceof Error, 'should throw');
    assert.match(err.message, /FAILED/);
    assert.match(err.message, /testhash/);
    assert.match(err.message, /AAABAA==/);
  });

  test('timeout reports last status and hash', async () => {
    // Always return PENDING — times out quickly.
    const fakeFetch = async () => ({
      json: async () => ({ jsonrpc: '2.0', id: 1, result: { status: 'PENDING' } }),
    });
    const err = await pollTransaction('http://fake', 'myhash', {
      timeoutMs: 50,
      pollIntervalMs: 1,
      fetchFn: fakeFetch,
    }).catch((e) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /timed out/);
    assert.match(err.message, /myhash/);
    assert.match(err.message, /PENDING/);
  });

  test('fetch errors propagate and are not swallowed', async () => {
    const fakeFetch = async () => {
      throw new Error('connection refused');
    };
    const err = await pollTransaction('http://fake', 'h', {
      timeoutMs: 50,
      pollIntervalMs: 1,
      fetchFn: fakeFetch,
    }).catch((e) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /connection refused/);
  });

  test('garbage resultMetaXdr in a SUCCESS result does not throw', async () => {
    // The result contains a SUCCESS with garbage metadata — should still resolve.
    let call = 0;
    const fakeFetch = async () => ({
      json: async () => ({
        jsonrpc: '2.0',
        id: 1,
        result: {
          status: call++ === 0 ? 'PENDING' : 'SUCCESS',
          resultMetaXdr: 'not-valid-base64!!!',
          ledger: 100,
        },
      }),
    });
    const result = await pollTransaction('http://fake', 'h', {
      timeoutMs: 10_000,
      pollIntervalMs: 1,
      fetchFn: fakeFetch,
    });
    assert.equal(result.status, 'SUCCESS');
    // The garbage XDR field is passed through, not parsed — no throw.
    assert.equal(result.resultMetaXdr, 'not-valid-base64!!!');
  });
});

// ---------------------------------------------------------------------------
// 3. getSimAuth / withSimAuth
// ---------------------------------------------------------------------------

describe('getSimAuth', () => {
  test('returns empty array when sim is null', () => {
    assert.deepEqual(getSimAuth(null), []);
  });

  test('returns empty array when result is absent', () => {
    assert.deepEqual(getSimAuth({}), []);
    assert.deepEqual(getSimAuth({ result: null }), []);
  });

  test('returns empty array when auth field is absent', () => {
    assert.deepEqual(getSimAuth({ result: {} }), []);
  });

  test('returns auth array from result.auth', () => {
    const auth = [{ dummy: 1 }];
    assert.deepEqual(getSimAuth({ result: { auth } }), auth);
  });

  test('top-level sim.auth is ignored', () => {
    // This proves a top-level auth spread is NOT used — only result.auth is.
    const sim = { auth: ['top_level_entry'], result: { auth: ['correct_entry'] } };
    assert.deepEqual(getSimAuth(sim), ['correct_entry']);
  });

  test('top-level sim.auth when result.auth absent returns empty', () => {
    const sim = { auth: ['top_level_entry'], result: {} };
    assert.deepEqual(getSimAuth(sim), []);
  });
});

describe('withSimAuth', () => {
  test('replaces result.auth non-mutably', () => {
    const original = { result: { auth: ['old'], retval: 'x' }, latestLedger: 5 };
    const newEntries = ['new1', 'new2'];
    const updated = withSimAuth(original, newEntries);
    assert.deepEqual(updated.result.auth, newEntries);
    assert.equal(updated.result.retval, 'x');
    assert.equal(updated.latestLedger, 5);
    // Original is unchanged.
    assert.deepEqual(original.result.auth, ['old']);
  });

  test('creates result object when missing', () => {
    const updated = withSimAuth({}, ['entry']);
    assert.deepEqual(updated.result.auth, ['entry']);
  });

  test('handles null sim gracefully', () => {
    const updated = withSimAuth(null, ['e']);
    assert.deepEqual(updated.result.auth, ['e']);
  });
});

// assembleTransaction uses result.auth — verify it ends up in the operation
describe('assembleTransaction uses result.auth', () => {
  test('signed entries placed via withSimAuth reach the operation auth field', async () => {
    // This test verifies two things:
    //
    // 1. getSimAuth reads from result.auth (not from a top-level auth field).
    // 2. withSimAuth injects entries into result.auth so assembleTransaction
    //    picks them up (confirmed by inspecting the SDK source: it reads
    //    success.result.auth, not sim.auth).

    const kp = Keypair.random();

    // Build a valid minimal SorobanTransactionData (required by parseRawSimulation).
    const minimalData = new xdr.SorobanTransactionData({
      ext: new xdr.ExtensionPoint(0, undefined),
      resources: new xdr.SorobanResources({
        footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
        instructions: 0,
        readBytes: 0,
        writeBytes: 0,
      }),
      resourceFee: xdr.Int64.fromXDR(Buffer.alloc(8, 0)),
    });
    const dataB64 = minimalData.toXDR('base64');

    // Build a fake SorobanAuthorizationEntry we can use as a test fixture.
    const fakeEntry = (() => {
      const nonceBuf = Buffer.alloc(8, 0);
      const invocation = new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: new Address(kp.publicKey()).toScAddress(),
            functionName: 'test',
            args: [],
          }),
        ),
        subInvocations: [],
      });
      const addrCreds = new xdr.SorobanAddressCredentials({
        address: new Address(kp.publicKey()).toScAddress(),
        nonce: xdr.Int64.fromXDR(nonceBuf),
        signatureExpirationLedger: 1000,
        signature: xdr.ScVal.scvVoid(),
      });
      return new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(addrCreds),
        rootInvocation: invocation,
      });
    })();

    // --- Proof 1: getSimAuth reads result.auth, not top-level auth ---
    const topLevelSim = { auth: [fakeEntry], result: {} };
    assert.deepEqual(getSimAuth(topLevelSim), [], 'top-level sim.auth must be ignored');

    const resultSim = { result: { auth: [fakeEntry] } };
    assert.deepEqual(getSimAuth(resultSim), [fakeEntry], 'result.auth must be returned');

    // --- Proof 2: withSimAuth puts entries into result.auth ---
    const startSim = { _parsed: true, latestLedger: 100, result: { auth: [] } };
    const updated = withSimAuth(startSim, [fakeEntry]);
    assert.equal(getSimAuth(updated).length, 1, 'one entry after withSimAuth');
    assert.equal(getSimAuth(updated)[0], fakeEntry, 'same entry object');

    // --- Proof 3: parseRawSimulation puts auth entries into result.auth ---
    // assembleTransaction calls parseRawSimulation which reads results[0].auth
    // and places it at success.result.auth (confirmed by SDK source inspection).
    const parsed = SorobanRpc.parseRawSimulation({
      id: 1,
      latestLedger: 100,
      minResourceFee: '100',
      transactionData: dataB64,
      results: [
        {
          auth: [fakeEntry.toXDR('base64')],
          xdr: xdr.ScVal.scvVoid().toXDR('base64'),
        },
      ],
    });

    const parsedAuth = getSimAuth(parsed);
    assert.equal(parsedAuth.length, 1, 'parseRawSimulation puts auth in result.auth');
    assert.equal(
      parsedAuth[0].toXDR('hex'),
      fakeEntry.toXDR('hex'),
      'auth entry round-trips via parseRawSimulation → result.auth',
    );
  });
});

// ---------------------------------------------------------------------------
// 4. extractContractErrorCodes
// ---------------------------------------------------------------------------

describe('extractContractErrorCodes', () => {
  test('code in a topic', () => {
    const b64 = diagBase64([contractErrVal(4)], xdr.ScVal.scvVoid());
    const sim = simWithEvents([b64]);
    const { codes } = extractContractErrorCodes(sim);
    assert.deepEqual(codes, [4]);
  });

  test('code in data', () => {
    const b64 = diagBase64([xdr.ScVal.scvSymbol('foo')], contractErrVal(5));
    const { codes } = extractContractErrorCodes(simWithEvents([b64]));
    assert.deepEqual(codes, [5]);
  });

  test('code nested in a vec in data', () => {
    const b64 = diagBase64(
      [xdr.ScVal.scvSymbol('foo')],
      xdr.ScVal.scvVec([contractErrVal(3)]),
    );
    const { codes } = extractContractErrorCodes(simWithEvents([b64]));
    assert.deepEqual(codes, [3]);
  });

  test('code nested in a map key', () => {
    const b64 = diagBase64(
      [xdr.ScVal.scvSymbol('foo')],
      xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: contractErrVal(10), val: xdr.ScVal.scvVoid() })]),
    );
    const { codes } = extractContractErrorCodes(simWithEvents([b64]));
    assert.deepEqual(codes, [10]);
  });

  test('code nested in a map value', () => {
    const b64 = diagBase64(
      [xdr.ScVal.scvSymbol('foo')],
      xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvVoid(), val: contractErrVal(11) })]),
    );
    const { codes } = extractContractErrorCodes(simWithEvents([b64]));
    assert.deepEqual(codes, [11]);
  });

  test('code only in the error string fallback', () => {
    const sim = { _parsed: true, events: [], error: 'Error(Contract, #9)' };
    const { codes } = extractContractErrorCodes(sim);
    assert.deepEqual(codes, [9]);
  });

  test('no codes found', () => {
    const b64 = diagBase64([xdr.ScVal.scvSymbol('no_error')], xdr.ScVal.scvVoid());
    const { codes } = extractContractErrorCodes(simWithEvents([b64]));
    assert.deepEqual(codes, []);
  });

  test('malformed event is skipped without throwing', () => {
    const goodB64 = diagBase64([contractErrVal(1)], xdr.ScVal.scvVoid());
    // Inject a malformed event object (not a valid DiagnosticEvent).
    const sim = {
      _parsed: true,
      events: [
        { event: () => { throw new Error('bad'); } }, // malformed
        xdr.DiagnosticEvent.fromXDR(goodB64, 'base64'),
      ],
    };
    const { codes } = extractContractErrorCodes(sim);
    assert.deepEqual(codes, [1], 'good event should still be scanned');
  });

  test('two codes from two events returned in encounter order', () => {
    const b64a = diagBase64([contractErrVal(2)], contractErrVal(7));
    const b64b = diagBase64([contractErrVal(8)], xdr.ScVal.scvVoid());
    const { codes } = extractContractErrorCodes(simWithEvents([b64a, b64b]));
    // 2 and 7 from first event, 8 from second; deduped but in order.
    assert.deepEqual(codes, [2, 7, 8]);
  });

  test('two codes in one event (topic and data) returned in order', () => {
    const b64 = diagBase64([contractErrVal(2)], contractErrVal(7));
    const { codes } = extractContractErrorCodes(simWithEvents([b64]));
    assert.deepEqual(codes, [2, 7]);
  });
});

// ---------------------------------------------------------------------------
// 5. judgeRejection — strict match
// ---------------------------------------------------------------------------

describe('judgeRejection', () => {
  test('pass when expected code is found', () => {
    const b64 = diagBase64([contractErrVal(4)], xdr.ScVal.scvVoid());
    const sim = simWithEvents([b64], 'some error');
    const { pass, message } = judgeRejection(sim, 4);
    assert.ok(pass, `should pass: ${message}`);
  });

  test('fail when expected code not found (different code present)', () => {
    const b64 = diagBase64([contractErrVal(5)], xdr.ScVal.scvVoid());
    const sim = simWithEvents([b64], 'some error');
    const { pass, message } = judgeRejection(sim, 3);
    assert.ok(!pass, 'should fail');
    assert.match(message, /MissingRole|expected.*3/i);
    assert.match(message, /Paused|found.*5/i);
  });

  test('fail when no codes found', () => {
    const sim = simWithEvents([], 'generic error');
    const { pass, message } = judgeRejection(sim, 3);
    assert.ok(!pass);
    assert.match(message, /no contract error codes/);
  });

  test('fail when simulation succeeded (not an error)', () => {
    // A "success" sim: has result with no error.
    const sim = {
      _parsed: true,
      latestLedger: 100,
      minResourceFee: '100',
      transactionData: {},
      result: { auth: [], retval: xdr.ScVal.scvVoid() },
    };
    const { pass, message } = judgeRejection(sim, 4);
    assert.ok(!pass);
    assert.match(message, /succeeded/);
  });

  test('code-to-name map is used in failure message', () => {
    const b64 = diagBase64([contractErrVal(5)], xdr.ScVal.scvVoid());
    const sim = simWithEvents([b64], 'err');
    const { pass, message } = judgeRejection(sim, 3);
    assert.ok(!pass);
    // Should name both expected and found codes.
    assert.match(message, /Unauthorised/);
    assert.match(message, /Paused/);
  });
});

// ---------------------------------------------------------------------------
// 6. ERROR_CODE_NAMES map vs errors.rs enum
// ---------------------------------------------------------------------------

describe('ERROR_CODE_NAMES matches errors.rs', () => {
  test('map agrees with the Rust enum in access-control/src/errors.rs', () => {
    const errorsRs = readFileSync(
      resolve(REPO_ROOT, 'access-control', 'src', 'errors.rs'),
      'utf8',
    );

    // Extract variants: `VariantName = <number>,`
    const variants = {};
    for (const m of errorsRs.matchAll(/^\s+(\w+)\s*=\s*(\d+)\s*,/gm)) {
      variants[Number(m[2])] = m[1];
    }

    assert.ok(Object.keys(variants).length > 0, 'No variants found — regex may need updating');

    for (const [codeStr, name] of Object.entries(variants)) {
      const code = Number(codeStr);
      assert.equal(
        ERROR_CODE_NAMES[code],
        name,
        `Code ${code}: map has "${ERROR_CODE_NAMES[code]}", errors.rs has "${name}"`,
      );
    }

    // Also assert no extra codes in the map.
    for (const [codeStr, name] of Object.entries(ERROR_CODE_NAMES)) {
      const code = Number(codeStr);
      assert.equal(
        variants[code],
        name,
        `Code ${code} in map ("${name}") not found in errors.rs`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 7. buildDeployOperation — constructor arg is included
// ---------------------------------------------------------------------------

describe('buildDeployOperation', () => {
  test('built operation contains constructorArgs with owner address', () => {
    const kp = Keypair.random();
    const ownerKp = Keypair.random();
    const deployerAddress = kp.publicKey();
    const ownerAddress = ownerKp.publicKey();
    const wasmHash = Buffer.alloc(32, 0xab);
    const salt = Buffer.alloc(32, 0x01);

    // buildDeployOperation requires both deployer (for contract-ID preimage)
    // and owner (the __constructor argument).
    const op = buildDeployOperation(wasmHash, salt, deployerAddress, ownerAddress);

    // Operation.createCustomContract returns an XDR operation object.
    // Add it to a transaction and read it back as a decoded operation.
    const sourceAcc = {
      accountId: () => kp.publicKey(),
      sequenceNumber: () => '0',
      incrementSequenceNumber: () => {},
    };
    const tx = new TransactionBuilder(sourceAcc, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(op)
      .setTimeout(300)
      .build();

    const txOp = tx.operations[0];
    assert.equal(txOp.type, 'invokeHostFunction');

    // In SDK 13.3.0, createCustomContract with constructorArgs produces V2.
    const funcName = txOp.func.switch().name;
    assert.equal(funcName, 'hostFunctionTypeCreateContractV2', `Unexpected: ${funcName}`);

    // Extract constructorArgs.
    const cv2 = txOp.func.createContractV2();
    const constructorArgs = cv2.constructorArgs();
    assert.ok(Array.isArray(constructorArgs), 'constructorArgs should be an array');
    assert.equal(constructorArgs.length, 1, 'one constructor arg (owner)');
    assert.equal(constructorArgs[0].switch().name, 'scvAddress', 'arg should be an address');

    // Verify the owner address matches.
    const argAddr = constructorArgs[0].address().accountId().ed25519();
    const expectedRaw = Keypair.fromPublicKey(ownerAddress).rawPublicKey();
    assert.ok(argAddr.equals(expectedRaw), 'owner address in constructor arg must match');

    // Verify the deployer address is in the contract-ID preimage.
    const preimage = cv2.contractIdPreimage().fromAddress();
    const preimageAddrRaw = preimage.address().accountId().ed25519();
    const expectedDeployerRaw = Keypair.fromPublicKey(deployerAddress).rawPublicKey();
    assert.ok(preimageAddrRaw.equals(expectedDeployerRaw), 'deployer address in preimage must match');
  });
});

// ---------------------------------------------------------------------------
// 8. truncate
// ---------------------------------------------------------------------------

describe('truncate', () => {
  test('short strings are unchanged', () => {
    assert.equal(truncate('hello', 10), 'hello');
  });

  test('long strings are truncated to maxLen with ellipsis', () => {
    const result = truncate('abcdefghij', 5);
    assert.equal(result.length, 5);
    assert.match(result, /…$/);
  });

  test('exactly maxLen is not truncated', () => {
    assert.equal(truncate('abcde', 5), 'abcde');
  });

  test('non-string is converted', () => {
    assert.equal(truncate(12345, 10), '12345');
  });
});

// ---------------------------------------------------------------------------
// 9. waitForLedger — with injected fake
// ---------------------------------------------------------------------------

describe('waitForLedger', () => {
  test('resolves immediately when target already reached', async () => {
    const getLatest = async () => 500;
    const reached = await waitForLedger(500, getLatest, { pollIntervalMs: 1 });
    assert.ok(reached >= 500);
  });

  test('polls until target is reached', async () => {
    let call = 0;
    const getLatest = async () => [100, 110, 120][Math.min(call++, 2)];
    const reached = await waitForLedger(120, getLatest, { pollIntervalMs: 1 });
    assert.ok(reached >= 120);
  });

  test('throws with where-it-stopped info on timeout', async () => {
    const getLatest = async () => 100; // never advances
    const err = await waitForLedger(999, getLatest, {
      timeoutMs: 20,
      pollIntervalMs: 5,
    }).catch((e) => e);
    assert.ok(err instanceof Error);
    assert.match(err.message, /timed out/);
    assert.match(err.message, /target=999/);
  });
});

// ---------------------------------------------------------------------------
// 10. sha256 helpers
// ---------------------------------------------------------------------------

describe('sha256', () => {
  test('returns a 32-byte Buffer', () => {
    const result = sha256(Buffer.from('hello'));
    assert.ok(result instanceof Buffer);
    assert.equal(result.length, 32);
  });

  test('hex output is lowercase hex string of length 64', () => {
    const hex = sha256hex(Buffer.from('hello'));
    assert.equal(hex.length, 64);
    assert.match(hex, /^[0-9a-f]+$/);
  });

  test('known SHA-256 of empty string', () => {
    const hex = sha256hex(Buffer.alloc(0));
    assert.equal(hex, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

// ---------------------------------------------------------------------------
// 11. fetchAllContractEvents — offline pagination tests
//
// All tests use a fake fetchFn that records every request body.  No network
// calls are made.
// ---------------------------------------------------------------------------

// A fake contract address generated from known bytes; never a live contract ID.
// Using StrKey.encodeContract avoids hardcoding a string that the
// no-contract-ids test would flag.
const FAKE_CONTRACT_ID = StrKey.encodeContract(Buffer.from('0000000000000000000000000000000000000000000000000000000000000001', 'hex'));

/**
 * Build a fake fetch function that returns pages of events in order.
 * `pages` is an array of arrays of event objects.
 * Each page result carries a `cursor` string equal to `"cursor-N"` (where N
 * is the 1-based page index) unless it is the last full page — a page shorter
 * than pageSize or the final page never carries a cursor in the fake.
 *
 * The recorded bodies are attached as `fakeFetch.bodies`.
 */
function makeEventsFakeFetch(pages, pageSize) {
  const bodies = [];
  let call = 0;
  const fakeFetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    bodies.push(body);
    const pageIdx = call++;
    const events = pages[pageIdx] ?? [];
    // Only send a cursor when this page is "full" and there are more pages.
    const isFullPage = events.length === pageSize;
    const hasMore = pageIdx < pages.length - 1;
    const cursor = isFullPage && hasMore ? `cursor-${pageIdx + 1}` : undefined;
    const result = { events, latestLedger: 1000 };
    if (cursor != null) result.cursor = cursor;
    return {
      json: async () => ({ jsonrpc: '2.0', id: 1, result }),
    };
  };
  fakeFetch.bodies = bodies;
  return fakeFetch;
}

describe('fetchAllContractEvents — pagination', () => {
  const CONTRACT_ID = FAKE_CONTRACT_ID;
  const START_LEDGER = 100;

  test('3 pages (2+2+1 events at pageSize=2): all 5 events returned, pages=3', async () => {
    const page1 = [{ id: 'e1', topic: [] }, { id: 'e2', topic: [] }];
    const page2 = [{ id: 'e3', topic: [] }, { id: 'e4', topic: [] }];
    const page3 = [{ id: 'e5', topic: [] }];
    const fakeFetch = makeEventsFakeFetch([page1, page2, page3], 2);

    const { events, pages } = await fetchAllContractEvents(
      'http://fake', CONTRACT_ID, START_LEDGER,
      { fetchFn: fakeFetch, pageSize: 2 },
    );

    assert.equal(events.length, 5, 'all 5 events collected');
    assert.equal(pages, 3, '3 pages fetched');
    assert.deepEqual(events.map((e) => e.id), ['e1', 'e2', 'e3', 'e4', 'e5']);
  });

  test('request 1 has startLedger and pagination.limit and no pagination.cursor', async () => {
    const page1 = [{ id: 'e1', topic: [] }, { id: 'e2', topic: [] }];
    const page2 = [{ id: 'e3', topic: [] }];
    const fakeFetch = makeEventsFakeFetch([page1, page2], 2);

    await fetchAllContractEvents(
      'http://fake', CONTRACT_ID, START_LEDGER,
      { fetchFn: fakeFetch, pageSize: 2 },
    );

    const firstBody = fakeFetch.bodies[0];
    assert.ok(firstBody, 'first request body must exist');
    const params = firstBody.params;
    assert.equal(params.startLedger, START_LEDGER, 'first request has startLedger');
    assert.equal(params.pagination?.limit, 2, 'first request has pagination.limit');
    assert.equal(params.pagination?.cursor, undefined, 'first request has no pagination.cursor');
    assert.equal(params.limit, undefined, 'first request has no top-level limit key');
  });

  test('requests 2 and 3 have pagination.cursor, no startLedger, no top-level limit', async () => {
    const page1 = [{ id: 'e1', topic: [] }, { id: 'e2', topic: [] }];
    const page2 = [{ id: 'e3', topic: [] }, { id: 'e4', topic: [] }];
    const page3 = [{ id: 'e5', topic: [] }];
    const fakeFetch = makeEventsFakeFetch([page1, page2, page3], 2);

    await fetchAllContractEvents(
      'http://fake', CONTRACT_ID, START_LEDGER,
      { fetchFn: fakeFetch, pageSize: 2 },
    );

    // Request 2 (index 1)
    const r2 = fakeFetch.bodies[1].params;
    assert.equal(r2.startLedger, undefined, 'request 2 has no startLedger');
    assert.equal(r2.limit, undefined, 'request 2 has no top-level limit');
    assert.equal(r2.pagination?.cursor, 'cursor-1', 'request 2 cursor = cursor from page 1');
    assert.equal(r2.pagination?.limit, 2, 'request 2 has pagination.limit');

    // Request 3 (index 2)
    const r3 = fakeFetch.bodies[2].params;
    assert.equal(r3.startLedger, undefined, 'request 3 has no startLedger');
    assert.equal(r3.limit, undefined, 'request 3 has no top-level limit');
    assert.equal(r3.pagination?.cursor, 'cursor-2', 'request 3 cursor = cursor from page 2');
    assert.equal(r3.pagination?.limit, 2, 'request 3 has pagination.limit');
  });

  test('single short page stops after one request', async () => {
    const page1 = [{ id: 'e1', topic: [] }]; // only 1 event, pageSize=2
    const fakeFetch = makeEventsFakeFetch([page1], 2);

    const { events, pages } = await fetchAllContractEvents(
      'http://fake', CONTRACT_ID, START_LEDGER,
      { fetchFn: fakeFetch, pageSize: 2 },
    );

    assert.equal(events.length, 1);
    assert.equal(pages, 1, 'stopped after one page');
    assert.equal(fakeFetch.bodies.length, 1, 'only one request was made');
  });

  test('page bound throws when fake keeps returning full pages with cursors', async () => {
    // Every page is "full" and carries a cursor, so pagination never stops.
    const infiniteFetch = async (_url, opts) => {
      const events = [{ id: 'x', topic: [] }, { id: 'y', topic: [] }];
      return {
        json: async () => ({
          jsonrpc: '2.0', id: 1,
          result: { events, cursor: 'next', latestLedger: 1000 },
        }),
      };
    };

    await assert.rejects(
      fetchAllContractEvents(
        'http://fake', CONTRACT_ID, START_LEDGER,
        { fetchFn: infiniteFetch, pageSize: 2, maxPages: 3 },
      ),
      (err) => {
        assert.match(err.message, /page bound/);
        assert.match(err.message, /3 pages/);
        return true;
      },
    );
  });

  test('empty first page stops immediately (no cursor needed)', async () => {
    const fakeFetch = makeEventsFakeFetch([[]], 2);
    const { events, pages } = await fetchAllContractEvents(
      'http://fake', CONTRACT_ID, START_LEDGER,
      { fetchFn: fakeFetch, pageSize: 2 },
    );
    assert.equal(events.length, 0);
    assert.equal(pages, 1);
    assert.equal(fakeFetch.bodies.length, 1);
  });
});

// ---------------------------------------------------------------------------
// 12. roleMemberLedgerKey — offline tests
// ---------------------------------------------------------------------------

describe('roleMemberLedgerKey', () => {
  const CONTRACT_ID = FAKE_CONTRACT_ID;

  test('returns a base64 string', () => {
    const kp = Keypair.random();
    const key = roleMemberLedgerKey(CONTRACT_ID, 'pauser', kp.publicKey());
    assert.equal(typeof key, 'string');
    // base64: only valid base64 characters
    assert.match(key, /^[A-Za-z0-9+/]+=*$/);
  });

  test('XDR decodes to a contractData LedgerKey with Vec([RoleMember, role, address])', () => {
    const kp = Keypair.random();
    const key64 = roleMemberLedgerKey(CONTRACT_ID, 'operator', kp.publicKey());
    const ledgerKey = xdr.LedgerKey.fromXDR(key64, 'base64');

    // Must be contractData arm
    assert.equal(ledgerKey.switch().name, 'contractData');
    const cd = ledgerKey.contractData();

    // Key must be a Vec
    const scKey = cd.key();
    assert.equal(scKey.switch().name, 'scvVec', 'key is an ScvVec, not a map');

    const items = scKey.vec();
    assert.equal(items.length, 3, 'vec has 3 items');

    // First item: Symbol("RoleMember")
    assert.equal(items[0].switch().name, 'scvSymbol');
    const sym0 = items[0].sym();
    const sym0Str = Buffer.isBuffer(sym0) ? sym0.toString('utf8') : String(sym0);
    assert.equal(sym0Str, 'RoleMember');

    // Second item: Symbol(role)
    assert.equal(items[1].switch().name, 'scvSymbol');
    const sym1 = items[1].sym();
    const sym1Str = Buffer.isBuffer(sym1) ? sym1.toString('utf8') : String(sym1);
    assert.equal(sym1Str, 'operator');

    // Third item: Address
    assert.equal(items[2].switch().name, 'scvAddress');

    // Durability must be persistent
    assert.equal(cd.durability().name, 'persistent');
  });

  test('durability is persistent', () => {
    const kp = Keypair.random();
    const key64 = roleMemberLedgerKey(CONTRACT_ID, 'admin', kp.publicKey());
    const ledgerKey = xdr.LedgerKey.fromXDR(key64, 'base64');
    assert.equal(ledgerKey.contractData().durability().name, 'persistent');
  });

  test('snapshot file under test_snapshots/ confirms the vec shape matches', () => {
    // Find a snapshot file that contains "RoleMember" by searching the folder,
    // so the test does not break if file names change.
    const snapshotDir = resolve(REPO_ROOT, 'contracts', 'demo', 'test_snapshots', 'test');

    const files = readdirSync(snapshotDir);
    const matchingFile = files.find((f) => {
      try {
        return readFileSync(join(snapshotDir, f), 'utf8').includes('RoleMember');
      } catch {
        return false;
      }
    });
    assert.ok(matchingFile, `No snapshot file containing "RoleMember" found in ${snapshotDir}`);

    const snap = JSON.parse(readFileSync(join(snapshotDir, matchingFile), 'utf8'));

    // Find the first ledger entry whose key contains a "vec" with a "RoleMember" symbol.
    function findRoleMemberEntry(obj) {
      if (obj == null || typeof obj !== 'object') return null;
      if (Array.isArray(obj)) {
        for (const item of obj) {
          const r = findRoleMemberEntry(item);
          if (r) return r;
        }
        return null;
      }
      // Check if this object is an entry with the right shape.
      const key = obj.key ?? obj.contract_data?.key;
      if (key?.vec) {
        const vec = key.vec;
        if (Array.isArray(vec) && vec[0]?.symbol === 'RoleMember') {
          return obj;
        }
      }
      for (const v of Object.values(obj)) {
        const r = findRoleMemberEntry(v);
        if (r) return r;
      }
      return null;
    }

    const entry = findRoleMemberEntry(snap);
    assert.ok(entry, `No RoleMember entry found in snapshot ${matchingFile}`);

    // The key shape must be a vec.
    const rawKey = entry.key ?? entry.contract_data?.key;
    assert.ok(rawKey?.vec, 'snapshot key is a vec');
    assert.equal(rawKey.vec[0]?.symbol, 'RoleMember', 'first item is Symbol("RoleMember")');

    // The durability must be persistent (check at the entry level).
    // Snapshots encode durability as `"durability": "persistent"` on the
    // contract_data wrapper or on the entry itself.
    const durability = entry.durability ?? entry.contract_data?.durability;
    assert.equal(durability, 'persistent', 'durability is persistent');
  });
});
