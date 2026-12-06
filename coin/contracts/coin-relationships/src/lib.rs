//! # Coin — the relationship contract
//!
//! A *relationship* is a standing, scoped, revocable authority: **this agent**,
//! at **this shop** (named by verified domain), may do **these actions**, up to
//! **this much per period**, until **this lease** ends.
//!
//! The contract holds the authority. It does not hold money, does not move
//! tokens, and does not trust the agent. Three roles can write to it:
//!
//! | role        | may call                      |
//! |-------------|-------------------------------|
//! | owner       | `create`, `renew`, `revoke`   |
//! | shop        | `accept`, `end`               |
//! | facilitator | `record_spend`                |
//!
//! The **agent holds no role at all**. A compromised agent key cannot create,
//! extend, accept, or keep alive its own authority, and cannot record its own
//! spending. That is the whole point: survivability does not depend on the
//! component that was compromised.
//!
//! ## Why the facilitator is named by the shop, not the owner
//!
//! `record_spend` is the only entrypoint that can move the spend counter, so
//! whoever may call it can exhaust (or hide) the budget. The shop names its own
//! facilitator at `accept` time, because the shop is the party that will be out
//! of pocket if the counter is wrong. The contract refuses a facilitator equal
//! to the agent account — otherwise the agent could meter itself.
//!
//! ## Defence in depth
//!
//! The facilitator checks the "tenth rule" off-chain before it co-signs. This
//! contract re-checks every chain-visible part of that rule inside
//! `record_spend`: status, lease, cap, period, and the policy hash. A buggy or
//! dishonest facilitator cannot write a spend that breaks the terms, and a
//! revoke that lands between `verify` and `settle` makes settlement fail.
#![no_std]

use concordium_std::*;

/// Sequential identifier of a relationship.
pub type RelationshipId = u64;

/// Raw token base units. Token-agnostic on purpose: a relationship is denominated
/// in whatever PLT (or CCD) the terms name, with `decimals` recorded alongside so
/// clients can render it. The contract never moves this value, only counts it.
pub type Amount128 = u128;

/// The longest lease any single `create` or `renew` may grant: 7 days.
///
/// A lease is a dead-man's switch. Short leases are what make Coin fail closed:
/// if the owner's renewal service stops, authority lapses on its own.
pub const MAX_LEASE_SECONDS: u64 = 7 * 24 * 60 * 60;

/// Shortest allowed budget period. Guards against a zero/degenerate period that
/// would make rollover arithmetic meaningless. One minute, so that a live demo
/// can show a period roll on camera.
pub const MIN_PERIOD_SECONDS: u64 = 60;

/// Longest allowed budget period: roughly a year.
pub const MAX_PERIOD_SECONDS: u64 = 366 * 24 * 60 * 60;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/// Lifecycle of a relationship. `Revoked` and `Ended` are terminal.
#[derive(Debug, Serialize, SchemaType, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    /// Created by the owner, not yet accepted by the shop.
    Pending,
    /// Both sides have signed. Authority is live while the lease holds.
    Active,
    /// Withdrawn by the owner. Terminal.
    Revoked,
    /// Closed by the shop. Terminal.
    Ended,
}

/// Where the agent's CIS-8004 Agent Registry entry lives.
///
/// The contract stores the pointer but deliberately does not call the registry:
/// a cross-contract query on every `record_spend` would put the registry in the
/// payment path. The facilitator reads registry status off-chain as rule 4 of
/// the tenth rule, and the watcher subscribes to registry events to revoke.
#[derive(Debug, Serialize, SchemaType, Clone, PartialEq, Eq)]
pub struct AgentRegistryRef {
    /// The registry contract (CIS-8004).
    pub registry: ContractAddress,
    /// The agent's entry within that registry.
    pub entry_id: String,
}

/// What the owner and the shop both signed up to.
///
/// `policy_hash` commits to the full off-chain terms: the Cedar policy that says
/// which actions are allowed, the human-readable statement, and the token
/// metadata. Keeping the policy itself off-chain is deliberate — a shopping
/// policy is private business between owner and shop — and matches Concordium's
/// own note that a private policy hash "is not currently a standard
/// authorisation feature".
#[derive(Debug, Serialize, SchemaType, Clone, PartialEq, Eq)]
pub struct Terms {
    /// Token identifier these amounts are denominated in, e.g. `"USDR"` or `"CCD"`.
    pub token_id: String,
    /// Decimals for display only.
    pub decimals: u8,
    /// Maximum that may be settled within one period, in base units.
    pub cap: Amount128,
    /// Length of a budget period, in seconds.
    pub period_seconds: u64,
    /// Lease granted by `accept`, in seconds. Must be <= [`MAX_LEASE_SECONDS`].
    pub lease_seconds: u64,
    /// SHA-256 of the full off-chain terms and Cedar policy.
    pub policy_hash: HashSha2256,
}

/// The on-chain relationship record.
#[derive(Debug, Serialize, SchemaType, Clone, PartialEq, Eq)]
pub struct Relationship {
    /// Verified human who answers for the agent. Only this account may renew or revoke.
    pub owner: AccountAddress,
    /// The agent's account. Holds a float of stablecoins and no role here.
    pub agent: AccountAddress,
    /// The shop's account.
    pub shop: AccountAddress,
    /// Set by the shop at `accept`. Only this account may call `record_spend`.
    pub facilitator: Option<AccountAddress>,
    /// Pointer to the agent's Agent Registry entry.
    pub agent_registry: AgentRegistryRef,
    /// SHA-256 of the shop's verified domain, e.g. `sha256("vinoteca.example")`.
    pub shop_domain_hash: HashSha2256,
    /// Terms both parties signed.
    pub terms: Terms,
    /// SHA-256 anchor of the owner's consent statement (the Human Consent Request pattern).
    pub consent_anchor: HashSha2256,
    /// Start of the current budget period.
    pub period_start: Timestamp,
    /// Settled within the current period, in base units.
    pub spent_this_period: Amount128,
    /// Authority lapses at this instant unless renewed.
    ///
    /// While `Pending` this doubles as the shop's deadline to accept.
    pub lease_expiry: Timestamp,
    pub status: Status,
    pub created_at: Timestamp,
    /// Number of settled payments. Feeds reputation.
    pub settled_count: u64,
    /// Lifetime settled total, in base units. Feeds reputation.
    pub total_settled: Amount128,
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, SchemaType)]
pub struct CreateParams {
    pub agent: AccountAddress,
    pub shop: AccountAddress,
    pub agent_registry: AgentRegistryRef,
    pub shop_domain_hash: HashSha2256,
    pub terms: Terms,
    pub consent_anchor: HashSha2256,
    /// How long the shop has to accept, in seconds. Must be <= [`MAX_LEASE_SECONDS`].
    pub accept_window_seconds: u64,
}

#[derive(Debug, Serialize, SchemaType)]
pub struct AcceptParams {
    pub id: RelationshipId,
    /// The account the shop will settle through. May not be the agent.
    pub facilitator: AccountAddress,
    /// The shop re-states the policy hash it is agreeing to. Must match what the
    /// owner stored, so the two signatures are provably over the same terms.
    pub policy_hash: HashSha2256,
}

#[derive(Debug, Serialize, SchemaType)]
pub struct RenewParams {
    pub id: RelationshipId,
    /// New lease length measured from now. Must be 1..=[`MAX_LEASE_SECONDS`].
    ///
    /// This *replaces* the lease rather than adding to it, so a renewal can never
    /// push authority more than [`MAX_LEASE_SECONDS`] into the future, and an
    /// owner who wants less exposure can renew with a shorter value.
    pub lease_seconds: u64,
}

#[derive(Debug, Serialize, SchemaType)]
pub struct RecordSpendParams {
    pub id: RelationshipId,
    /// Amount settled, in base units of the relationship's token.
    pub amount: Amount128,
    /// The policy hash the facilitator evaluated against. Must match the stored
    /// hash, so a spend is always bound to one exact version of the terms.
    pub policy_hash: HashSha2256,
    /// Opaque reference to the x402 payment (payload hash or receipt id).
    pub payment_ref: String,
}

#[derive(Debug, Serialize, SchemaType)]
pub struct IdParam {
    pub id: RelationshipId,
}

#[derive(Debug, Serialize, SchemaType)]
pub struct ViewIdsParams {
    pub from: RelationshipId,
    pub limit: u32,
}

/// Why a relationship is or is not live, in the order the checks run.
#[derive(Debug, Serialize, SchemaType, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// Live: the shop may accept a payment under this relationship.
    Live,
    /// Created, but the shop has not accepted yet.
    AwaitingShop,
    /// Nobody accepted inside the accept window.
    AcceptWindowClosed,
    /// The owner withdrew it.
    RevokedByOwner,
    /// The shop closed it.
    EndedByShop,
    /// The lease ran out and was not renewed.
    LeaseExpired,
}

/// What a shop's facilitator reads before it co-signs, and what the owner's
/// dashboard renders as the coin: rim is the lease, face fill is the budget.
#[derive(Debug, Serialize, SchemaType, Clone, PartialEq, Eq)]
pub struct StatusResponse {
    pub id: RelationshipId,
    pub live: bool,
    pub reason: Reason,
    pub status: Status,
    pub owner: AccountAddress,
    pub agent: AccountAddress,
    pub shop: AccountAddress,
    pub facilitator: Option<AccountAddress>,
    pub shop_domain_hash: HashSha2256,
    pub policy_hash: HashSha2256,
    pub token_id: String,
    pub decimals: u8,
    pub cap: Amount128,
    /// Spend in the *effective* current period: a period that has already rolled
    /// reads as 0 here even though storage still holds the old counter.
    pub spent_this_period: Amount128,
    /// `cap - spent_this_period`, floored at 0.
    pub remaining: Amount128,
    pub period_start: Timestamp,
    pub period_end: Timestamp,
    pub lease_expiry: Timestamp,
    /// Block time this answer was computed at, so a client can draw the rim.
    pub now: Timestamp,
    pub settled_count: u64,
    pub total_settled: Amount128,
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub enum Event {
    Created(CreatedEvent),
    Accepted(AcceptedEvent),
    Renewed(RenewedEvent),
    Revoked(ClosedEvent),
    Ended(ClosedEvent),
    Spent(SpentEvent),
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct CreatedEvent {
    pub id: RelationshipId,
    pub owner: AccountAddress,
    pub agent: AccountAddress,
    pub shop: AccountAddress,
    pub shop_domain_hash: HashSha2256,
    pub policy_hash: HashSha2256,
    pub consent_anchor: HashSha2256,
    pub cap: Amount128,
    pub period_seconds: u64,
    pub accept_deadline: Timestamp,
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct AcceptedEvent {
    pub id: RelationshipId,
    pub shop: AccountAddress,
    pub facilitator: AccountAddress,
    pub period_start: Timestamp,
    pub lease_expiry: Timestamp,
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct RenewedEvent {
    pub id: RelationshipId,
    pub owner: AccountAddress,
    pub lease_expiry: Timestamp,
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct ClosedEvent {
    pub id: RelationshipId,
    /// Owner for `Revoked`, shop for `Ended`.
    pub by: AccountAddress,
    pub at: Timestamp,
}

#[derive(Debug, Serialize, SchemaType, PartialEq, Eq)]
pub struct SpentEvent {
    pub id: RelationshipId,
    pub facilitator: AccountAddress,
    pub amount: Amount128,
    pub spent_this_period: Amount128,
    pub remaining: Amount128,
    pub period_start: Timestamp,
    pub payment_ref: String,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, SchemaType, Reject, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// Failed to parse the parameter.
    #[from(ParseError)]
    ParseParams,
    /// The event log is full.
    LogFull,
    /// The event log was malformed.
    LogMalformed,
    /// No relationship with that id.
    NotFound,
    /// The caller does not hold the role this entrypoint requires.
    ///
    /// Notably: the agent account holds no role, so it always lands here.
    Unauthorized,
    /// A smart contract tried to call an entrypoint reserved for an account.
    ContractSenderNotAllowed,
    /// The relationship is not `Pending`.
    NotPending,
    /// The relationship is not `Active`.
    NotActive,
    /// The lease (or, while pending, the accept window) has run out.
    LeaseExpired,
    /// Amount plus spend this period would exceed the cap.
    OverCap,
    /// The terms are not internally valid (zero cap, period out of range, ...).
    InvalidTerms,
    /// A lease or accept window longer than [`MAX_LEASE_SECONDS`].
    LeaseTooLong,
    /// The policy hash presented does not match the stored hash.
    PolicyMismatch,
    /// The owner, agent and shop must be three distinct accounts.
    RolesMustDiffer,
    /// The shop named the agent as its own facilitator.
    FacilitatorCannotBeAgent,
    /// Arithmetic overflowed. Should be unreachable; never silently wrap.
    Overflow,
}

impl From<LogError> for Error {
    fn from(le: LogError) -> Self {
        match le {
            LogError::Full => Error::LogFull,
            LogError::Malformed => Error::LogMalformed,
        }
    }
}

type ContractResult<A> = Result<A, Error>;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

#[derive(Serial, DeserialWithState)]
#[concordium(state_parameter = "S")]
pub struct State<S: HasStateApi = StateApi> {
    /// Id the next `create` will take. Also the number of relationships ever created.
    next_id: RelationshipId,
    relationships: StateMap<RelationshipId, Relationship, S>,
}

// ---------------------------------------------------------------------------
// Time helpers
//
// All arithmetic is checked. A relationship that wrapped its clock or its
// counter would be an authority bug, not a rounding bug.
// ---------------------------------------------------------------------------

fn seconds_to_millis(seconds: u64) -> ContractResult<u64> {
    seconds.checked_mul(1000).ok_or(Error::Overflow)
}

/// `at + seconds`, or [`Error::Overflow`].
fn add_seconds(at: Timestamp, seconds: u64) -> ContractResult<Timestamp> {
    let millis = seconds_to_millis(seconds)?;
    at.checked_add(Duration::from_millis(millis))
        .ok_or(Error::Overflow)
}

/// Validate a lease or accept window length.
fn check_lease(seconds: u64) -> ContractResult<()> {
    ensure!(seconds > 0, Error::InvalidTerms);
    ensure!(seconds <= MAX_LEASE_SECONDS, Error::LeaseTooLong);
    Ok(())
}

/// Validate the parts of [`Terms`] the contract can actually judge.
fn check_terms(terms: &Terms) -> ContractResult<()> {
    ensure!(terms.cap > 0, Error::InvalidTerms);
    ensure!(
        terms.period_seconds >= MIN_PERIOD_SECONDS,
        Error::InvalidTerms
    );
    ensure!(
        terms.period_seconds <= MAX_PERIOD_SECONDS,
        Error::InvalidTerms
    );
    check_lease(terms.lease_seconds)?;
    Ok(())
}

/// Where the current period starts, given the stored start and the time now.
///
/// Rolls forward by whole periods so the window stays aligned to `accept` and an
/// agent cannot earn a fresh budget by waiting a fraction of a period.
fn effective_period_start(
    stored_start: Timestamp,
    period_seconds: u64,
    now: Timestamp,
) -> ContractResult<Timestamp> {
    let period_millis = seconds_to_millis(period_seconds)?;
    debug_assert!(period_millis > 0);
    let start = stored_start.timestamp_millis();
    let now_millis = now.timestamp_millis();
    if now_millis <= start {
        // Clock has not reached the stored start (possible only inside a block
        // that is older than `accept`, i.e. never in practice). Keep it.
        return Ok(stored_start);
    }
    let elapsed = now_millis - start;
    let whole = elapsed / period_millis;
    let advance = whole.checked_mul(period_millis).ok_or(Error::Overflow)?;
    let new_start = start.checked_add(advance).ok_or(Error::Overflow)?;
    Ok(Timestamp::from_timestamp_millis(new_start))
}

/// The spend that counts right now: zero if the period has rolled.
fn effective_spend(r: &Relationship, now: Timestamp) -> ContractResult<(Timestamp, Amount128)> {
    let start = effective_period_start(r.period_start, r.terms.period_seconds, now)?;
    if start == r.period_start {
        Ok((start, r.spent_this_period))
    } else {
        Ok((start, 0))
    }
}

/// Live-or-not, with the reason, without touching storage.
fn evaluate(r: &Relationship, now: Timestamp) -> Reason {
    match r.status {
        Status::Revoked => Reason::RevokedByOwner,
        Status::Ended => Reason::EndedByShop,
        Status::Pending => {
            if now > r.lease_expiry {
                Reason::AcceptWindowClosed
            } else {
                Reason::AwaitingShop
            }
        }
        Status::Active => {
            if now > r.lease_expiry {
                Reason::LeaseExpired
            } else {
                Reason::Live
            }
        }
    }
}

fn sender_account(ctx: &ReceiveContext) -> ContractResult<AccountAddress> {
    match ctx.sender() {
        Address::Account(a) => Ok(a),
        Address::Contract(_) => Err(Error::ContractSenderNotAllowed),
    }
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

/// Deploy one instance; it holds every relationship.
///
/// A relationship-per-instance factory would cost a transaction per setup and
/// buys nothing: the contract never holds funds, so there is no balance to
/// isolate.
#[init(contract = "coin_relationships")]
fn init(_ctx: &InitContext, state_builder: &mut StateBuilder) -> InitResult<State> {
    Ok(State {
        next_id: 0,
        relationships: state_builder.new_map(),
    })
}

// ---------------------------------------------------------------------------
// owner side: create, renew, revoke
// ---------------------------------------------------------------------------

/// **Owner only.** Record a `Pending` relationship and return its id.
///
/// The caller becomes the owner; there is no way to create a relationship on
/// someone else's behalf, so an agent cannot author its own authority.
#[receive(
    contract = "coin_relationships",
    name = "create",
    parameter = "CreateParams",
    return_value = "RelationshipId",
    error = "Error",
    enable_logger,
    mutable
)]
fn create(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<RelationshipId> {
    let owner = sender_account(ctx)?;
    let params: CreateParams = ctx.parameter_cursor().get()?;

    check_terms(&params.terms)?;
    check_lease(params.accept_window_seconds)?;

    // Owner, agent and shop must be three different accounts. If the agent were
    // the owner it could renew itself; if it were the shop it could accept itself.
    ensure!(
        params.agent != owner && params.shop != owner && params.agent != params.shop,
        Error::RolesMustDiffer
    );

    let now = ctx.metadata().slot_time();
    let accept_deadline = add_seconds(now, params.accept_window_seconds)?;

    let state = host.state_mut();
    let id = state.next_id;
    state.next_id = id.checked_add(1).ok_or(Error::Overflow)?;

    let relationship = Relationship {
        owner,
        agent: params.agent,
        shop: params.shop,
        facilitator: None,
        agent_registry: params.agent_registry,
        shop_domain_hash: params.shop_domain_hash,
        consent_anchor: params.consent_anchor,
        // Period and lease are both re-anchored at `accept`, so a shop that sits
        // on a request does not quietly consume the owner's lease.
        period_start: now,
        spent_this_period: 0,
        lease_expiry: accept_deadline,
        status: Status::Pending,
        created_at: now,
        settled_count: 0,
        total_settled: 0,
        terms: params.terms,
    };

    logger.log(&Event::Created(CreatedEvent {
        id,
        owner,
        agent: relationship.agent,
        shop: relationship.shop,
        shop_domain_hash: relationship.shop_domain_hash,
        policy_hash: relationship.terms.policy_hash,
        consent_anchor: relationship.consent_anchor,
        cap: relationship.terms.cap,
        period_seconds: relationship.terms.period_seconds,
        accept_deadline,
    }))?;

    let _ = state.relationships.insert(id, relationship);
    Ok(id)
}

/// **Owner only.** Replace the lease with a fresh one measured from now.
///
/// Replacing rather than extending means no renewal can ever grant more than
/// [`MAX_LEASE_SECONDS`] of future authority, and an owner who wants to tighten
/// can renew with a shorter window.
///
/// Renewing a relationship whose lease has already lapsed is allowed on purpose:
/// that is the owner's automatic renewal service coming back after an outage.
/// Revoked and ended relationships are terminal and can never be renewed.
#[receive(
    contract = "coin_relationships",
    name = "renew",
    parameter = "RenewParams",
    error = "Error",
    enable_logger,
    mutable
)]
fn renew(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let caller = sender_account(ctx)?;
    let params: RenewParams = ctx.parameter_cursor().get()?;
    check_lease(params.lease_seconds)?;

    let now = ctx.metadata().slot_time();
    let new_expiry = add_seconds(now, params.lease_seconds)?;

    let mut r = host
        .state_mut()
        .relationships
        .get_mut(&params.id)
        .ok_or(Error::NotFound)?;
    ensure_eq!(r.owner, caller, Error::Unauthorized);
    ensure_eq!(r.status, Status::Active, Error::NotActive);

    r.lease_expiry = new_expiry;
    drop(r);

    logger.log(&Event::Renewed(RenewedEvent {
        id: params.id,
        owner: caller,
        lease_expiry: new_expiry,
    }))?;
    Ok(())
}

/// **Owner only.** Withdraw authority immediately. Terminal.
#[receive(
    contract = "coin_relationships",
    name = "revoke",
    parameter = "IdParam",
    error = "Error",
    enable_logger,
    mutable
)]
fn revoke(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let caller = sender_account(ctx)?;
    let params: IdParam = ctx.parameter_cursor().get()?;
    let now = ctx.metadata().slot_time();

    let mut r = host
        .state_mut()
        .relationships
        .get_mut(&params.id)
        .ok_or(Error::NotFound)?;
    ensure_eq!(r.owner, caller, Error::Unauthorized);
    ensure!(
        matches!(r.status, Status::Pending | Status::Active),
        Error::NotActive
    );

    r.status = Status::Revoked;
    drop(r);

    logger.log(&Event::Revoked(ClosedEvent {
        id: params.id,
        by: caller,
        at: now,
    }))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// shop side: accept, end
// ---------------------------------------------------------------------------

/// **Shop only.** Countersign the relationship and start its clocks.
///
/// Two signatures, matching Concordium's own line that authority depends on
/// "what each relevant party permitted". The shop restates `policy_hash`, so
/// both signatures provably cover the same terms.
#[receive(
    contract = "coin_relationships",
    name = "accept",
    parameter = "AcceptParams",
    error = "Error",
    enable_logger,
    mutable
)]
fn accept(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let caller = sender_account(ctx)?;
    let params: AcceptParams = ctx.parameter_cursor().get()?;
    let now = ctx.metadata().slot_time();

    let mut r = host
        .state_mut()
        .relationships
        .get_mut(&params.id)
        .ok_or(Error::NotFound)?;

    ensure_eq!(r.shop, caller, Error::Unauthorized);
    ensure_eq!(r.status, Status::Pending, Error::NotPending);
    ensure!(now <= r.lease_expiry, Error::LeaseExpired);
    ensure_eq!(r.terms.policy_hash, params.policy_hash, Error::PolicyMismatch);
    // The agent must never be able to meter itself.
    ensure!(
        params.facilitator != r.agent,
        Error::FacilitatorCannotBeAgent
    );

    let lease_expiry = add_seconds(now, r.terms.lease_seconds)?;
    r.facilitator = Some(params.facilitator);
    r.status = Status::Active;
    r.period_start = now;
    r.spent_this_period = 0;
    r.lease_expiry = lease_expiry;
    drop(r);

    logger.log(&Event::Accepted(AcceptedEvent {
        id: params.id,
        shop: caller,
        facilitator: params.facilitator,
        period_start: now,
        lease_expiry,
    }))?;
    Ok(())
}

/// **Shop only.** Close the relationship from the shop's side. Terminal.
#[receive(
    contract = "coin_relationships",
    name = "end",
    parameter = "IdParam",
    error = "Error",
    enable_logger,
    mutable
)]
fn end(ctx: &ReceiveContext, host: &mut Host<State>, logger: &mut Logger) -> ContractResult<()> {
    let caller = sender_account(ctx)?;
    let params: IdParam = ctx.parameter_cursor().get()?;
    let now = ctx.metadata().slot_time();

    let mut r = host
        .state_mut()
        .relationships
        .get_mut(&params.id)
        .ok_or(Error::NotFound)?;
    ensure_eq!(r.shop, caller, Error::Unauthorized);
    ensure!(
        matches!(r.status, Status::Pending | Status::Active),
        Error::NotActive
    );

    r.status = Status::Ended;
    drop(r);

    logger.log(&Event::Ended(ClosedEvent {
        id: params.id,
        by: caller,
        at: now,
    }))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// facilitator side: record_spend
// ---------------------------------------------------------------------------

/// **Facilitator only.** Roll the period if due, then book a settled payment.
///
/// This is the on-chain half of the tenth rule. It repeats the checks the
/// facilitator already made off-chain, because a facilitator that is buggy,
/// compromised, or simply out of date must not be able to write a spend that
/// breaks the terms. In particular a `revoke` that lands between `verify` and
/// `settle` makes this call fail, which is what bounds the residual window to
/// roughly one block.
#[receive(
    contract = "coin_relationships",
    name = "record_spend",
    parameter = "RecordSpendParams",
    return_value = "Amount128",
    error = "Error",
    enable_logger,
    mutable
)]
fn record_spend(
    ctx: &ReceiveContext,
    host: &mut Host<State>,
    logger: &mut Logger,
) -> ContractResult<Amount128> {
    let caller = sender_account(ctx)?;
    let params: RecordSpendParams = ctx.parameter_cursor().get()?;
    let now = ctx.metadata().slot_time();

    let mut r = host
        .state_mut()
        .relationships
        .get_mut(&params.id)
        .ok_or(Error::NotFound)?;

    // 1. Only the facilitator the shop named. Never the agent, never the owner.
    ensure_eq!(r.facilitator, Some(caller), Error::Unauthorized);
    // 2. Active, and the lease still holds.
    ensure_eq!(r.status, Status::Active, Error::NotActive);
    ensure!(now <= r.lease_expiry, Error::LeaseExpired);
    // 3. Bound to one exact version of the terms.
    ensure_eq!(r.terms.policy_hash, params.policy_hash, Error::PolicyMismatch);

    // 4. Roll the period, then apply the cap.
    let (period_start, base_spend) = effective_spend(&r, now)?;
    let new_spend = base_spend
        .checked_add(params.amount)
        .ok_or(Error::Overflow)?;
    ensure!(new_spend <= r.terms.cap, Error::OverCap);

    r.period_start = period_start;
    r.spent_this_period = new_spend;
    r.settled_count = r.settled_count.checked_add(1).ok_or(Error::Overflow)?;
    r.total_settled = r
        .total_settled
        .checked_add(params.amount)
        .ok_or(Error::Overflow)?;
    let remaining = r.terms.cap - new_spend;
    drop(r);

    logger.log(&Event::Spent(SpentEvent {
        id: params.id,
        facilitator: caller,
        amount: params.amount,
        spent_this_period: new_spend,
        remaining,
        period_start,
        payment_ref: params.payment_ref,
    }))?;

    Ok(remaining)
}

// ---------------------------------------------------------------------------
// views (free)
// ---------------------------------------------------------------------------

/// The question a shop asks before it sells: may this agent do this, right now?
#[receive(
    contract = "coin_relationships",
    name = "status",
    parameter = "IdParam",
    return_value = "StatusResponse",
    error = "Error"
)]
fn status(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<StatusResponse> {
    let params: IdParam = ctx.parameter_cursor().get()?;
    let now = ctx.metadata().slot_time();
    let r = host
        .state()
        .relationships
        .get(&params.id)
        .ok_or(Error::NotFound)?;

    let reason = evaluate(&r, now);
    let (period_start, spent) = effective_spend(&r, now)?;
    let period_end = add_seconds(period_start, r.terms.period_seconds)?;

    Ok(StatusResponse {
        id: params.id,
        live: reason == Reason::Live,
        reason,
        status: r.status,
        owner: r.owner,
        agent: r.agent,
        shop: r.shop,
        facilitator: r.facilitator,
        shop_domain_hash: r.shop_domain_hash,
        policy_hash: r.terms.policy_hash,
        token_id: r.terms.token_id.clone(),
        decimals: r.terms.decimals,
        cap: r.terms.cap,
        spent_this_period: spent,
        remaining: r.terms.cap.saturating_sub(spent),
        period_start,
        period_end,
        lease_expiry: r.lease_expiry,
        now,
        settled_count: r.settled_count,
        total_settled: r.total_settled,
    })
}

/// The whole stored record, for the owner's dashboard and for debugging.
#[receive(
    contract = "coin_relationships",
    name = "get",
    parameter = "IdParam",
    return_value = "Relationship",
    error = "Error"
)]
fn get(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Relationship> {
    let params: IdParam = ctx.parameter_cursor().get()?;
    let r = host
        .state()
        .relationships
        .get(&params.id)
        .ok_or(Error::NotFound)?;
    Ok(r.clone())
}

/// How many relationships have ever been created. Ids are `0..count`.
#[receive(
    contract = "coin_relationships",
    name = "count",
    return_value = "RelationshipId",
    error = "Error"
)]
fn count(_ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<RelationshipId> {
    Ok(host.state().next_id)
}

/// A page of ids, so a fresh client can bootstrap without an event indexer.
#[receive(
    contract = "coin_relationships",
    name = "view_ids",
    parameter = "ViewIdsParams",
    return_value = "Vec<RelationshipId>",
    error = "Error"
)]
fn view_ids(ctx: &ReceiveContext, host: &Host<State>) -> ContractResult<Vec<RelationshipId>> {
    let params: ViewIdsParams = ctx.parameter_cursor().get()?;
    let next = host.state().next_id;
    let limit = core::cmp::min(params.limit, 500) as u64;
    let mut out = Vec::new();
    let mut id = params.from;
    while id < next && (out.len() as u64) < limit {
        if host.state().relationships.get(&id).is_some() {
            out.push(id);
        }
        id += 1;
    }
    Ok(out)
}
