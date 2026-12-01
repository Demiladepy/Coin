# Secrets

The submission requires a **public repo**. Treat that as the default assumption
for everything in this tree.

## Rules

1. Secrets live in `.env`, which `.gitignore` already covers (`.env`, `.env.*`,
   with `!.env.example`). `.env.example` holds names and comments, never values.
2. Before the first push, turn on **GitHub secret scanning** and **push
   protection** (Settings → Code security). Push protection is the one that
   actually stops a leak, because it blocks the push rather than emailing you
   afterwards.
3. A key that has appeared in a chat window, a screenshot, a shared terminal, a
   recorded demo or any commit is **burned**. Rotate it; do not try to scrub it.
   `git filter-repo` does not help once something has been pushed, and the
   hackathon video is itself a publishing channel — check the terminal panes in
   every take before uploading.
4. Never print a key in a log line, an error message or an HTTP response. The
   shop returns refusal *reasons*, never configuration.

## What each secret is for

| name | what it unlocks | which batch |
|---|---|---|
| `COIN_FACILITATOR_API_KEY` | Concordium's hosted x402 facilitator | Batch 0, then Batch 2 |
| `WINE_SHOP_TOKEN_SECRET` | HMAC for the short-lived action tokens on non-payment routes | Batch 2 |
| `COIN_SPEND_RECORDER_KEY_FILE` | the account that pays for `record_spend` | Batch 2 |

If you are unsure which of these a key you were handed actually is, ask before
wiring it: it changes which batch it belongs to, and a facilitator key is not
interchangeable with a chain key.

## Checklist before the first commit

- [ ] `.env` exists locally and is **not** tracked (`git status` shows nothing)
- [ ] `git grep -nE "[0-9a-f]{64}"` returns only test fixtures and public checksums
- [ ] secret scanning **and** push protection enabled on the GitHub repo
- [ ] the facilitator key rotated if it was ever pasted anywhere
