# Contributing

## Running the checks

You need Rust with the `wasm32v1-none` target. The toolchain is pinned in
`rust-toolchain.toml`, so `rustup` will install the right version automatically
the first time you run a Cargo command.

```bash
# Format check
cargo fmt --all -- --check

# Lint
cargo clippy --all-targets --locked -- -D warnings

# Tests
cargo test --locked

# Release WASM build (requires STELLAR_CLI_VERSION env var for sdk version check)
STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release --locked -p soroban-access-demo

# Claims check
bash scripts/check_claims.sh
```

CI runs the same five steps on every pull request. All five must pass before a
pull request can be marked ready.

## Rules

### Every public behaviour needs a test

If you add or change a function, add a test that shows what it does and what
it refuses to do. For state-changing functions, add:

1. A happy-path test using `mock_all_auths`.
2. A test using `mock_auths` with only the correct signer, to prove that
   `require_auth` is actually called.
3. A test with the wrong signer or empty auth that shows failure.

`mock_all_auths` can hide a missing auth check. The restricted tests show that
the check is real.

### Error codes are stable

`AccessError` codes are assigned numbers in `access-control/src/errors.rs`.
Once a code is published, the number and its meaning must not change. If you
need a new error, add a new variant with the next unused number.

### Event topics are stable

Event topic strings (such as `"ac_role_g"` for `RoleGranted`) must not change
after they appear in a release. Indexers and clients depend on them. If you
need to change an event, add a new event type rather than renaming an existing
one.

### Changelog

Every pull request must add a dated entry to `CHANGELOG.md`. The entry should
explain why the change was made, not just what changed. Never edit older
entries.

### No co-author trailers or tool attribution

Do not add `Co-authored-by`, `Generated-with`, or similar lines to commits,
pull request descriptions, or any file.

## Pull request checklist

The pull request template at `.github/PULL_REQUEST_TEMPLATE.md` lists the
items to check before marking a pull request ready for review. Work through it
before requesting a review.
