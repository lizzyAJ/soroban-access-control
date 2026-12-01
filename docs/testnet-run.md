# Testnet run record

**Run date:** after the Part 2d merge (2026-12-01).

This page records a single complete run of the testnet harness against a freshly
deployed copy of the demo contract on Stellar testnet. All 11 checks passed.

---

## What was run

| Item | Value |
|------|-------|
| Network | Stellar testnet |
| Harness | `testnet/run.mjs` |
| SDK | `@stellar/stellar-sdk` 13.3.0 |
| Node | v24 |
| WASM file | `soroban_access_demo.wasm` |
| WASM size | 29,587 bytes |
| WASM SHA-256 | `94b0d21b7df8c47d6e03fe9e5901b23e9c26ff8babff5e1debd430847bd4d2fa` |
| Contract ID | `CAEQODXPSMCFM4K63XU4UZZZOYK2E3A2SMBAJO3AHHMLT4WJG3JGKDM6` |
| Explorer | https://stellar.expert/explorer/testnet/contract/CAEQODXPSMCFM4K63XU4UZZZOYK2E3A2SMBAJO3AHHMLT4WJG3JGKDM6 |
| Deploy salt (hex) | `a1263a027bfee3713756a444a4ee9adbb64fe8ec8a52c233980661870922ae1f` |
| First ledger | 6013400 |

---

## Check results

| Check | Result | What it proved | Error codes seen |
|-------|--------|---------------|-----------------|
| C1 constructor | PASS | `owner()` returned the deployer address set at construction; a second direct call to `__constructor` was rejected by the host (reserved function) | — |
| C2 grant role | PASS | Owner granted `operator` to account A on-chain; `has_role` returned true; `role_member_count` returned 1 | — |
| C3 protected call | PASS | Operator A called `set_value(42)` on-chain; `get_value()` returned 42 | — |
| C4 missing role | PASS | Outsider's `set_value` rejected in simulation | `MissingRole` (#4) |
| C5 unauthorised grant | PASS | Outsider's `grant_role` rejected in simulation | `Unauthorised` (#3) |
| C6 pause | PASS | A protected call while paused rejected; a pauser's attempt to unpause rejected; the owner unpaused; a second pause rejected | `Paused` (#5), `Unauthorised` (#3), `AlreadyPaused` (#10) |
| C7 role admin | PASS | The admin-role holder could grant the managed role; after the owner changed the admin role, that holder's next grant was rejected | `Unauthorised` (#3) |
| C8 revoke and renounce | PASS | Revoke removed the role and decremented the count; renounce did the same; a no-op revoke of a non-member left the count unchanged | — |
| C9 events | PASS | 20 contract events fetched across 1 page; every topic count matched exactly (see table below) | — |
| C10 ownership transfer | PASS | Zero duration rejected; wrong-address accept rejected; new owner accepted; old owner locked out of `pause` and `transfer_ownership`; expired transfer rejected | `InvalidDuration` (#9), `Unauthorised` (#3), `TransferExpired` (#8) |
| C11 TTL | PASS | `bump_role` on a non-member rejected; instance and role-member liveUntilLedgerSeq read before and after bump; bump correctly did nothing (entries already above threshold — see note below) | `RoleNotFound` (#11) |

### C9 event counts

| Topic | Expected | Found |
|-------|----------|-------|
| `ac_role_g` (role granted) | 4 | 4 |
| `ac_role_r` (role revoked) | 1 | 1 |
| `ac_renoun` (role renounced) | 1 | 1 |
| `ac_adm_s` (role admin set) | 2 | 2 |
| `ac_paused` (paused) | 3 | 3 |
| `ac_unpaus` (unpaused) | 3 | 3 |
| `ac_own_s` (ownership transfer started) | 2 | 2 |
| `ac_own_a` (ownership accepted) | 1 | 1 |
| `ac_own_c` (ownership cancelled) | 0 | 0 |
| `value_set` (value set) | 3 | 3 |

### C11 TTL note

The instance entry had 120,922 ledgers of life remaining (liveUntilLedgerSeq 6134359 before and
after the bump) and the pauser's RoleMember entry had 120,924 ledgers remaining (liveUntilLedgerSeq
6134362 before and after). Both were above the library's 100,800-ledger threshold, so `bump_instance`
and `bump_role` correctly did nothing. **The TTL extension itself is not shown by this run.** It
is shown only by the unit tests `test_bump_instance_extends_ttl` and `test_bump_role_member_ttl_increases`,
which force the TTL below threshold and read the real TTL values before and after.

---

## Transactions

Explorer base: `https://stellar.expert/explorer/testnet/tx/`

| Step | Transaction hash | Link |
|------|-----------------|------|
| WASM upload | `9ece54089c2416aeb86a82b40f858b7bead7d457702b215aa6240a243faa51a6` | [explorer](https://stellar.expert/explorer/testnet/tx/9ece54089c2416aeb86a82b40f858b7bead7d457702b215aa6240a243faa51a6) |
| Deploy (constructor) | `4e27f21e47e7ded562d747b2d27cca40a449a76416056f2460f1a8f0671354d2` | [explorer](https://stellar.expert/explorer/testnet/tx/4e27f21e47e7ded562d747b2d27cca40a449a76416056f2460f1a8f0671354d2) |
| C2 grant role | `18452506806967c951924635d0c1b9400f1ccb29fd5749366a858efec49e2036` | [explorer](https://stellar.expert/explorer/testnet/tx/18452506806967c951924635d0c1b9400f1ccb29fd5749366a858efec49e2036) |
| C3 protected call | `70a5de9ae4323314acf43ac04c509747a1effe94a33b98edb38e6e5dd40cfd2b` | [explorer](https://stellar.expert/explorer/testnet/tx/70a5de9ae4323314acf43ac04c509747a1effe94a33b98edb38e6e5dd40cfd2b) |
| C6 pause tx 1 | `9b44e271e8a4d9b4425b438f6d5e460155bc3f323cc10f97b3b227589b97ed94` | [explorer](https://stellar.expert/explorer/testnet/tx/9b44e271e8a4d9b4425b438f6d5e460155bc3f323cc10f97b3b227589b97ed94) |
| C6 pause tx 2 | `27dd9e2634331f299b2eab8e3f93b6e5ae4d03a8e6aaf1725d0922f677e141a7` | [explorer](https://stellar.expert/explorer/testnet/tx/27dd9e2634331f299b2eab8e3f93b6e5ae4d03a8e6aaf1725d0922f677e141a7) |
| C6 pause tx 3 | `b5606de2e6f1db1bd140730e1bc899760d82a08ada87fd2fe986759bfecb46e5` | [explorer](https://stellar.expert/explorer/testnet/tx/b5606de2e6f1db1bd140730e1bc899760d82a08ada87fd2fe986759bfecb46e5) |
| C6 pause tx 4 | `243093faf946e5cf21d018a4c6fceab0db13a25e4f93e1f9d1ec37f058f912d7` | [explorer](https://stellar.expert/explorer/testnet/tx/243093faf946e5cf21d018a4c6fceab0db13a25e4f93e1f9d1ec37f058f912d7) |
| C6 pause tx 5 | `ae7174bf648fd0ab7c4f878c28accee29899f91697e988a2311f3362831bcc85` | [explorer](https://stellar.expert/explorer/testnet/tx/ae7174bf648fd0ab7c4f878c28accee29899f91697e988a2311f3362831bcc85) |
| C6 pause tx 6 | `0f511bdb58b4cbc45d4b77525b351589a88f2333e9d03144afac6ea00a90ee88` | [explorer](https://stellar.expert/explorer/testnet/tx/0f511bdb58b4cbc45d4b77525b351589a88f2333e9d03144afac6ea00a90ee88) |
| C7 role admin tx 1 | `b4d462588e0ceb6047e47745932299de27b7c8c13e91c8ad2c34a24dce9128ee` | [explorer](https://stellar.expert/explorer/testnet/tx/b4d462588e0ceb6047e47745932299de27b7c8c13e91c8ad2c34a24dce9128ee) |
| C7 role admin tx 2 | `d177d1371ba0183acef49db3f08cec4bfa44e478fd38edbed1ae3d8d4ce4c594` | [explorer](https://stellar.expert/explorer/testnet/tx/d177d1371ba0183acef49db3f08cec4bfa44e478fd38edbed1ae3d8d4ce4c594) |
| C7 role admin tx 3 | `a7ee1a04d82b1ddfcb21ff7560cbaf3e98b24bc79b13e9c99ed8dbc292e5ae75` | [explorer](https://stellar.expert/explorer/testnet/tx/a7ee1a04d82b1ddfcb21ff7560cbaf3e98b24bc79b13e9c99ed8dbc292e5ae75) |
| C7 role admin tx 4 | `8f9c7a15ed62e780a184e532c29a0377091f9a7940964b985df0656e9559419c` | [explorer](https://stellar.expert/explorer/testnet/tx/8f9c7a15ed62e780a184e532c29a0377091f9a7940964b985df0656e9559419c) |
| C7 role admin tx 5 | `d5849cb40d01dda1a857fc79adecf68572ed6da1ed3a86599c4ac736c759c727` | [explorer](https://stellar.expert/explorer/testnet/tx/d5849cb40d01dda1a857fc79adecf68572ed6da1ed3a86599c4ac736c759c727) |
| C8 revoke/renounce tx 1 | `4ddccd9ac1c3a00d88c5e87337eee2428f6e7e141c533ac11cda862023b95ba4` | [explorer](https://stellar.expert/explorer/testnet/tx/4ddccd9ac1c3a00d88c5e87337eee2428f6e7e141c533ac11cda862023b95ba4) |
| C8 revoke/renounce tx 2 | `6c752dcf8ae09d56111972d2c6f783ed6e02ff7ed41a30ccfe4bec13b2c39825` | [explorer](https://stellar.expert/explorer/testnet/tx/6c752dcf8ae09d56111972d2c6f783ed6e02ff7ed41a30ccfe4bec13b2c39825) |
| C8 revoke/renounce tx 3 | `ec3549b1b88771974f14470220c0b58259e554a60c6d00ea66a60cca912ae75c` | [explorer](https://stellar.expert/explorer/testnet/tx/ec3549b1b88771974f14470220c0b58259e554a60c6d00ea66a60cca912ae75c) |
| C10 ownership tx 1 | `87b4a2a4636e3efee2ca8bf1eee4377b0a5cc41c1186134a32b67a5f1016b0e6` | [explorer](https://stellar.expert/explorer/testnet/tx/87b4a2a4636e3efee2ca8bf1eee4377b0a5cc41c1186134a32b67a5f1016b0e6) |
| C10 ownership tx 2 | `e64d3d475b233897193d896ed70dd856097f5b53fa12ef2d54c3fa8c80c9b27c` | [explorer](https://stellar.expert/explorer/testnet/tx/e64d3d475b233897193d896ed70dd856097f5b53fa12ef2d54c3fa8c80c9b27c) |
| C10 ownership tx 3 | `213705e784838e7c431689ad85a7fcd5176630c5699fb56ec8d6c029d52ef84c` | [explorer](https://stellar.expert/explorer/testnet/tx/213705e784838e7c431689ad85a7fcd5176630c5699fb56ec8d6c029d52ef84c) |
| C10 ownership tx 4 | `fd8447cfe60796b4df485aa7ad594e8566724ad7d4863487f06f2ad376406b16` | [explorer](https://stellar.expert/explorer/testnet/tx/fd8447cfe60796b4df485aa7ad594e8566724ad7d4863487f06f2ad376406b16) |
| C10 ownership tx 5 | `c566709008fdf5d6f438e914a0243dd5cd32ced05ec4f2bc15ddb17e3b70983d` | [explorer](https://stellar.expert/explorer/testnet/tx/c566709008fdf5d6f438e914a0243dd5cd32ced05ec4f2bc15ddb17e3b70983d) |
| C11 bump_instance | `0612a069f834d4bada7b658b8ccc40ab613c340d955c78c1baa1c9a2463ce6bc` | [explorer](https://stellar.expert/explorer/testnet/tx/0612a069f834d4bada7b658b8ccc40ab613c340d955c78c1baa1c9a2463ce6bc) |
| C11 bump_role | `958e40bf13e75c492522dafae92c615e5ddb62588ec3d9eebb88e4a51bec9147` | [explorer](https://stellar.expert/explorer/testnet/tx/958e40bf13e75c492522dafae92c615e5ddb62588ec3d9eebb88e4a51bec9147) |

---

## How to reproduce

The commands below match those in [`docs/testnet.md`](testnet.md). They deploy a new contract
each time; each run produces a different contract ID.

**Step 1 — build the WASM:**

```
STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release --locked -p soroban-access-demo
```

**Step 2 — install harness dependencies:**

```
cd testnet
npm ci
```

**Step 3 — preflight (no network calls):**

```
node run.mjs --preflight
```

**Step 4 — full run:**

```
node run.mjs
```

The script creates and funds seven accounts via Friendbot, uploads the WASM,
deploys the contract, runs checks C1–C11, and prints a summary table. It exits
with code 0 if everything passed, 1 otherwise. Full output is written to
`testnet/last-run.txt` (git-ignored).

---

## What this run does not prove

1. **TTL extension not observable here.** `bump_instance` and `bump_role` correctly did nothing
   in this run because the entries already had more life remaining than the library's threshold
   (120,922 and 120,924 ledgers vs the 100,800-ledger threshold). The extension behaviour is
   shown only by unit tests that force the TTL below threshold and read the real TTL values
   before and after (`test_bump_instance_extends_ttl`, `test_bump_role_member_ttl_increases`).

2. **Single run, single deployment.** Each check ran once, in one sequence, against one freshly
   deployed contract. This is not a stress test, a fuzz test, or a property-based test. Concurrent
   transactions, adversarial ordering, and edge-case inputs are not covered.

3. **Testnet only.** Nothing was run on mainnet. Testnet has no real value at stake, different
   ledger retention settings, and no production traffic.

4. **Demo contract, not a security audit.** The demo contract is a demonstration of the library
   API. The library has not been professionally audited. A passing run on testnet does not mean
   the code is safe to use with real funds.

5. **Passing shows presence, not absence.** A passing run shows that the eleven checked behaviours
   occurred as expected during this run. It does not show that there are no bugs, no missing
   checks, and no edge cases the harness did not exercise.
