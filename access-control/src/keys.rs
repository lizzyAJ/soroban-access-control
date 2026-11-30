use soroban_sdk::{contracttype, Address, Symbol};

/// Storage key namespace for the access-control library.
///
/// Every key the library stores is wrapped in this enum, so it cannot collide
/// with keys used by the host contract.
///
/// - `Owner`, `Paused`, `PendingOwner` and `PendingExpiry` live in
///   **instance storage** and are cleaned up with the contract instance.
/// - `RoleMember`, `RoleAdminOf` and `RoleCount` live in **persistent
///   storage** and are subject to TTL expiry; use `bump_role` to extend them.
#[contracttype]
#[derive(Clone)]
pub enum AcKey {
    /// The current owner address.
    Owner,
    /// Whether the contract is paused.
    Paused,
    /// A pending ownership transfer: the candidate address.
    PendingOwner,
    /// The ledger sequence number at which the pending transfer expires.
    PendingExpiry,
    /// Role membership: `(role Symbol, account Address) -> bool`.
    RoleMember(Symbol, Address),
    /// Role admin: `role Symbol -> admin_role Symbol`.
    RoleAdminOf(Symbol),
    /// Count of members per role: `role Symbol -> u32`.
    RoleCount(Symbol),
}
