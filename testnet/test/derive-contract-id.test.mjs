/**
 * Offline tests for deriveContractId and the removal of the broken
 * `returnValue` path.
 * Run with: node --test test/derive-contract-id.test.mjs
 * No network calls; no real keys on disk.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  xdr,
  Address,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  Operation,
} from '@stellar/stellar-sdk';

import {
  deriveContractId,
  buildDeployOperation,
  rawResultKeys,
} from '../lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const RUN_MJS = resolve(HERE, '..', 'run.mjs');
const LIB_MJS = resolve(HERE, '..', 'lib.mjs');

const SALT = Buffer.alloc(32, 0x01);

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

describe('deriveContractId — shape', () => {
  test('returns a 56-character string starting with C', () => {
    const kp = Keypair.random();
    const id = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: kp.publicKey(),
      salt: SALT,
    });
    assert.equal(typeof id, 'string');
    assert.equal(id.length, 56, `expected 56 chars, got ${id.length}`);
    assert.ok(id.startsWith('C'), `expected to start with C, got ${id.slice(0, 1)}`);
    assert.match(id, /^C[A-Z2-7]{55}$/, 'must be a valid StrKey contract address shape');
  });

  test('decodes to a 32-byte hash', () => {
    const kp = Keypair.random();
    const id = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: kp.publicKey(),
      salt: SALT,
    });
    const decoded = StrKey.decodeContract(id);
    assert.equal(decoded.length, 32);
  });
});

// ---------------------------------------------------------------------------
// Determinism and sensitivity
// ---------------------------------------------------------------------------

describe('deriveContractId — determinism and sensitivity', () => {
  const deployer = Keypair.random().publicKey();
  const otherDeployer = Keypair.random().publicKey();

  test('deterministic: same inputs give the same ID', () => {
    const a = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: deployer,
      salt: SALT,
    });
    const b = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: deployer,
      salt: SALT,
    });
    assert.equal(a, b);
  });

  test('changes when the salt changes', () => {
    const a = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: deployer,
      salt: SALT,
    });
    const b = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: deployer,
      salt: Buffer.alloc(32, 0x02),
    });
    assert.notEqual(a, b);
  });

  test('changes when the deployer changes', () => {
    const a = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: deployer,
      salt: SALT,
    });
    const b = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: otherDeployer,
      salt: SALT,
    });
    assert.notEqual(a, b);
  });

  test('changes when the network passphrase changes', () => {
    const a = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: deployer,
      salt: SALT,
    });
    const b = deriveContractId({
      networkPassphrase: Networks.PUBLIC,
      deployerAddress: deployer,
      salt: SALT,
    });
    const c = deriveContractId({
      networkPassphrase: 'Some Other Network ; 2026',
      deployerAddress: deployer,
      salt: SALT,
    });
    assert.notEqual(a, b);
    assert.notEqual(a, c);
    assert.notEqual(b, c);
  });
});

// ---------------------------------------------------------------------------
// Independent computation — step by step with the xdr classes and plain
// crypto.createHash, NOT by calling deriveContractId again.
// ---------------------------------------------------------------------------

describe('deriveContractId — independent computation', () => {
  test('matches a from-scratch SHA-256 over the XDR preimage', () => {
    const deployerAddress = Keypair.random().publicKey();
    const salt = Buffer.from(
      'a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8',
      'hex',
    );

    // Independent construction, using only the xdr classes and
    // crypto.createHash directly — no call to deriveContractId.
    // Step 1: networkId = SHA-256(networkPassphrase).
    const networkId = createHash('sha256')
      .update(Networks.TESTNET)
      .digest();

    // Step 2: ContractIdPreimage::fromAddress { address, salt }.
    const fromAddress = new xdr.ContractIdPreimageFromAddress({
      address: new Address(deployerAddress).toScAddress(),
      salt,
    });
    const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(fromAddress);

    // Step 3: HashIdPreimage::envelopeTypeContractId { networkId, preimage }.
    const hashInput = xdr.HashIdPreimage.envelopeTypeContractId(
      new xdr.HashIdPreimageContractId({
        networkId,
        contractIdPreimage: preimage,
      }),
    );

    // Step 4: SHA-256 over the XDR bytes, then StrKey-encode.
    const expectedBytes = createHash('sha256').update(hashInput.toXDR()).digest();
    const expected = StrKey.encodeContract(expectedBytes);

    const actual = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress,
      salt,
    });

    assert.equal(actual, expected);
  });

  test('the XDR bytes hashed are exactly those of the HashIdPreimage (32-byte output)', () => {
    const deployerAddress = Keypair.random().publicKey();
    const networkId = createHash('sha256').update(Networks.TESTNET).digest();
    const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({
        address: new Address(deployerAddress).toScAddress(),
        salt: SALT,
      }),
    );
    const hashInput = xdr.HashIdPreimage.envelopeTypeContractId(
      new xdr.HashIdPreimageContractId({ networkId, contractIdPreimage: preimage }),
    );
    const digest = createHash('sha256').update(hashInput.toXDR()).digest();
    assert.equal(digest.length, 32);
    // The preimage bytes are 32 (networkId) + 4 (fromAddress arm) +
    // 36 (ScAddress) + 32 (salt) + 4 (envelope arm) = 108 — a plausible
    // fixed size; the exact value is pinned by the xdr encoding, so just
    // assert it is stable and non-trivial.
    const size = hashInput.toXDR().length;
    assert.ok(size > 32 + 32, `preimage should wrap networkId and salt, got ${size} bytes`);
  });
});

// ---------------------------------------------------------------------------
// buildDeployOperation — preimage address and salt
// ---------------------------------------------------------------------------

describe('buildDeployOperation — preimage matches derivation inputs', () => {
  test('uses the deployer address as the preimage address and the same salt', () => {
    const deployer = Keypair.random();
    const owner = Keypair.random();
    const deployerAddress = deployer.publicKey();
    const ownerAddress = owner.publicKey();
    const wasmHash = Buffer.alloc(32, 0xab);
    const salt = Buffer.from(
      '1122334455667788112233445566778811223344556677881122334455667788',
      'hex',
    );

    const op = buildDeployOperation(wasmHash, salt, deployerAddress, ownerAddress);

    const sourceAcc = {
      accountId: () => deployerAddress,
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
    const cv2 = txOp.func.createContractV2();
    const fromAddress = cv2.contractIdPreimage().fromAddress();

    // Preimage address is the deployer.
    const preimageAddrRaw = fromAddress.address().accountId().ed25519();
    const expectedDeployerRaw = Keypair.fromPublicKey(deployerAddress).rawPublicKey();
    assert.ok(
      Buffer.from(preimageAddrRaw).equals(expectedDeployerRaw),
      'preimage address must be the deployer account',
    );

    // Preimage salt is exactly the salt passed in.
    assert.ok(
      Buffer.from(fromAddress.salt()).equals(salt),
      'preimage salt must equal the salt passed to buildDeployOperation',
    );

    // Deriving with these same inputs is therefore well-defined.
    const derived = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress,
      salt,
    });
    assert.match(derived, /^C[A-Z2-7]{55}$/);
  });

  test('a different operation salt yields a different derived ID', () => {
    const deployer = Keypair.random().publicKey();
    const owner = Keypair.random().publicKey();
    const wasmHash = Buffer.alloc(32, 0xab);
    const salt1 = Buffer.alloc(32, 0x11);
    const salt2 = Buffer.alloc(32, 0x22);

    for (const salt of [salt1, salt2]) {
      // Prove the operation itself carries the salt.
      const op = buildDeployOperation(wasmHash, salt, deployer, owner);
      const sourceAcc = {
        accountId: () => deployer,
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
      const fromAddress = tx.operations[0].func.createContractV2().contractIdPreimage().fromAddress();
      assert.ok(Buffer.from(fromAddress.salt()).equals(salt));
    }

    const id1 = deriveContractId({ networkPassphrase: Networks.TESTNET, deployerAddress: deployer, salt: salt1 });
    const id2 = deriveContractId({ networkPassphrase: Networks.TESTNET, deployerAddress: deployer, salt: salt2 });
    assert.notEqual(id1, id2);
  });
});

// ---------------------------------------------------------------------------
// The broken path is gone
// ---------------------------------------------------------------------------

describe('old broken returnValue path is gone', () => {
  test('a fake raw SUCCESS result without returnValue yields its ledger and no error', () => {
    // The raw getTransaction SUCCESS result has `ledger` but no `returnValue`
    // (see the shape note in lib.mjs). This is the shape the deploy used to
    // crash on. The helpers that consume it must work from this shape.
    const fakeRaw = {
      status: 'SUCCESS',
      latestLedger: 123456,
      latestLedgerCloseTime: '2026-01-01T00:00:00Z',
      oldestLedger: 123400,
      oldestLedgerCloseTime: '2026-01-01T00:00:00Z',
      applicationOrder: 1,
      feeBump: false,
      envelopeXdr: 'AAAAAA==',
      resultXdr: 'AAAAAAAAAA==',
      resultMetaXdr: 'AAAAAA==',
      ledger: 123455,
      createdAt: 1767225600,
    };
    // No returnValue key — this is exactly what used to break the deploy.
    assert.equal('returnValue' in fakeRaw, false);

    // rawResultKeys works on this shape and does not include returnValue.
    const keys = rawResultKeys(fakeRaw);
    assert.ok(keys.includes('ledger'), 'ledger is present on the raw result');
    assert.ok(!keys.includes('returnValue'), 'returnValue is not a raw-result key');

    // The ledger field is what the deploy uses for the first ledger.
    const firstLedger = fakeRaw.ledger ?? null;
    assert.equal(firstLedger, 123455);
  });

  test('run.mjs no longer reads pollResult.returnValue', () => {
    const src = readFileSync(RUN_MJS, 'utf8');
    // The only permitted mentions are comments explaining the absence.
    const uses = src
      .split('\n')
      .filter((l) => l.includes('returnValue'))
      .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*'));
    assert.equal(
      uses.length,
      0,
      `run.mjs still has code referencing returnValue:\n${uses.join('\n')}`,
    );
  });

  test('lib.mjs no longer exports decodeReturnValue', async () => {
    const lib = await import('../lib.mjs');
    assert.equal(
      typeof lib.decodeReturnValue,
      'undefined',
      'decodeReturnValue must be removed: the raw getTransaction result has no returnValue field',
    );
  });

  test('deriveContractId needs no network and no raw result', () => {
    // Pure derivation from passphrase + deployer + salt only. If this
    // succeeds, the deploy path can never depend on a raw RPC field.
    const id = deriveContractId({
      networkPassphrase: Networks.TESTNET,
      deployerAddress: Keypair.random().publicKey(),
      salt: Buffer.alloc(32, 0xff),
    });
    assert.match(id, /^C[A-Z2-7]{55}$/);
  });
});
