# Test-network harness

**Status: a complete run is recorded in [`docs/testnet-run.md`](testnet-run.md); all 11 checks passed.**

2026-12-05 — the first real attempt stopped at the deploy (Part 2b fixed that).

2026-12-06 — the second attempt deployed successfully, verified the contract ID,
and passed C1–C8, C10, and C11. C9 (events) failed because of two harness bugs:
(1) `scVal.sym()` returns a `Buffer` after XDR decode, so string comparisons
were always false, and (2) C9 ran before C10, so ownership events did not
exist yet. Both bugs are fixed in Part 2c; the network run has not been
repeated yet.

---

## What the script proves

`testnet/run.mjs` deploys a fresh copy of the demo contract to the Stellar
test network each time it runs and executes eleven checks (C1–C11) against
that deployment. Each check is recorded as PASS, FAIL, or SKIPPED (a check is
skipped when a prerequisite check failed and proceeding would be meaningless).

A PASS on a given check means exactly one thing: the script observed the
expected on-chain behaviour during that run, with that contract ID, at that
moment. It does not mean the behaviour will hold forever, that the library has
no bugs, or that the contract has been reviewed. The script cannot prove
absence of vulnerabilities.

What the live run does not prove:
- Security against adversarial inputs not covered by the eleven checks.
- Correct behaviour under concurrent transactions.
- Gas efficiency or cost stability.
- Absence of upgrade or migration risks.
- Safety on mainnet.

---

## How to run it

**Prerequisites:**

- Rust toolchain and the `wasm32v1-none` target installed.
- Node.js ≥ 20.
- Internet access to the Stellar test network.

**Step 1 — build the WASM:**

```
STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release --locked -p soroban-access-demo
```

This places `soroban_access_demo.wasm` under
`target/wasm32v1-none/release/`.

A plain `cargo build` fails: `soroban-sdk requires stellar-cli v30.0.0+`.

**Step 2 — install harness dependencies:**

```
cd testnet
npm ci
```

**Step 3 — preflight (no network calls):**

```
node run.mjs --preflight
```

Preflight checks Node version, WASM file presence, SDK version
(must be exactly 13.3.0), and that all helpers import correctly.

**Step 4 — full run:**

```
node run.mjs
```

The script creates and funds seven accounts via Friendbot, uploads the WASM,
deploys the contract, runs checks C1–C11, and prints a summary table. It exits
with code 0 if everything passed, 1 otherwise.

Full output is also written to `testnet/last-run.txt` (git-ignored).

**Optional debug flag:**

```
HARNESS_DEBUG_SIM=1 node run.mjs
```

Prints raw simulation error strings and base64 diagnostic events for every
rejection check. Does not change pass/fail results.

---

## Checks

| Check | What it asserts |
|-------|----------------|
| C1 | `owner()` returns the owner set at deploy time. A second call to `__constructor` is rejected. |
| C2 | Owner grants `operator` to account A on-chain; `has_role` is true; `role_member_count` is 1. |
| C3 | Operator A calls `set_value(42)` on-chain; `get_value()` returns 42. |
| C4 | An outsider's `set_value` is rejected in simulation with `MissingRole` (code 4). |
| C5 | An outsider's `grant_role` is rejected in simulation with `Unauthorised` (code 3). |
| C6 | Owner grants `pauser` to B; B pauses on-chain; `is_paused` is true; operator `set_value` is rejected with `Paused`; B's `unpause` is rejected with `Unauthorised`; owner unpauses; operator can `set_value` again; pausing twice is rejected with `AlreadyPaused`. |
| C7 | Owner sets the `operator` role's admin to `admin`, grants `admin` to C; C grants `operator` to D on-chain; D can `set_value`. Owner then moves the admin role to `pauser`; C's next grant is rejected with `Unauthorised`. |
| C8 | Owner revokes D on-chain (count decreases); A renounces on-chain; `has_role` and counts match. Revoking a non-member succeeds without changing the count. |
| C9 | Raw JSON-RPC `getEvents` for the contract ID, paginating until the cursor is exhausted, confirms that the count of events for every documented topic (`ac_role_g`, `ac_role_r`, `ac_renoun`, `ac_adm_s`, `ac_paused`, `ac_unpaus`, `ac_own_s`, `ac_own_a`, `ac_own_c`, `value_set`) exactly matches the number of on-chain calls that actually changed state. The noop revoke in C8 appears as 0 `ac_role_r` events from that transaction (the total count matches the one real revoke only). **C9 runs last**, after C10 and C11, so all events of the run exist when this check queries the network. |
| C10 | Owner starts a transfer to a new owner; accepting from the wrong account is rejected with `Unauthorised`; new owner accepts; `owner()` returns the new owner; old owner's `pause` and `transfer_ownership` are rejected with `Unauthorised`; new owner can pause and unpause. A transfer with very short validity is started, the script waits for expiry on the ledger sequence, and the accept is rejected with `TransferExpired`. A duration of 0 is rejected with `InvalidDuration`. |
| C11 | `liveUntilLedgerSeq` of the contract instance entry is read before and after `bump_instance`. If the remaining life was below the library's threshold, an increase is asserted; if already above it, the script reports the honest message: "extension not observable this run: remaining life X is above threshold Y; unit tests cover the extension". `bump_role` is called on a live role member (pauserB), and `has_role` is confirmed true afterwards; `liveUntilLedgerSeq` is printed before and after; if the key cannot be found the check fails with a clear message. If the entry is already above the threshold, the log says explicitly: "extension not observable this run: remaining life X is above threshold Y; unit tests cover the extension" — not that the bump extended the TTL. `bump_role` on a non-member is rejected with `RoleNotFound`. **What this check does not prove:** that `bump_instance` or `bump_role` actually extended the TTL if the entry was already above the library's threshold (~7 days). That is proven by unit tests that read the real TTL values. |

---

## Known pitfalls

These are real failure modes for Soroban test-network scripts with this SDK
version. The harness is built to avoid them.

### 1 — `server.getTransaction` throws on current metadata

The SDK's `server.getTransaction` result parser throws on current test-network
transaction metadata with an error like "Bad union switch". The harness uses
`rpcGetTransaction` instead, which POSTs raw JSON-RPC and returns the raw
`result` object. Only `SUCCESS` and `FAILED` are terminal; `NOT_FOUND` and
`PENDING` keep polling.

### 2 — Auth entries live at `sim.result.auth`, not `sim.auth`

Soroban simulation puts auth entries at `sim.result.auth`. A spread or
top-level `sim.auth` field is ignored by the SDK and by this harness.
`getSimAuth(sim)` and `withSimAuth(sim, entries)` enforce this.

### 3 — Rejection details are in diagnostic events

A failed simulation's top-level error string is generic. The contract's
`AccessError` code appears only in `sim.events` as an `scvError` with
`sceContract`. `extractContractErrorCodes(sim)` walks topics, data, and nested
vecs and maps in every diagnostic event, plus the error string as a fallback.
A rejection check requires the exact expected code; "any rejection" is never
accepted as a pass.

### 4 — Read-only state uses `scValToNative` on the raw return value

Return values are decoded with `scValToNative` on `sim.result.retval`. The
SDK's spec-based result decoding is not used (it throws on some `Option` and
struct shapes).

### 5 — The deploy uses a constructor

`__constructor(owner)` is called inside `createCustomContract` via
`constructorArgs: [ownerScVal]` and `address: new Address(deployerAddress)`.
The auth entry for `owner.require_auth()` inside `init` is signed by the owner
keypair with `authorizeEntry` before assembly.

### 6 — Non-source callers must sign their own auth entries

`require_auth` for an account other than the transaction's source needs a
signed `SorobanAuthorizationEntry`. `callWithAuth` handles this: it signs any
entries that belong to the caller keypair with `authorizeEntry` and
`validUntil = latestLedger + 100`, then re-assembles.

### 7 — Waiting uses ledger numbers, not wall-clock time

`waitForLedger(target, getLatestLedgerFn)` polls the latest ledger sequence
and throws with where it stopped if the timeout elapses.

### 8 — Failure text is truncated on screen

Screen output is capped at 1,000 characters per failure. The full text is in
`last-run.txt`.

### 9 — Friendbot retries

`fundAccount` retries up to 3 times with a 2-second pause and fails clearly
if all attempts fail.

### 10 — Only this run's identifiers are printed

The script prints the new contract ID, WASM hash, and transaction hashes. No
contract IDs are written into source files; each run deploys a new contract
and prints only that run's ID.

### 11 — Raw `getTransaction` has no `returnValue`; derive the contract ID locally

The raw JSON-RPC `getTransaction` SUCCESS result contains `status`, `ledger`,
`envelopeXdr`, `resultXdr`, `resultMetaXdr`, and a few metadata fields. It has
**no `returnValue` field**. The SDK's `parseTransactionInfo` builds one by
decoding `resultMetaXdr` via `meta.v3().sorobanMeta().returnValue()`, but that
decode throws on current test-network metadata. Never read `pollResult.returnValue`.

The contract ID is instead derived locally with `deriveContractId` using the
same `deployerAddress` and `salt` that go into the deploy operation:

```
networkId        = SHA-256(networkPassphrase)
contractIdPreimage = fromAddress { address: deployerScAddress, salt }
preimage         = HashIdPreimage::envelopeTypeContractId { networkId, contractIdPreimage }
contractId       = SHA-256(preimage.toXDR())
contractAddress  = StrKey.encodeContract(contractId)
```

After the deploy transaction succeeds, the derived ID is immediately verified
by a read-only simulation of `owner()`. If that simulation fails or returns the
wrong address, the script stops with a fatal message that includes the derived
ID, the deploy transaction hash, and the simulation error.

### 12 — Debug switch for raw RPC key inspection

Set `HARNESS_DEBUG_RPC=1` to print the top-level keys of every raw
`getTransaction` result (keys only, never the XDR). Useful when the network
returns an unexpected response shape.

### 13 — `scVal.sym()` returns a Buffer after XDR decode

`xdr.ScVal.scvSymbol('name').sym()` returns a plain JavaScript string when the
value is constructed directly. After round-tripping through XDR (`.toXDR('base64')`
then `.fromXDR(..., 'base64')`), `sym()` returns a **`Buffer`**. Comparing a
Buffer with a string (`buffer === 'ac_role_g'`) is always false. Convert with
`buffer.toString('utf8')` before comparing, or use `decodeEventTopicName(topicBase64)`
which always returns a plain string.

### 14 — Events produced by later checks do not exist yet

If C9 runs before C10, the ownership transfer events (`ac_own_s`, `ac_own_a`)
have not been produced yet. C9 now runs last, after C10 and C11, so all events
of a full run are present when it queries the network.

### 15 — `getEvents` pagination: `startLedger` on the first request only

The raw JSON-RPC `getEvents` method rejects a request that sets both
`startLedger` and a cursor inside `pagination`, with the error:
`"ledger ranges and cursor cannot both be set"`. The correct pattern is:

- **First request:** `{ startLedger, filters: [...], pagination: { limit } }` — no cursor.
- **Follow-up requests:** `{ filters: [...], pagination: { cursor, limit } }` — no `startLedger`, no top-level `limit`.

The cursor from each result's `cursor` field drives the next request. Pagination
stops when the page has no events, fewer events than the page size, or the result
carries no cursor.

### 16 — Ledger key encoding: `#[contracttype]` enum is a Vec, not a Map

A Soroban `#[contracttype]` tuple-enum variant encodes as an
`ScVal::Vec([Symbol(variant_name), ...fields])`, not as a map. For example,
`AcKey::RoleMember(role, account)` becomes:

```
ScVal::Vec([Symbol("RoleMember"), Symbol(role), Address(account)])
```

The snapshot files under `contracts/demo/test_snapshots/` confirm this:
`"key": {"vec": [{"symbol": "RoleMember"}, {"symbol": "..."}, {"address": "..."}]}`.

A map-based key will never match and `getLedgerEntries` will return an empty
entries array (the entry appears to be "not found"). Use `roleMemberLedgerKey`
from `lib.mjs` to build the correct key. The entry lives in `persistent`
storage; use `ContractDataDurability.persistent()` in the ledger key.
