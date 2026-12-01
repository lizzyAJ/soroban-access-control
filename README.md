# soroban-access-control

A small Rust library for Soroban smart contracts that adds three things almost every contract needs: **roles**, an **emergency pause**, and **safe two-step ownership transfer**. It also includes a demo contract that shows how to use it.

> **Status: early and unaudited.** Not deployed on mainnet. A testnet harness run passed all 11 checks; see [docs/testnet-run.md](docs/testnet-run.md) and [Status and limits](#status-and-limits).

---

## Why this exists

Almost every contract has questions like: who is allowed to change a setting, who can stop the contract in an emergency, and how do we hand it to a new owner without risking a typo locking it forever? These rules are easy to get wrong, and a mistake can lose funds or lock a contract for good.

This library gives you tested building blocks for those rules, so you do not have to write them again for each contract.

## What you get

| Feature | What it does |
|---|---|
| **Owner** | One owner address, set once via `__constructor`. The owner can manage every role. |
| **Roles** | Roles are plain `Symbol` names such as `operator` or `pauser`. The owner can grant and revoke any role. A role can be given an admin role, so a trusted group can manage it without the owner. Members can also leave a role themselves. |
| **Role checks** | `has_role` reads. `require_role` asks the account to authorise the call and fails with a clear error if it lacks the role. |
| **Pause** | The owner or a `pauser` can pause. Only the owner can unpause, so someone who can stop the contract cannot restart it. |
| **Two-step ownership** | The owner proposes a new owner with an expiry. The new owner must accept before it expires. Until then nothing changes, and the owner can cancel. |
| **Events** | Every change emits an event, so wallets and indexers can follow what happened. |
| **Typed errors** | Every failure has a stable error code, listed in [docs/design.md](docs/design.md). |

## How it is laid out

```
access-control/     the library (no_std when built for wasm, no contract of its own)
contracts/demo/     a demo contract that uses the library
docs/               design notes and the claims audit
scripts/            the claims checker used by CI
```

## Using it in your contract

Add the library to your contract's `Cargo.toml`, then call it from your contract functions. Use `__constructor` for initialisation — it runs atomically in the deployment transaction and cannot be front-run. The example below shows the pattern (the exact function names are listed in [docs/design.md](docs/design.md)):

```rust
#![cfg_attr(target_family = "wasm", no_std)]
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};
use soroban_access_control as ac;

#[contract]
pub struct MyContract;

#[contractimpl]
impl MyContract {
    // __constructor runs atomically at deployment: no front-running is possible.
    pub fn __constructor(env: Env, owner: Address) -> Result<(), ac::AccessError> {
        ac::init(&env, &owner)
    }

    // Only an `operator` may call this, and only while the contract is not paused.
    pub fn set_fee(env: Env, caller: Address, fee: u32) -> Result<(), ac::AccessError> {
        ac::require_not_paused(&env)?;
        ac::require_role(&env, &caller, &symbol_short!("operator"))?;
        // ... your own logic here ...
        Ok(())
    }

    pub fn pause(env: Env, caller: Address) -> Result<(), ac::AccessError> {
        ac::pause(&env, &caller)
    }
}
```

The demo contract in `contracts/demo/` shows the full set of functions wired up, including role management and ownership transfer.

## The rules in plain language

- **Who can grant a role?** The owner, or a member of that role's admin role (if one was set).
- **Can the owner do everything?** The owner can manage roles, pause and unpause, and transfer ownership. For your own business functions, you decide whether the owner may also act; `require_role` does not let the owner through automatically.
- **Who can pause? Who can unpause?** The owner or a `pauser` can pause. Only the owner can unpause.
- **How does ownership change hands?** The owner calls `transfer_ownership` with a time limit. The new owner calls `accept_ownership` within that time. Until then the old owner stays in charge.
- **What if the owner key is lost?** There is no recovery. Keep the owner key safe, or make the owner a multi-signature account.

## Build and test

You need Rust with the `wasm32v1-none` target (the repo pins the toolchain in `rust-toolchain.toml`).

```bash
cargo fmt --all -- --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release --locked -p soroban-access-demo
bash scripts/check_claims.sh
```

CI runs the same checks on every pull request.

## How the tests work

Soroban tests have a shortcut, `mock_all_auths`, that approves every signature. It is handy, but it can hide a missing authorisation check. For every function that changes state, the tests here also run with only the correct signer approved, and with the wrong signer, to show that the check really is enforced. [docs/claims-audit.md](docs/claims-audit.md) lists every claim in this README next to the test that backs it.

## Status and limits

- **Not audited.** Treat it as a starting point and review it before using it with real funds.
- **Testnet evidence.** A live harness run on Stellar testnet passed all 11 checks against a freshly deployed demo contract. Contract explorer: [CAEQODXPSMCFM4K63XU4UZZZOYK2E3A2SMBAJO3AHHMLT4WJG3JGKDM6](https://stellar.expert/explorer/testnet/contract/CAEQODXPSMCFM4K63XU4UZZZOYK2E3A2SMBAJO3AHHMLT4WJG3JGKDM6). Full record with transaction links: [docs/testnet-run.md](docs/testnet-run.md). Limits: the TTL extension was not observable in this run (entries already above threshold); this was a single run on testnet only; the library is unaudited and has not been run on mainnet.
- **Not deployed on mainnet.** A test-network harness is in `testnet/`; see [docs/testnet.md](docs/testnet.md) for what it checks and how to run it.
- **Roles can expire from storage if nobody touches them.** Role entries live in persistent storage. Anyone can call `bump_role` to extend an existing role's lifetime; `bump_role` now also extends the per-role count and admin-role entries. Operators of a contract should do this for long-lived roles.
- **Instance storage also expires.** The owner address, pause flag, and pending-transfer state all live in instance storage. Call `bump_instance` periodically to keep them alive.
- **No on-chain member list.** The library keeps a count per role, not a list of members. To list members, read the events or use an indexer.
- **No upgrade management.** It does not handle contract upgrades or hold funds.
- **No owner recovery.** If the owner key is lost, ownership cannot be recovered.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Every public behaviour needs a test, and error codes and event names are stable once released.

## Security

See [SECURITY.md](SECURITY.md) for the threat model and how to report a problem.

## License

MIT
