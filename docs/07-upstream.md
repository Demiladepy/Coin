# Submitting `coin-authority` to x402

Everything needed to open this upstream is written out below. **I have not
pushed anything, forked anything, or opened anything** — three reasons, and the
third is the one that settles it:

1. It publishes to a public repository under your GitHub account.
2. Upstream requires every commit to be **signed**, and the signing key is
   yours.
3. Upstream's `CONTRIBUTING.md` says, in its own words: *"Do not open a
   non-Draft PR until you have personally verified the generated code.
   AI-generated PRs submitted without human review waste maintainer time and
   erode trust."* A PR I opened on your behalf would be exactly the thing they
   are asking not to receive.

So the steps are yours. The words are written.

## What upstream asks for, and what we had to change to meet it

Read before submitting, because some of it is non-obvious:

| Their rule | Where it bit us |
|---|---|
| Open an **issue first** for a new spec, not a PR | `specs/CONTRIBUTING.md` step 1. The PR comes second. |
| All commits **signed** | `git config commit.gpgsign true`, with your key. |
| No SDK or package names in normative spec text; **no test results** | The spec's reference-implementation section was cut back to a link. The interop evidence moved to the PR description, below. |
| No wire fields a role can **derive** from other fields | `receiptKeyId` and `receiptKey` were removed from the 402 — both derivable from `receiptKid`. The implementation changed with the spec. |
| **Concise**, no filler | The spec lost its editorial asides. The `typ` argument became a separate issue instead of a section. |
| Disclose significant AI usage | Included in the PR description below. Their guide says this is not a mark against a PR; it calibrates review. |
| Docs-only changes skip changelog fragments | Nothing to add for a spec-only PR. |

Two things we are knowingly submitting as discussion points rather than as
settled, both flagged in the PR body: `coin.domain` duplicates the domain in
the JWS `kid`, and `coin.description` is read by a human. Upstream's rules
discourage both. The justifications are in the PR body; if the editors disagree,
both fields can go.

---

## Step 1 — the extension proposal issue

**Title**

```
Extension proposal: coin-authority — standing authority checks for autonomous payers
```

**Body**

```markdown
## Problem

The `exact` scheme answers "is this transaction well-formed and will it
settle?" On Concordium that is nine MUST rules: transaction version, sender
identity, sponsor identity, destination, amount, asset, expiry, sender
signature, payload safety. All nine are properties of the transaction.

None of them asks whether the account sending it is still allowed to send it —
whether a human ever agreed to this spending, whether that agreement has been
withdrawn, whether it has expired, or whether this purchase is within its
scope.

For a payer that is a person, that question is answered by the person being
there. For an autonomous agent, nobody is there, and the only limit is the
balance of the account the agent holds. Revocation today means draining a key
or rotating it.

## Approach

An optional extension by which a resource server declares that it checks
standing authority before accepting a payment, and reports the outcome in a
machine-readable form.

- Resolution is by `(sender, payTo)`. No client change, no echoed identifier —
  a `402` is written before any payment arrives, so the server cannot name a
  payer-specific record in it, and requiring an echo would make conformance a
  property of the client library rather than of the server.
- The check runs in the server's `onBeforeVerify` and again in `onBeforeSettle`,
  because authority can be withdrawn inside that window.
- A fixed set of refusal codes, so third-party SDKs emit the same ones.
- Composes with `offer-receipt` and `auth-hints` rather than duplicating them.

## Why existing extensions don't suffice

- `payment_identifier` is about idempotent retries and requires the client to
  echo an identifier.
- `auth-hints` identifies a payer on routes carrying no payment; it does not
  say whether that payer is permitted to spend.
- `offer-receipt` proves what was offered and what was delivered. It does not
  say under what authority. This proposal composes with it and adds the
  authority facts inside the same signature.

A reference implementation exists for Concordium, with a deployed contract and
a working resource server. Spec draft ready to submit as a PR if the idea is
welcome.
```

---

## Step 2 — the `typ` issue

Separate on purpose. Mixing "please take my extension" with "please change
yours" lowers the odds of either landing, and this one stands on its own merits
whatever happens to `coin-authority`.

**Title**

```
offer-receipt: JWS branch has no domain separation between offers and receipts
```

**Body**

```markdown
§3.2 gives EIP-712 signatures a domain whose `name` is `"x402 offer"` or
`"x402 receipt"`, so a signature over an offer cannot be read as a signature
over a receipt. The spec is explicit that this is intentional.

§3.3 requires only `alg` and `kid` in the JWS protected header. A signed offer
and a signed receipt are therefore both a bare `{alg, kid}` header over a JSON
object, with nothing in the signed data saying which one it is.

The practical gap is narrow today: the required field sets differ (`scheme`,
`asset`, `payTo`, `amount` against `payer`, `issuedAt`), so a verifier that
checks required fields after verifying will usually reject a swapped document.
But that is a defence that falls out of the field lists rather than one the
specification provides, and it weakens as either payload gains optional fields.

## Suggested fix

One line in §3.3: require `typ` in the protected header, with values
`application/x402-offer+json` and `application/x402-receipt+json`.

- Registered JOSE header parameter, inside the protected header and therefore
  inside the signature.
- Costs a verifier one string comparison before it parses anything.
- Gives the JWS branch the separation the EIP-712 branch already has.
- A verifier that ignores `typ` is unaffected. I have confirmed this by
  verifying `typ`-bearing artifacts with the current
  `verifyOfferSignatureJWS` / `verifyReceiptSignatureJWS` — they pass.

It is not backward-compatible for a verifier that *requires* `typ` reading
older artifacts, so it needs the usual treatment for a new MUST. §1 marks wire
shape and field placement as unstable while behavioural requirements are
stable, which suggests this is a reasonable moment to add it, but that is the
editors' call.

Happy to open the PR if you want it.
```

---

## Step 3 — the spec PR

Only after the issue in step 1 gets a reply. Upstream's process is explicit
that the discussion comes first, and a spec PR that arrives cold is a spec PR
that sits.

### Commands

```powershell
gh repo fork x402-foundation/x402 --clone --remote=false
```

```powershell
cd x402; git checkout -b feature/coin-authority-extension
```

Then copy the spec in, commit it signed, and push:

```powershell
Copy-Item C:\Users\User\Desktop\coin\specs\extensions\coin-authority.md specs\extensions\coin-authority.md
```

```powershell
git add specs/extensions/coin-authority.md; git commit -S -m "docs: add coin-authority extension spec"
```

```powershell
git push -u origin feature/coin-authority-extension
```

### PR title

```
docs: add coin-authority extension spec
```

### PR body

```markdown
Adds `specs/extensions/coin-authority.md`. Spec only — no SDK changes.

Follows the proposal in #ISSUE.

## What it specifies

An optional extension by which a resource server declares that it checks
whether a payer is authorised to be spending at all, and reports the outcome.
Resolution is by `(sender, payTo)` with no client change. The check runs before
verify and again before settle, because authority can be withdrawn inside that
window. Refusal codes are enumerated so third-party SDKs emit the same ones.

## How it composes with `offer-receipt`

This is the part worth reviewing closely, because an earlier draft got it
wrong.

That draft defined its own signed-receipt envelope. `offer-receipt` already
specifies one, and ships an implementation. Defining a second was a mistake and
it has been removed: the extension now uses `offer-receipt`'s envelope, payload
fields and JWS branch unchanged, and puts the authority-specific fields
(`relationshipId`, `remaining`, `cap`, `periodEnd`, `policyHash`, `recordTx`,
`offerDigest`) in a single `coin` member of the signed payload.

A verifier implementing only `offer-receipt` reads the top-level fields,
verifies the signature over the whole payload, and ignores a member it does not
recognise. Nothing is signed twice; nothing load-bearing sits outside the
signature.

Verified against the current `@x402/extensions/offer-receipt` rather than
against my own verifier:

- `canonicalize` produces byte-identical output to my implementation's for the
  same payload, `coin` member included.
- `verifyOfferSignatureJWS` and `verifyReceiptSignatureJWS` accept artifacts my
  implementation signs, and reject them after a one-digit change to the amount.
- `extractOfferPayload` and `extractReceiptPayload` read them with no knowledge
  of this extension.
- `did:web` resolution works end to end over HTTP against a running server
  serving `/.well-known/did.json`.

## Two deviations I would like a view on

**`typ` in the protected header.** The spec requires it
(`application/x402-offer+json`, `application/x402-receipt+json`), because the
JWS branch has no equivalent of the EIP-712 branch's signing-domain separation.
Raised separately as #TYP_ISSUE so it can be decided on its own; if you would
rather it were not a MUST here, I will drop it.

**`coin.domain` and `coin.description`.** `authoring-specs` says not to define
fields derivable from others, and not to include human-readable fields.
`coin.domain` duplicates the domain in the `kid`; it is there so that a payload
detached from its JWS header is still self-describing. `coin.description` is the
line a person reads later — the stated purpose of a signed offer in this
extension is that a payer can show what it was offered, and that is the field
carrying it. Both can be removed if you disagree; neither is load-bearing for
the authority check.

## Scope

- No changes to any SDK, scheme, or the core spec.
- Docs-only, so no changelog fragment.
- Reference implementation: https://github.com/Demiladepy/Coin

## AI assistance

Most of this document was drafted with Claude Code, which your contributing
guide asks contributors to disclose. I have read it end to end, checked every
cross-reference resolves, checked the CAIP-2 network identifiers against
`scheme_exact_concordium.md`, and run the interoperability checks above myself.
```

---

## If you would rather not submit it at all

The spec is useful to this project whether or not it goes upstream: it is the
document that forced the implementation to be precise, and it is what a judge
reads to see that the tenth rule is a protocol-shaped idea rather than a feature
of one app. Nothing downstream depends on it being merged.
