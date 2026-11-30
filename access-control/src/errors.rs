use soroban_sdk::contracterror;

/// Error codes returned by the access-control library.
///
/// Codes are stable: once assigned a number, neither the number nor the
/// meaning will change in a future release.
///
/// | Code | Name | When |
/// |------|------|------|
/// | 1 | `NotInitialised` | A function was called before `init`. |
/// | 2 | `AlreadyInitialised` | `init` was called a second time. |
/// | 3 | `Unauthorised` | The caller is not permitted to perform this action. |
/// | 4 | `MissingRole` | The account does not hold the required role. |
/// | 5 | `Paused` | The contract is paused. |
/// | 6 | `NotPaused` | `unpause` was called but the contract is not paused. |
/// | 7 | `NoPendingOwner` | `accept_ownership` or `cancel_ownership_transfer` with no pending transfer. |
/// | 8 | `TransferExpired` | The pending ownership transfer's expiry has passed. |
/// | 9 | `InvalidDuration` | `valid_for_ledgers` is 0 or exceeds `MAX_TRANSFER_DURATION`. |
/// | 10 | `AlreadyPaused` | `pause` was called but the contract is already paused. |
/// | 11 | `RoleNotFound` | `bump_role` was called for an account that does not hold the role. |
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AccessError {
    NotInitialised = 1,
    AlreadyInitialised = 2,
    Unauthorised = 3,
    MissingRole = 4,
    Paused = 5,
    NotPaused = 6,
    NoPendingOwner = 7,
    TransferExpired = 8,
    InvalidDuration = 9,
    AlreadyPaused = 10,
    RoleNotFound = 11,
}
