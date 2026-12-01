#!/usr/bin/env bash
# check_claims.sh
#
# Verifies that every test-backed row in docs/claims-audit.md names at least
# one test function that actually exists in the source tree, and that every
# row has a valid status.
#
# Valid statuses:
#   test-backed    — a named test verifies the claim
#   code-only      — the claim is backed by code but no dedicated test name
#   not yet run    — the claim is about live-network behaviour; no run recorded
#   live (testnet) — a completed testnet run backs the claim (see docs/testnet-run.md)
#
# Exits 1 if any check fails.

set -euo pipefail

AUDIT="docs/claims-audit.md"
TESTS_SRC="contracts/demo/src/test.rs"
ERRORS=0

if [ ! -f "$AUDIT" ]; then
  echo "ERROR: $AUDIT not found" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# 1. Every row must have a valid status
# ---------------------------------------------------------------------------
# Table rows look like: | number | claim | code | test | status |
# We pick out the last pipe-separated cell on each row.

while IFS= read -r line; do
  # Skip non-table lines
  if [[ "$line" != \|* ]]; then
    continue
  fi
  # Skip header rows (contain "Status" or dashes)
  if echo "$line" | grep -qE '^\|\s*#\s*\||\|\s*-+\s*\|'; then
    continue
  fi
  # Extract the last non-empty cell
  status=$(echo "$line" | awk -F'|' '{for(i=NF;i>0;i--){gsub(/^[[:space:]]+|[[:space:]]+$/,"",$i); if($i!=""){print $i; break}}}')
  if ! echo "$status" | grep -qE "^(test-backed|code-only|not yet run|live \(testnet\))$"; then
    echo "ERROR: row has invalid or missing status: $line" >&2
    ERRORS=$((ERRORS + 1))
  fi
done < "$AUDIT"

# ---------------------------------------------------------------------------
# 2. Every test-backed row must name at least one test that exists
# ---------------------------------------------------------------------------

while IFS= read -r line; do
  if [[ "$line" != \|* ]]; then
    continue
  fi
  if echo "$line" | grep -qE '^\|\s*#\s*\||\|\s*-+\s*\|'; then
    continue
  fi
  # Only check test-backed rows
  if ! echo "$line" | grep -q "test-backed"; then
    continue
  fi

  # Extract the test name cell (4th pipe-delimited field, 0-indexed after leading |)
  test_cell=$(echo "$line" | awk -F'|' '{gsub(/^[[:space:]]+|[[:space:]]+$/,"",$5); print $5}')

  if [ -z "$test_cell" ] || [ "$test_cell" = "—" ] || [ "$test_cell" = "-" ]; then
    echo "ERROR: test-backed row has no test name: $line" >&2
    ERRORS=$((ERRORS + 1))
    continue
  fi

  # There may be multiple test names separated by commas or spaces.
  # Split on comma and check each one.
  found_any=0
  IFS=',' read -ra test_names <<< "$test_cell"
  for raw in "${test_names[@]}"; do
    # Strip markdown backticks and whitespace
    fn=$(echo "$raw" | tr -d '`' | tr -d ' ')
    if [ -z "$fn" ]; then
      continue
    fi
    if grep -q "fn ${fn}" "$TESTS_SRC" 2>/dev/null; then
      found_any=1
    fi
  done

  if [ "$found_any" -eq 0 ]; then
    echo "ERROR: no test found for test-backed claim. Test cell: '$test_cell'" >&2
    echo "  Row: $line" >&2
    ERRORS=$((ERRORS + 1))
  fi
done < "$AUDIT"

# ---------------------------------------------------------------------------
# 3. Live-network rows must read "not yet run" or "live (testnet)"
#    (rows with live evidence use "live (testnet)")
# ---------------------------------------------------------------------------

while IFS= read -r line; do
  if [[ "$line" != \|* ]]; then
    continue
  fi
  if echo "$line" | grep -qE '^\|\s*#\s*\||\|\s*-+\s*\|'; then
    continue
  fi
  if echo "$line" | grep -qiE "mainnet|testnet|test.network|deployed|live.network"; then
    if ! echo "$line" | grep -qE "not yet run|live \(testnet\)"; then
      echo "ERROR: live-network row must have status 'not yet run' or 'live (testnet)': $line" >&2
      ERRORS=$((ERRORS + 1))
    fi
  fi
done < "$AUDIT"

# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

if [ "$ERRORS" -gt 0 ]; then
  echo "check_claims.sh: $ERRORS error(s) found." >&2
  exit 1
else
  echo "check_claims.sh: all claims checks passed."
fi
