# Security

## Threat model

### Initialisation front-running (fixed)

If a contract exposes a public `init` function, anyone watching the network
can call it in a transaction that arrives before the deployer's transaction.
They become the owner of a contract they did not deploy.

This library prevents the attack in two ways:

1. `ac::init` calls `owner.require_auth()`. The named owner must sign the
   transaction, so a third party cannot name themselves.
2. The demo contract uses `__constructor` instead of a public `init`. A
   constructor runs atomically inside the deployment transaction; no other
   transaction can be inserted between deployment and initialisation.

**Do not add a separate public `init` function to a contract that uses this
library.** Use `__constructor`.

### What a caller can do

- Call any public function on a contract that uses this library.
- Supply any address as `caller`, but `require_auth()` ensures only the
  address itself can authorise an action.
- Observe all events on the Stellar network.

### What a caller cannot do

- Gain a role without the owner or the role's admin granting it.
- Pause or unpause without the right role or ownership.
- Accept an ownership transfer unless they are the designated pending owner.
- Accept a transfer after its expiry ledger.
- Call `bump_role` to create a role entry for an account that does not hold
  the role.

### What the owner can

- Grant or revoke any role.
- Set the admin role for any role.
- Pause and unpause.
- Start, replace, or cancel an ownership transfer.
- Call `set_role_admin` to delegate role management.

The owner cannot silently grant themselves a role and then pass `require_role`
without `require_auth` being satisfied — `require_role` always calls
`account.require_auth()`. The demo contract shows the pattern where the owner
is allowed to call a business function: the demo checks whether the caller is
the owner first, and calls `caller.require_auth()` on that path too.

### What happens if the owner key is lost

There is no recovery mechanism. If the owner address becomes inaccessible:

- Nobody can grant or revoke roles.
- Nobody can unpause a paused contract.
- Nobody can initiate or cancel an ownership transfer.

**Keep the owner key safe, or make the owner a multi-signature account.**

### Known limits

- Role entries in persistent storage expire if `bump_role` is never called.
  `bump_role` now extends the member entry, the count entry, and the admin-role
  entry (if set). Expiry removes entries but does not cause incorrect behaviour
  for future calls; it means the role is effectively gone.
- Instance storage (`Owner`, `Paused`, pending transfer) also expires if
  `bump_instance` is never called. The host contract is responsible for keeping
  its instance alive.
- There is no enumeration of role members on-chain. Membership information
  must come from events or an indexer.
- This library has not been professionally audited. It is not recommended for
  contracts holding significant funds without independent review.
- No upgrade management. This library does not control contract upgrades.

## Reporting a vulnerability

**Do not post security problems as public GitHub issues.**

Use GitHub's private vulnerability reporting feature:
<https://github.com/0xAlmighty/soroban-access-control/security/advisories/new>

Describe the issue, how to reproduce it, and what you believe the impact is.
You will receive a response as quickly as possible. We will coordinate a fix
and disclosure timeline with you.

See GitHub's documentation on private vulnerability reporting if you are
unfamiliar with the process:
<https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing/privately-reporting-a-security-vulnerability>
