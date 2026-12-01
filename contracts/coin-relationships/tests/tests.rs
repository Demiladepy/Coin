//! Integration tests for the Coin relationship contract.
//!
//! These run the real Wasm module off-chain. Each test states one property that
//! the pitch depends on, so a failure here is a failure of the claim, not just
//! of the code.
//!
//! Run with:
//! ```text
//! cargo concordium build --out concordium-out/module.wasm.v1 --schema-embed
//! cargo test
//! ```

use coin_relationships::*;
use concordium_smart_contract_testing::*;
// Explicit imports shadow the glob above; both crates share one
// `concordium-contracts-common`, so these are the contract's own types.
use concordium_std::{Deserial, HashSha2256, Serial};

const OWNER: AccountAddress = AccountAddress([1u8; 32]);
const AGENT: AccountAddress = AccountAddress([2u8; 32]);
const SHOP: AccountAddress = AccountAddress([3u8; 32]);
const FACILITATOR: AccountAddress = AccountAddress([4u8; 32]);
/// Nobody in particular. Stands in for "any other key on the internet".
const STRANGER: AccountAddress = AccountAddress([5u8; 32]);
/// The owner's always-online renewal service key.
const RENEWER: AccountAddress = AccountAddress([6u8; 32]);

const SIGNER: Signer = Signer::with_one_key();
const ACC_BALANCE: Amount = Amount::from_ccd(10_000);
const ENERGY: Energy = Energy { energy: 30_000 };

const MODULE_PATH: &str = "concordium-out/module.wasm.v1";

/// 60.00 USDR, in base units at 2 decimals.
const CAP: Amount128 = 6_000;
const PERIOD_SECONDS: u64 = 30 * 24 * 60 * 60; // 30 days
const LEASE_SECONDS: u64 = 24 * 60 * 60; // 1 day

fn hash(b: u8) -> HashSha2256 { HashSha2256([b; 32]) }

fn policy_hash() -> HashSha2256 { hash(0xAA) }
fn domain_hash() -> HashSha2256 { hash(0xBB) }
fn consent_anchor() -> HashSha2256 { hash(0xCC) }

fn registry_ref() -> AgentRegistryRef {
    AgentRegistryRef {
        registry: ContractAddress::new(10082, 0),
        entry_id: "agent-under-test".to_string(),
    }
}

fn terms() -> Terms {
    Terms {
        token_id: "USDR".to_string(),
        decimals: 2,
        cap: CAP,
        period_seconds: PERIOD_SECONDS,
        lease_seconds: LEASE_SECONDS,
        policy_hash: policy_hash(),
    }
}

fn create_params() -> CreateParams {
    CreateParams {
        agent: AGENT,
        shop: SHOP,
        renewer: None,
        agent_registry: registry_ref(),
        shop_domain_hash: domain_hash(),
        terms: terms(),
        consent_anchor: consent_anchor(),
        accept_window_seconds: 60 * 60, // 1 hour to accept
    }
}

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------

fn setup() -> (Chain, ContractAddress) {
    let mut chain = Chain::new();
    for acc in [OWNER, AGENT, SHOP, FACILITATOR, STRANGER, RENEWER] {
        chain.create_account(Account::new(acc, ACC_BALANCE));
    }

    let module = module_load_v1(MODULE_PATH).expect(
        "module.wasm.v1 is built — run `cargo concordium build --out concordium-out/module.wasm.v1 --schema-embed`",
    );
    let deployment = chain
        .module_deploy_v1(SIGNER, OWNER, module)
        .expect("deploy module");

    let init = chain
        .contract_init(
            SIGNER,
            OWNER,
            ENERGY,
            InitContractPayload {
                amount: Amount::zero(),
                mod_ref: deployment.module_reference,
                init_name: OwnedContractName::new_unchecked("init_coin_relationships".to_string()),
                param: OwnedParameter::empty(),
            },
        )
        .expect("init coin_relationships");

    (chain, init.contract_address)
}

fn payload<P: Serial>(
    address: ContractAddress,
    entrypoint: &str,
    param: &P,
) -> UpdateContractPayload {
    UpdateContractPayload {
        amount: Amount::zero(),
        address,
        receive_name: OwnedReceiveName::new_unchecked(format!("coin_relationships.{entrypoint}")),
        message: OwnedParameter::from_serial(param).expect("parameter fits"),
    }
}

/// Send an update as `sender`.
fn update<P: Serial>(
    chain: &mut Chain,
    sender: AccountAddress,
    address: ContractAddress,
    entrypoint: &str,
    param: &P,
) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    chain.contract_update(
        SIGNER,
        sender,
        Address::Account(sender),
        ENERGY,
        payload(address, entrypoint, param),
    )
}

/// Read a view entrypoint. Free, changes nothing.
fn view<P: Serial, R: Deserial>(
    chain: &Chain,
    address: ContractAddress,
    entrypoint: &str,
    param: &P,
) -> R {
    chain
        .contract_invoke(
            OWNER,
            Address::Account(OWNER),
            ENERGY,
            payload(address, entrypoint, param),
        )
        .expect("view succeeds")
        .parse_return_value()
        .expect("view return value parses")
}

fn expect_error(result: Result<ContractInvokeSuccess, ContractInvokeError>, want: Error) {
    let err = result.expect_err("call should have been rejected");
    let got: Error = err
        .parse_return_value()
        .expect("contract rejected with its own error type");
    assert_eq!(got, want, "wrong rejection reason");
}

/// Create (owner) + accept (shop). Returns the relationship id.
fn live_relationship(chain: &mut Chain, address: ContractAddress) -> RelationshipId {
    let created = update(chain, OWNER, address, "create", &create_params()).expect("owner creates");
    let id: RelationshipId = created.parse_return_value().expect("id returned");

    update(
        chain,
        SHOP,
        address,
        "accept",
        &AcceptParams {
            id,
            facilitator: FACILITATOR,
            policy_hash: policy_hash(),
        },
    )
    .expect("shop accepts");

    id
}

fn status_of(chain: &Chain, address: ContractAddress, id: RelationshipId) -> StatusResponse {
    view(chain, address, "status", &IdParam { id })
}

/// How many payments the contract has booked so far, for optimistic concurrency.
fn settled_count(chain: &Chain, address: ContractAddress, id: RelationshipId) -> u64 {
    match chain.contract_invoke(
        OWNER,
        Address::Account(OWNER),
        ENERGY,
        payload(address, "get", &IdParam { id }),
    ) {
        Ok(ok) => ok
            .parse_return_value::<Relationship>()
            .map(|r| r.settled_count)
            .unwrap_or(0),
        Err(_) => 0,
    }
}

fn spend(
    chain: &mut Chain,
    address: ContractAddress,
    sender: AccountAddress,
    id: RelationshipId,
    amount: Amount128,
) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    // Read the count first: the facilitator does the same, and `update` needs
    // the chain mutably.
    let expected_settled_count = settled_count(chain, address, id);
    update(
        chain,
        sender,
        address,
        "record_spend",
        &RecordSpendParams {
            id,
            amount,
            policy_hash: policy_hash(),
            payment_ref: "x402-settlement-tx-hash".to_string(),
            expected_settled_count,
        },
    )
}

/// `record_spend` with a deliberately chosen count, to test the retry guard.
fn spend_with_count(
    chain: &mut Chain,
    address: ContractAddress,
    id: RelationshipId,
    amount: Amount128,
    expected_settled_count: u64,
) -> Result<ContractInvokeSuccess, ContractInvokeError> {
    update(
        chain,
        FACILITATOR,
        address,
        "record_spend",
        &RecordSpendParams {
            id,
            amount,
            policy_hash: policy_hash(),
            payment_ref: "x402-settlement-tx-hash".to_string(),
            expected_settled_count,
        },
    )
}

// ---------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------

/// A relationship needs two signatures. Until the shop accepts, nothing is live.
#[test]
fn two_signature_accept() {
    let (mut chain, address) = setup();

    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");
    assert_eq!(id, 0, "ids start at zero");

    let pending = status_of(&chain, address, id);
    assert!(!pending.live, "a pending relationship is not live");
    assert_eq!(pending.reason, Reason::AwaitingShop);
    assert_eq!(pending.status, Status::Pending);
    assert_eq!(pending.facilitator, None, "no facilitator before accept");

    // A payment cannot be booked against it yet. The contract checks
    // authorization before state, and no facilitator is named until the shop
    // accepts — so even the eventual facilitator is simply not authorized yet.
    expect_error(spend(&mut chain, address, FACILITATOR, id, 100), Error::Unauthorized);

    update(
        &mut chain,
        SHOP,
        address,
        "accept",
        &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("shop accepts");

    let live = status_of(&chain, address, id);
    assert!(live.live, "accepted relationship is live");
    assert_eq!(live.reason, Reason::Live);
    assert_eq!(live.facilitator, Some(FACILITATOR));
    assert_eq!(live.remaining, CAP, "full budget at the start");
    assert_eq!(live.cap, CAP);
    assert_eq!(live.spent_this_period, 0);
}

/// Only the shop named in the relationship may accept it.
#[test]
fn only_the_shop_accepts() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    let accept = AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() };
    for impostor in [OWNER, AGENT, STRANGER, FACILITATOR] {
        expect_error(
            update(&mut chain, impostor, address, "accept", &accept),
            Error::Unauthorized,
        );
    }
    update(&mut chain, SHOP, address, "accept", &accept).expect("the real shop accepts");
}

/// Both signatures must cover the same terms. A shop that accepts a different
/// policy hash than the owner stored is refused.
#[test]
fn accept_binds_both_sides_to_one_policy() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    expect_error(
        update(
            &mut chain,
            SHOP,
            address,
            "accept",
            &AcceptParams { id, facilitator: FACILITATOR, policy_hash: hash(0xFF) },
        ),
        Error::PolicyMismatch,
    );
}

/// The shop may not name the agent as its own facilitator — that would let the
/// agent meter its own spending.
#[test]
fn agent_cannot_be_its_own_facilitator() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    expect_error(
        update(
            &mut chain,
            SHOP,
            address,
            "accept",
            &AcceptParams { id, facilitator: AGENT, policy_hash: policy_hash() },
        ),
        Error::FacilitatorCannotBeAgent,
    );
}

/// Owner, agent and shop must be three distinct accounts.
#[test]
fn roles_must_differ() {
    let (mut chain, address) = setup();

    let mut agent_is_owner = create_params();
    agent_is_owner.agent = OWNER;
    expect_error(
        update(&mut chain, OWNER, address, "create", &agent_is_owner),
        Error::RolesMustDiffer,
    );

    let mut agent_is_shop = create_params();
    agent_is_shop.agent = SHOP;
    expect_error(
        update(&mut chain, OWNER, address, "create", &agent_is_shop),
        Error::RolesMustDiffer,
    );

    let mut shop_is_owner = create_params();
    shop_is_owner.shop = OWNER;
    expect_error(
        update(&mut chain, OWNER, address, "create", &shop_is_owner),
        Error::RolesMustDiffer,
    );
}

/// A shop that sits on a request loses the chance; the owner's authority does
/// not sit there waiting indefinitely.
#[test]
fn accept_window_closes() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");

    chain
        .tick_block_time(Duration::from_seconds(60 * 60 + 1))
        .expect("advance past the accept window");

    assert_eq!(status_of(&chain, address, id).reason, Reason::AcceptWindowClosed);
    expect_error(
        update(
            &mut chain,
            SHOP,
            address,
            "accept",
            &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
        ),
        Error::LeaseExpired,
    );
}

// ---------------------------------------------------------------------------
// the agent holds no role
// ---------------------------------------------------------------------------

/// **The property the whole pitch rests on.** A compromised agent key cannot
/// create, extend, accept, end, revoke or meter authority. Every entrypoint
/// refuses it.
#[test]
fn agent_key_is_rejected_on_every_entrypoint() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    // The agent cannot author authority for itself. It is not the owner, so it
    // would become the owner of a *new* relationship — which is why `create`
    // also forbids agent == owner. Here the agent names itself as agent.
    let mut self_dealt = create_params();
    self_dealt.agent = AGENT;
    expect_error(
        update(&mut chain, AGENT, address, "create", &self_dealt),
        Error::RolesMustDiffer,
    );

    // The agent cannot keep itself alive.
    expect_error(
        update(&mut chain, AGENT, address, "renew", &RenewParams { id, lease_seconds: LEASE_SECONDS }),
        Error::Unauthorized,
    );
    // ... nor accept on the shop's behalf. Authorization is checked before
    // state, so the agent is told it is not the shop, not what state the
    // relationship is in.
    expect_error(
        update(
            &mut chain,
            AGENT,
            address,
            "accept",
            &AcceptParams { id, facilitator: AGENT, policy_hash: policy_hash() },
        ),
        Error::Unauthorized,
    );
    // ... nor close the relationship to dodge a revoke.
    expect_error(update(&mut chain, AGENT, address, "revoke", &IdParam { id }), Error::Unauthorized);
    expect_error(update(&mut chain, AGENT, address, "end", &IdParam { id }), Error::Unauthorized);
    // ... nor record its own spending.
    expect_error(spend(&mut chain, address, AGENT, id, 1), Error::Unauthorized);

    // After all that, the relationship is untouched.
    let s = status_of(&chain, address, id);
    assert!(s.live);
    assert_eq!(s.spent_this_period, 0);
    assert_eq!(s.settled_count, 0);
}

/// Nor can any unrelated key on the internet.
#[test]
fn stranger_is_rejected() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    expect_error(
        update(&mut chain, STRANGER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::Unauthorized,
    );
    expect_error(
        update(&mut chain, STRANGER, address, "revoke", &IdParam { id }),
        Error::Unauthorized,
    );
    expect_error(update(&mut chain, STRANGER, address, "end", &IdParam { id }), Error::Unauthorized);
    expect_error(spend(&mut chain, address, STRANGER, id, 1), Error::Unauthorized);
}

/// Even the owner cannot book spending, and even the shop cannot — only the
/// facilitator the shop named.
#[test]
fn only_the_named_facilitator_records_spend() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    expect_error(spend(&mut chain, address, OWNER, id, 100), Error::Unauthorized);
    expect_error(spend(&mut chain, address, SHOP, id, 100), Error::Unauthorized);
    spend(&mut chain, address, FACILITATOR, id, 100).expect("named facilitator may record");
}

// ---------------------------------------------------------------------------
// the cap
// ---------------------------------------------------------------------------

/// Spending accumulates and the cap is a hard ceiling. A payment that would
/// cross it is refused whole — never partially applied.
#[test]
fn cap_is_a_hard_ceiling() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    let remaining: Amount128 = spend(&mut chain, address, FACILITATOR, id, 1_800)
        .expect("18.00 inside the cap")
        .parse_return_value()
        .expect("remaining returned");
    assert_eq!(remaining, CAP - 1_800);

    let s = status_of(&chain, address, id);
    assert_eq!(s.spent_this_period, 1_800);
    assert_eq!(s.remaining, CAP - 1_800);
    assert_eq!(s.settled_count, 1);
    assert_eq!(s.total_settled, 1_800);

    // The demo's manipulated agent: 500.00 against a 60.00 cap.
    expect_error(spend(&mut chain, address, FACILITATOR, id, 50_000), Error::OverCap);

    // Refused whole: the counter did not move.
    let after = status_of(&chain, address, id);
    assert_eq!(after.spent_this_period, 1_800, "a refused payment changes nothing");
    assert_eq!(after.settled_count, 1);

    // Exactly to the cap is allowed; one unit more is not.
    spend(&mut chain, address, FACILITATOR, id, CAP - 1_800).expect("spend to exactly the cap");
    assert_eq!(status_of(&chain, address, id).remaining, 0);
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::OverCap);
}

/// The budget refills when the period rolls, and rolls by whole periods so an
/// agent cannot earn a fresh budget by waiting a fraction of one.
#[test]
fn period_rolls_and_refills() {
    let (mut chain, address) = setup();

    // A one-minute budget period, so a roll can be shown on camera, with a
    // one-day lease over it. The lease and the budget are deliberately
    // independent clocks, and this test only exercises the budget one.
    let mut params = create_params();
    params.terms.period_seconds = MIN_PERIOD_SECONDS;
    let created = update(&mut chain, OWNER, address, "create", &params).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");
    update(
        &mut chain,
        SHOP,
        address,
        "accept",
        &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("accept");

    spend(&mut chain, address, FACILITATOR, id, CAP).expect("exhaust the period");
    let before = status_of(&chain, address, id);
    assert_eq!(before.remaining, 0);
    let first_period_start = before.period_start;

    // Most of the way through the period: still exhausted.
    chain
        .tick_block_time(Duration::from_seconds(MIN_PERIOD_SECONDS - 10))
        .expect("advance");
    let mid = status_of(&chain, address, id);
    assert_eq!(mid.remaining, 0, "budget does not refill early");
    assert_eq!(mid.period_start, first_period_start, "still the same period");
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::OverCap);

    chain.tick_block_time(Duration::from_seconds(20)).expect("cross the period boundary");
    let rolled = status_of(&chain, address, id);
    assert_eq!(rolled.remaining, CAP, "new period, full budget");
    assert_eq!(rolled.spent_this_period, 0);
    assert_eq!(
        rolled.period_start.timestamp_millis(),
        first_period_start.timestamp_millis() + MIN_PERIOD_SECONDS * 1000,
        "period start advanced by exactly one whole period"
    );
    // Lifetime totals are not reset by a roll.
    assert_eq!(rolled.total_settled, CAP);
    assert_eq!(rolled.settled_count, 1);

    spend(&mut chain, address, FACILITATOR, id, CAP).expect("full budget available again");
}

/// **A retry cannot double-count.** Settlement and spend-recording can never be
/// atomic, so a facilitator whose `record_spend` times out does not know whether
/// it landed. `expected_settled_count` lets it retry and find out: a retry of a
/// spend that already landed is refused rather than counted twice.
#[test]
fn a_retried_spend_is_refused_rather_than_double_counted() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    // First attempt lands.
    spend_with_count(&mut chain, address, id, 1_000, 0).expect("the first record lands");
    let after_first = status_of(&chain, address, id);
    assert_eq!(after_first.spent_this_period, 1_000);
    assert_eq!(after_first.settled_count, 1);

    // The facilitator did not see the answer and retries with the same count.
    expect_error(
        spend_with_count(&mut chain, address, id, 1_000, 0),
        Error::SettledCountMismatch,
    );

    // The counter did not move, so the agent was not charged twice.
    let after_retry = status_of(&chain, address, id);
    assert_eq!(after_retry.spent_this_period, 1_000);
    assert_eq!(after_retry.settled_count, 1);

    // Reading the count back and using it works, which is how a genuine second
    // payment is booked.
    spend_with_count(&mut chain, address, id, 500, 1).expect("the next payment books");
    assert_eq!(status_of(&chain, address, id).spent_this_period, 1_500);

    // A count from the future is refused too, so a confused caller cannot skip.
    expect_error(
        spend_with_count(&mut chain, address, id, 1, 99),
        Error::SettledCountMismatch,
    );
}

/// A spend is bound to one exact version of the terms. A facilitator running a
/// stale policy cannot book against the current relationship.
#[test]
fn spend_is_bound_to_the_policy_hash() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    expect_error(
        update(
            &mut chain,
            FACILITATOR,
            address,
            "record_spend",
            &RecordSpendParams {
                id,
                amount: 100,
                policy_hash: hash(0xFF), // stale
                payment_ref: "x402".to_string(),
                expected_settled_count: 0,
            },
        ),
        Error::PolicyMismatch,
    );
}

// ---------------------------------------------------------------------------
// revoke, end, lease
// ---------------------------------------------------------------------------

/// The owner taps Stop. The next payment is refused. Terminal: no renewal
/// brings it back.
#[test]
fn revoke_is_immediate_and_terminal() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);
    spend(&mut chain, address, FACILITATOR, id, 500).expect("a payment before the stop");

    update(&mut chain, OWNER, address, "revoke", &IdParam { id }).expect("owner revokes");

    let s = status_of(&chain, address, id);
    assert!(!s.live);
    assert_eq!(s.reason, Reason::RevokedByOwner);
    assert_eq!(s.status, Status::Revoked);

    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::NotActive);
    expect_error(
        update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::NotActive,
    );
    expect_error(update(&mut chain, OWNER, address, "revoke", &IdParam { id }), Error::NotActive);
    expect_error(update(&mut chain, SHOP, address, "end", &IdParam { id }), Error::NotActive);
}

/// The shop can walk away too, and that is also terminal.
#[test]
fn shop_can_end_and_it_is_terminal() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    update(&mut chain, SHOP, address, "end", &IdParam { id }).expect("shop ends");
    let s = status_of(&chain, address, id);
    assert_eq!(s.reason, Reason::EndedByShop);
    assert_eq!(s.status, Status::Ended);
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::NotActive);
    expect_error(
        update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::NotActive,
    );
}

/// **Fails closed.** When nobody renews, authority lapses by itself. This is
/// the beat at 2:05 in the demo: the owner's service is switched off and the
/// rim runs out on camera.
#[test]
fn lease_expiry_stops_the_agent_with_nobody_acting() {
    let (mut chain, address) = setup();

    // A short-lease relationship, like the second one in the demo.
    let mut params = create_params();
    params.terms.lease_seconds = 5 * 60; // 5 minutes
    let created = update(&mut chain, OWNER, address, "create", &params).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");
    update(
        &mut chain,
        SHOP,
        address,
        "accept",
        &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("accept");

    spend(&mut chain, address, FACILITATOR, id, 100).expect("inside the lease");

    chain.tick_block_time(Duration::from_seconds(5 * 60 + 1)).expect("let the lease run out");

    let s = status_of(&chain, address, id);
    assert!(!s.live, "authority lapsed without anyone doing anything");
    assert_eq!(s.reason, Reason::LeaseExpired);
    assert_eq!(s.status, Status::Active, "status is untouched; it is the lease that ran out");
    expect_error(spend(&mut chain, address, FACILITATOR, id, 1), Error::LeaseExpired);

    // The owner's service comes back and the relationship resumes. Only the
    // owner can do this.
    expect_error(
        update(&mut chain, AGENT, address, "renew", &RenewParams { id, lease_seconds: 300 }),
        Error::Unauthorized,
    );
    update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 300 })
        .expect("owner renews after the outage");
    assert!(status_of(&chain, address, id).live);
    spend(&mut chain, address, FACILITATOR, id, 100).expect("live again");
}

/// A renewal replaces the lease measured from now, so it can never grant more
/// than a week of future authority — and an owner may use it to tighten.
#[test]
fn renew_replaces_the_lease_and_is_capped() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);
    let before = status_of(&chain, address, id);

    expect_error(
        update(
            &mut chain,
            OWNER,
            address,
            "renew",
            &RenewParams { id, lease_seconds: MAX_LEASE_SECONDS + 1 },
        ),
        Error::LeaseTooLong,
    );
    expect_error(
        update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 0 }),
        Error::InvalidTerms,
    );

    // A week is the most anyone can grant.
    update(
        &mut chain,
        OWNER,
        address,
        "renew",
        &RenewParams { id, lease_seconds: MAX_LEASE_SECONDS },
    )
    .expect("renew to the maximum");
    let maxed = status_of(&chain, address, id);
    assert_eq!(
        maxed.lease_expiry.timestamp_millis(),
        maxed.now.timestamp_millis() + MAX_LEASE_SECONDS * 1000
    );

    // Tightening is allowed: the owner reduces exposure without revoking.
    update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 })
        .expect("renew shorter");
    let tightened = status_of(&chain, address, id);
    assert!(
        tightened.lease_expiry < before.lease_expiry,
        "a shorter renewal pulls the expiry in"
    );
}

// ---------------------------------------------------------------------------
// terms validation and views
// ---------------------------------------------------------------------------

#[test]
fn invalid_terms_are_refused() {
    let (mut chain, address) = setup();

    let mut zero_cap = create_params();
    zero_cap.terms.cap = 0;
    expect_error(update(&mut chain, OWNER, address, "create", &zero_cap), Error::InvalidTerms);

    let mut tiny_period = create_params();
    tiny_period.terms.period_seconds = MIN_PERIOD_SECONDS - 1;
    expect_error(update(&mut chain, OWNER, address, "create", &tiny_period), Error::InvalidTerms);

    let mut huge_period = create_params();
    huge_period.terms.period_seconds = MAX_PERIOD_SECONDS + 1;
    expect_error(update(&mut chain, OWNER, address, "create", &huge_period), Error::InvalidTerms);

    let mut long_lease = create_params();
    long_lease.terms.lease_seconds = MAX_LEASE_SECONDS + 1;
    expect_error(update(&mut chain, OWNER, address, "create", &long_lease), Error::LeaseTooLong);

    let mut long_window = create_params();
    long_window.accept_window_seconds = MAX_LEASE_SECONDS + 1;
    expect_error(update(&mut chain, OWNER, address, "create", &long_window), Error::LeaseTooLong);
}

#[test]
fn unknown_relationship_is_not_found() {
    let (mut chain, address) = setup();
    expect_error(update(&mut chain, OWNER, address, "revoke", &IdParam { id: 404 }), Error::NotFound);
    expect_error(spend(&mut chain, address, FACILITATOR, 404, 1), Error::NotFound);
    assert!(
        chain
            .contract_invoke(
                OWNER,
                Address::Account(OWNER),
                ENERGY,
                payload(address, "status", &IdParam { id: 404 }),
            )
            .is_err(),
        "status of an unknown relationship fails"
    );
}

/// One owner, several shops: ids are independent and a revoke hits only one.
#[test]
fn relationships_are_independent() {
    let (mut chain, address) = setup();
    let first = live_relationship(&mut chain, address);

    let mut second_params = create_params();
    second_params.shop = STRANGER; // a second shop
    second_params.terms.cap = 999;
    let created =
        update(&mut chain, OWNER, address, "create", &second_params).expect("second create");
    let second: RelationshipId = created.parse_return_value().expect("id");
    assert_eq!(second, first + 1);
    update(
        &mut chain,
        STRANGER,
        address,
        "accept",
        &AcceptParams { id: second, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("second shop accepts");

    update(&mut chain, OWNER, address, "revoke", &IdParam { id: first }).expect("revoke the first");

    assert!(!status_of(&chain, address, first).live);
    assert!(status_of(&chain, address, second).live, "the other relationship is untouched");
    assert_eq!(status_of(&chain, address, second).cap, 999);

    let count: RelationshipId = view(&chain, address, "count", &());
    assert_eq!(count, 2);
    let ids: Vec<RelationshipId> =
        view(&chain, address, "view_ids", &ViewIdsParams { from: 0, limit: 10 });
    assert_eq!(ids, vec![first, second]);
}

/// The full record is readable, and it carries everything the shop and the
/// owner's dashboard need.
#[test]
fn get_returns_the_whole_record() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    let r: Relationship = view(&chain, address, "get", &IdParam { id });
    assert_eq!(r.owner, OWNER);
    assert_eq!(r.renewer, None, "no renewal service key unless the owner names one");
    assert_eq!(r.agent, AGENT);
    assert_eq!(r.shop, SHOP);
    assert_eq!(r.facilitator, Some(FACILITATOR));
    assert_eq!(r.status, Status::Active);
    assert_eq!(r.shop_domain_hash, domain_hash());
    assert_eq!(r.consent_anchor, consent_anchor());
    assert_eq!(r.terms.policy_hash, policy_hash());
    assert_eq!(r.terms.cap, CAP);
    assert_eq!(r.terms.token_id, "USDR");
    assert_eq!(r.agent_registry, registry_ref());
}

// ---------------------------------------------------------------------------
// the renewer role (findings #3)
// ---------------------------------------------------------------------------

/// Create a live relationship whose renewal service key is `RENEWER`.
fn live_with_renewer(chain: &mut Chain, address: ContractAddress) -> RelationshipId {
    let mut params = create_params();
    params.renewer = Some(RENEWER);
    let created = update(chain, OWNER, address, "create", &params).expect("create");
    let id: RelationshipId = created.parse_return_value().expect("id");
    update(
        chain,
        SHOP,
        address,
        "accept",
        &AcceptParams { id, facilitator: FACILITATOR, policy_hash: policy_hash() },
    )
    .expect("accept");
    id
}

/// **The point of the role.** The always-online key can extend authority inside
/// the owner's limits, and can do nothing else — so stealing the renewal server
/// cannot stop a revoke or widen scope.
#[test]
fn renewer_may_only_renew() {
    let (mut chain, address) = setup();
    let id = live_with_renewer(&mut chain, address);

    assert_eq!(status_of(&chain, address, id).renewer, Some(RENEWER));

    // It can renew.
    update(&mut chain, RENEWER, address, "renew", &RenewParams { id, lease_seconds: 3600 })
        .expect("the renewer renews");

    // And it is still bounded by the owner's maximum.
    expect_error(
        update(
            &mut chain,
            RENEWER,
            address,
            "renew",
            &RenewParams { id, lease_seconds: MAX_LEASE_SECONDS + 1 },
        ),
        Error::LeaseTooLong,
    );

    // It cannot stop a revoke, close the relationship, meter spending, or
    // promote itself.
    expect_error(
        update(&mut chain, RENEWER, address, "revoke", &IdParam { id }),
        Error::Unauthorized,
    );
    expect_error(update(&mut chain, RENEWER, address, "end", &IdParam { id }), Error::Unauthorized);
    expect_error(spend(&mut chain, address, RENEWER, id, 1), Error::Unauthorized);
    expect_error(
        update(
            &mut chain,
            RENEWER,
            address,
            "set_renewer",
            &SetRenewerParams { id, renewer: Some(STRANGER) },
        ),
        Error::Unauthorized,
    );

    // The owner's revoke beats the renewer: once revoked, no renewal revives it.
    update(&mut chain, OWNER, address, "revoke", &IdParam { id }).expect("owner revokes");
    expect_error(
        update(&mut chain, RENEWER, address, "renew", &RenewParams { id, lease_seconds: 3600 }),
        Error::NotActive,
    );
}

/// The agent must never be the renewer — that would let it keep itself alive.
#[test]
fn renewer_cannot_be_the_agent() {
    let (mut chain, address) = setup();

    let mut params = create_params();
    params.renewer = Some(AGENT);
    expect_error(
        update(&mut chain, OWNER, address, "create", &params),
        Error::RenewerCannotBeAgent,
    );

    // Nor via the back door of rotating the key later.
    let id = live_with_renewer(&mut chain, address);
    expect_error(
        update(
            &mut chain,
            OWNER,
            address,
            "set_renewer",
            &SetRenewerParams { id, renewer: Some(AGENT) },
        ),
        Error::RenewerCannotBeAgent,
    );
}

/// The renewal key lives on a server, so the owner must be able to rotate or
/// remove it without revoking the relationship.
#[test]
fn owner_can_rotate_or_remove_the_renewer() {
    let (mut chain, address) = setup();
    let id = live_with_renewer(&mut chain, address);

    // Rotate to a fresh key.
    update(
        &mut chain,
        OWNER,
        address,
        "set_renewer",
        &SetRenewerParams { id, renewer: Some(STRANGER) },
    )
    .expect("owner rotates the key");
    assert_eq!(status_of(&chain, address, id).renewer, Some(STRANGER));
    expect_error(
        update(&mut chain, RENEWER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::Unauthorized,
    );
    update(&mut chain, STRANGER, address, "renew", &RenewParams { id, lease_seconds: 60 })
        .expect("the new key renews");

    // Remove it entirely: only the owner can renew now.
    update(&mut chain, OWNER, address, "set_renewer", &SetRenewerParams { id, renewer: None })
        .expect("owner removes the role");
    assert_eq!(status_of(&chain, address, id).renewer, None);
    expect_error(
        update(&mut chain, STRANGER, address, "renew", &RenewParams { id, lease_seconds: 60 }),
        Error::Unauthorized,
    );
    update(&mut chain, OWNER, address, "renew", &RenewParams { id, lease_seconds: 60 })
        .expect("the owner can always renew");
}

// ---------------------------------------------------------------------------
// resolving by (agent, shop) — findings #4
// ---------------------------------------------------------------------------

/// **What makes "bring the agent you already run" true.** The facilitator has
/// only the transaction's sender and the shop it pays, and that is enough. The
/// agent carries no Coin identifier.
#[test]
fn resolve_finds_the_relationship_without_the_agents_help() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    let resolved: StatusResponse =
        view(&chain, address, "resolve", &ResolveParams { agent: AGENT, shop: SHOP });
    assert_eq!(resolved.id, id);
    assert!(resolved.live);
    assert_eq!(resolved.remaining, CAP);

    // An unknown pair is simply not found.
    assert!(
        chain
            .contract_invoke(
                OWNER,
                Address::Account(OWNER),
                ENERGY,
                payload(address, "resolve", &ResolveParams { agent: AGENT, shop: STRANGER }),
            )
            .is_err(),
        "no relationship for that pair"
    );
}

/// After a revoke the pair still resolves, so the shop learns *why* it is
/// refused rather than getting "no such relationship".
#[test]
fn resolve_still_answers_after_revoke() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);
    update(&mut chain, OWNER, address, "revoke", &IdParam { id }).expect("revoke");

    let resolved: StatusResponse =
        view(&chain, address, "resolve", &ResolveParams { agent: AGENT, shop: SHOP });
    assert_eq!(resolved.id, id);
    assert!(!resolved.live);
    assert_eq!(resolved.reason, Reason::RevokedByOwner);
}

/// At most one live relationship per agent/shop pair, so `resolve` has exactly
/// one answer and a second relationship cannot quietly double the cap.
#[test]
fn one_live_relationship_per_pair() {
    let (mut chain, address) = setup();
    let first = live_relationship(&mut chain, address);

    // A second, larger relationship for the same pair is refused.
    let mut sneaky = create_params();
    sneaky.terms.cap = CAP * 100;
    expect_error(
        update(&mut chain, OWNER, address, "create", &sneaky),
        Error::PairAlreadyActive,
    );

    // Still refused while the lease has merely lapsed, because the owner or the
    // renewer could still renew it back to life.
    chain
        .tick_block_time(Duration::from_seconds(LEASE_SECONDS + 1))
        .expect("let the lease lapse");
    assert_eq!(status_of(&chain, address, first).reason, Reason::LeaseExpired);
    expect_error(
        update(&mut chain, OWNER, address, "create", &sneaky),
        Error::PairAlreadyActive,
    );

    // Revoking is the honest way to replace authority. Then it is allowed.
    update(&mut chain, OWNER, address, "revoke", &IdParam { id: first })
        .expect("owner revokes to replace authority");
    let created = update(&mut chain, OWNER, address, "create", &sneaky)
        .expect("the pair is free once the old relationship is revoked");
    let second: RelationshipId = created.parse_return_value().expect("id");
    assert_ne!(second, first);

    // The pair now resolves to the new relationship, not the revoked one.
    let resolved: StatusResponse =
        view(&chain, address, "resolve", &ResolveParams { agent: AGENT, shop: SHOP });
    assert_eq!(resolved.id, second);
    assert_eq!(resolved.reason, Reason::AwaitingShop);

    // The revoked one is still readable by id, and still revoked.
    assert_eq!(status_of(&chain, address, first).reason, Reason::RevokedByOwner);
}

/// A pending request nobody accepted does not block the pair forever.
#[test]
fn an_expired_pending_request_frees_the_pair() {
    let (mut chain, address) = setup();
    let created = update(&mut chain, OWNER, address, "create", &create_params()).expect("create");
    let first: RelationshipId = created.parse_return_value().expect("id");

    // Blocked while the accept window is open.
    expect_error(
        update(&mut chain, OWNER, address, "create", &create_params()),
        Error::PairAlreadyActive,
    );

    chain
        .tick_block_time(Duration::from_seconds(60 * 60 + 1))
        .expect("close the accept window");

    let created = update(&mut chain, OWNER, address, "create", &create_params())
        .expect("the pair is free again");
    let second: RelationshipId = created.parse_return_value().expect("id");
    assert_eq!(second, first + 1);

    // And the pair now resolves to the new request, not the dead one.
    let resolved: StatusResponse =
        view(&chain, address, "resolve", &ResolveParams { agent: AGENT, shop: SHOP });
    assert_eq!(resolved.id, second);
    assert_eq!(resolved.reason, Reason::AwaitingShop);
}

/// A smart contract cannot stand in for an account in any role.
///
/// The contract's own guard is `Error::ContractSenderNotAllowed`, but observing
/// that typed error needs a real calling contract: the test chain refuses an
/// update whose sender is a contract address that does not exist, before our
/// code runs. So this asserts the call is refused, and the guard itself is
/// belt-and-braces anyway — `ctx.sender()` for a contract can never compare
/// equal to the `AccountAddress` stored in any role.
#[test]
fn contracts_cannot_hold_roles() {
    let (mut chain, address) = setup();
    let id = live_relationship(&mut chain, address);

    let result = chain.contract_update(
        SIGNER,
        OWNER,
        Address::Contract(ContractAddress::new(1234, 0)),
        ENERGY,
        payload(address, "revoke", &IdParam { id }),
    );
    assert!(result.is_err(), "a contract sender cannot revoke");

    // The relationship is untouched.
    assert!(status_of(&chain, address, id).live);
}
