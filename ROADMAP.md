# Roadmap

This page says what exists today, what is planned next, and what this project deliberately does not do. It is updated when things change. Items under "Next" are plans, not promises, and have no dates.

## Today

- A library for Soroban contracts with roles, an emergency pause and two-step ownership transfer.
- A demo contract that uses `__constructor` for atomic, front-run-safe initialisation.
- `bump_role` extends all associated keys (member, count, admin-role). `bump_instance` keeps the owner and pause state alive.
- Events are only emitted when state actually changes (grant/revoke/renounce no-ops emit nothing).
- Unit tests, including tests that check authorisation is really enforced, and continuous integration that runs formatting, linting, tests and the WASM build.
- Design notes, a security note and a claims audit that links each claim in the docs to the test that backs it.

## Next

1. **A recorded test-network run.** Deploy the demo contract to the Stellar test network on a contract created for this project only, run a scripted set of checks (granting and revoking roles, pausing, ownership transfer, and rejected calls), and record the real output and transaction links in the docs.
2. **Docs updated with that evidence**, including what the run did not cover.
3. **Fixes for anything the run or a review finds.**

## Under consideration (not started)

- A helper for listing role members from events, since the library keeps only counts on-chain.
- More examples of integrating the library into different kinds of contracts.
- A small command-line script to inspect roles and ownership on a deployed contract.

## Deliberately not in scope

- Contract upgrades, and holding or moving funds. This library only decides who may do what.
- Recovering a lost owner key. The owner should be kept safe, or be a multi-signature account.
- Any claim of audit. The code has not been professionally audited, and the docs will say so until it has.

## How to influence it

Open an issue using the feature request template, or comment on an existing one. Changes to behaviour need tests and a changelog entry, and error codes and event names stay stable once released.
