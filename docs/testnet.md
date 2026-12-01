# Test-network harness

**Status: not yet run on the network.**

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
cargo build --release --target wasm32v1-none
```

This places `soroban_access_demo.wasm` under
`target/wasm32v1-none/release/`.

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
| C9 | Raw JSON-RPC `getEvents` for the contract ID confirms that role-granted, paused, unpaused, and ownership events are present with their documented topic names; the noop revoke in C8 produced no role-revoked event. |
| C10 | Owner starts a transfer to a new owner; accepting from the wrong account is rejected with `Unauthorised`; new owner accepts; `owner()` returns the new owner; old owner's `pause` and `transfer_ownership` are rejected with `Unauthorised`; new owner can pause and unpause. A transfer with very short validity is started, the script waits for expiry on the ledger sequence, and the accept is rejected with `TransferExpired`. A duration of 0 is rejected with `InvalidDuration`. |
| C11 | `liveUntilLedgerSeq` of the contract instance entry is read before and after `bump_instance`. If the remaining life was below the library's threshold, an increase is asserted; if already above it, the script reports "no extension needed". `bump_role` on a non-member is rejected with `RoleNotFound`. |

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
