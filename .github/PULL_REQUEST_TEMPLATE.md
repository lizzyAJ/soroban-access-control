## What this changes and why

<!-- Describe the change and the motivation. Link any relevant issues. -->

## Checklist

- [ ] Tests added for new behaviour, including restricted-signer auth tests (not only `mock_all_auths`)
- [ ] `cargo fmt --all -- --check` passes
- [ ] `cargo clippy --all-targets --locked -- -D warnings` passes
- [ ] `cargo test --locked` passes
- [ ] Release WASM build succeeds (`STELLAR_CLI_VERSION=30.0.0 cargo build --target wasm32v1-none --release --locked -p soroban-access-demo`)
- [ ] `bash scripts/check_claims.sh` passes
- [ ] `docs/claims-audit.md` updated if new claims were added or old ones changed
- [ ] `docs/design.md` updated if behaviour changed
- [ ] Error codes not changed (only new codes added with new numbers)
- [ ] Event topic strings not changed
- [ ] Dated entry added to `CHANGELOG.md` explaining why the change was made
- [ ] No co-author trailers or tool attribution in commits or this description
