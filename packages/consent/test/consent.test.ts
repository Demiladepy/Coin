import { describe, expect, it } from "vitest";
import {
  ANCHOR_LABEL,
  anchorBytes,
  anchorText,
  CONSENT_MESSAGES,
  CcdScanReader,
  ConsentError,
  checkConsent,
  explorerTransactionUrl,
  hashConsent,
  isRecordHash,
  readAnchorText,
  readTransaction,
  recordHash,
  recordHashOfAnchor,
  verificationRecord,
  type AnchorTransaction,
  type ChainReader,
  type ConsentDocument,
  type ConsentRefusal,
} from "../src/index.js";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const VERIFIER = "3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8";
const TX = "f05c49d701a8a9358d4f83df59f2168bdf6d29f13b232e6c185889be769acd4e";

const record = verificationRecord({
  session: "sess-01HQ",
  subject: OWNER,
  verifier: VERIFIER,
  network: "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  statements: ["age:over_18", "residence:eu"],
  provedAt: "2026-12-01T11:58:00.000Z",
});

function consent(over: Partial<ConsentDocument> = {}): ConsentDocument {
  return {
    version: 1,
    statement: "EUR 60 a month at vinoteca.example, groceries and wine only.",
    owner: OWNER,
    agent: AGENT,
    shop: SHOP,
    policyHash: "b".repeat(64),
    agreedAt: "2026-12-01T12:00:00.000Z",
    verification: { anchor: TX, recordHash: recordHash(record), verifier: VERIFIER },
    ...over,
  };
}

function anchorTx(over: Partial<AnchorTransaction> = {}): AnchorTransaction {
  return {
    hash: TX,
    sender: VERIFIER,
    finalized: true,
    succeeded: true,
    kind: "REGISTER_DATA",
    dataHex: Buffer.from(anchorBytes(recordHash(record))).toString("hex"),
    at: "2026-12-01T11:59:00.000Z",
    ...over,
  };
}

function reader(tx: AnchorTransaction | null | "throw"): ChainReader {
  return {
    async transaction() {
      if (tx === "throw") throw new Error("offline");
      return tx;
    },
  };
}

async function check(
  over: { consent?: ConsentDocument; tx?: AnchorTransaction | null | "throw"; anchored?: string } = {},
): Promise<ConsentRefusal | null> {
  const doc = over.consent ?? consent();
  return checkConsent({
    consent: doc,
    record,
    anchoredConsentHash: over.anchored ?? hashConsent(doc),
    reader: reader(over.tx === undefined ? anchorTx() : over.tx),
  });
}

describe("the verification record carries no person in it", () => {
  it("refuses a statement that carries a value rather than a predicate", () => {
    for (const bad of ["1990-04-02", "age:1990-04-02", "name:Ada Lovelace", "AGE:OVER_18", "age"]) {
      expect(() => verificationRecord({ ...base(), statements: [bad] })).toThrow(ConsentError);
    }
  });

  it("accepts predicate names", () => {
    expect(verificationRecord({ ...base(), statements: ["age:over_18"] }).statements).toEqual([
      "age:over_18",
    ]);
  });

  it("refuses a record where the verifier is the subject", () => {
    expect(() => verificationRecord({ ...base(), verifier: OWNER })).toThrow(
      /nobody verifies themselves/,
    );
  });

  it("refuses a record that proves nothing", () => {
    expect(() => verificationRecord({ ...base(), statements: [] })).toThrow(ConsentError);
  });

  it("sorts and deduplicates, so the same facts hash the same", () => {
    const a = verificationRecord({ ...base(), statements: ["residence:eu", "age:over_18"] });
    const b = verificationRecord({ ...base(), statements: ["age:over_18", "residence:eu", "age:over_18"] });
    expect(recordHash(a)).toBe(recordHash(b));
  });

  it("hashes to 32 bytes of hex, and changes when any fact does", () => {
    expect(isRecordHash(recordHash(record))).toBe(true);
    const other = verificationRecord({ ...base(), statements: ["age:over_21"] });
    expect(recordHash(other)).not.toBe(recordHash(record));
  });

  function base() {
    return {
      session: "sess-01HQ",
      subject: OWNER,
      verifier: VERIFIER,
      network: "ccd:4221332d34e1694168c2a0c0b3fd0f27",
      statements: ["age:over_18"],
      provedAt: "2026-12-01T11:58:00.000Z",
    };
  }
});

describe("the anchor's bytes", () => {
  const hash = recordHash(record);

  it("is a label and a hash, legible in a block explorer", () => {
    expect(anchorText(hash)).toBe(`${ANCHOR_LABEL}:${hash}`);
    expect(anchorText(hash)).toHaveLength(75);
  });

  it("round-trips through CBOR", () => {
    const hex = Buffer.from(anchorBytes(hash)).toString("hex");
    expect(readAnchorText(hex)).toBe(anchorText(hash));
    expect(recordHashOfAnchor(hex)).toBe(hash);
  });

  it("stays inside a RegisterData payload", () => {
    expect(anchorBytes(hash).length).toBeLessThanOrEqual(256);
  });

  it("refuses to anchor something that is not a hash", () => {
    expect(() => anchorText("nope")).toThrow();
    expect(() => anchorText(hash.toUpperCase())).toThrow();
  });

  it("reads a real anchor written to Concordium mainnet in 2021", () => {
    // Transaction f05c49d7… — a genuine REGISTER_DATA carrying `label:sha256`
    // as CBOR text. Coin follows the convention already on the chain rather
    // than inventing a container; this is the proof that it is the same shape.
    const real =
      "784747502d3030313a63353962333936663839393935393736306461353134366463363764636439643235353136343537666634643030353566623064663733356538313235613463";
    expect(readAnchorText(real)).toBe(
      "GP-001:c59b396f899959760da5146dc67dcd9d25516457ff4d0055fb0df735e8125a4c",
    );
    // Not ours, so it names no Coin record.
    expect(recordHashOfAnchor(real)).toBeNull();
  });

  it("reads bare UTF-8 too, since the chain does not require CBOR", () => {
    const hex = Buffer.from(anchorText(hash), "utf8").toString("hex");
    expect(recordHashOfAnchor(hex)).toBe(hash);
  });

  it("refuses data whose length byte disagrees with the bytes present", () => {
    // CBOR says 71 characters follow; four do.
    expect(readAnchorText("7847deadbeef")).toBeNull();
  });

  it("refuses data that is not hex, is empty, or is not valid UTF-8", () => {
    expect(readAnchorText("zz")).toBeNull();
    expect(readAnchorText("")).toBeNull();
    expect(readAnchorText("ff")).toBeNull();
  });

  it("refuses an anchor naming something that is not a record hash", () => {
    const hex = Buffer.from(`${ANCHOR_LABEL}:nope`, "utf8").toString("hex");
    expect(recordHashOfAnchor(hex)).toBeNull();
  });
});

describe("walking from the relationship to the identity event", () => {
  it("holds when every link holds", async () => {
    expect(await check()).toBeNull();
  });

  it("refuses a consent document the contract never anchored", async () => {
    expect(await check({ anchored: "c".repeat(64) })).toBe("consent_mismatch");
  });

  it("refuses a consent that names no identity proof", async () => {
    const doc = consent();
    const { verification: _dropped, ...bare } = doc;
    expect(await check({ consent: bare as ConsentDocument })).toBe("no_verification");
  });

  it("refuses a proof about somebody else", async () => {
    expect(await check({ consent: consent({ owner: AGENT }) })).toBe("wrong_subject");
  });

  it("refuses when the consent and the record disagree about the verifier", async () => {
    const doc = consent({ verification: { anchor: TX, recordHash: recordHash(record), verifier: SHOP } });
    expect(await check({ consent: doc })).toBe("wrong_verifier");
  });

  it("refuses a record that is not the one the consent names", async () => {
    const doc = consent({ verification: { anchor: TX, recordHash: "d".repeat(64), verifier: VERIFIER } });
    expect(await check({ consent: doc })).toBe("record_mismatch");
  });

  it("does not touch the chain before the document and record check out", async () => {
    let asked = 0;
    const counting: ChainReader = {
      async transaction() {
        asked += 1;
        return anchorTx();
      },
    };
    await checkConsent({
      consent: consent(),
      record,
      anchoredConsentHash: "c".repeat(64),
      reader: counting,
    });
    expect(asked).toBe(0);
  });

  it("refuses an anchor the chain has never heard of", async () => {
    expect(await check({ tx: null })).toBe("anchor_missing");
  });

  it("reports a chain it could not read as unreachable, not as a missing anchor", async () => {
    expect(await check({ tx: "throw" })).toBe("unreachable");
  });

  it("refuses an anchor that is not yet finalised", async () => {
    expect(await check({ tx: anchorTx({ finalized: false }) })).toBe("anchor_unfinalised");
  });

  it("refuses an anchor whose transaction failed", async () => {
    expect(await check({ tx: anchorTx({ succeeded: false }) })).toBe("anchor_failed");
  });

  it("refuses a transaction that did not register data", async () => {
    expect(await check({ tx: anchorTx({ kind: "TRANSFER" }) })).toBe("anchor_wrong_kind");
  });

  it("refuses an anchor written by anyone but the verifier", async () => {
    expect(await check({ tx: anchorTx({ sender: OWNER }) })).toBe("anchor_wrong_sender");
    expect(await check({ tx: anchorTx({ sender: null }) })).toBe("anchor_wrong_sender");
  });

  it("refuses an anchor whose data is not one of ours", async () => {
    expect(await check({ tx: anchorTx({ dataHex: null }) })).toBe("anchor_unreadable");
    expect(await check({ tx: anchorTx({ dataHex: "deadbeef" }) })).toBe("anchor_unreadable");
  });

  it("refuses an anchor that names a different record", async () => {
    const other = Buffer.from(anchorBytes("e".repeat(64))).toString("hex");
    expect(await check({ tx: anchorTx({ dataHex: other }) })).toBe("anchor_names_another_record");
  });

  it("refuses a proof anchored after the consent it supposedly backs", async () => {
    // The one check that catches a consent assembled later out of genuine
    // parts. Each piece verifies; the order does not.
    expect(await check({ tx: anchorTx({ at: "2026-12-01T12:00:01.000Z" }) })).toBe(
      "anchored_after_consent",
    );
  });

  it("does not fail a consent because the chain did not say when", async () => {
    expect(await check({ tx: anchorTx({ at: null }) })).toBeNull();
  });

  it("has a message for every refusal", () => {
    const all: readonly ConsentRefusal[] = [
      "consent_mismatch", "no_verification", "wrong_subject", "wrong_verifier",
      "record_mismatch", "anchor_missing", "anchor_unfinalised", "anchor_failed",
      "anchor_wrong_kind", "anchor_wrong_sender", "anchor_unreadable",
      "anchor_names_another_record", "anchored_after_consent", "unreachable",
    ];
    for (const reason of all) expect(CONSENT_MESSAGES[reason]).toBeTypeOf("string");
  });
});

describe("reading a transaction out of CCDScan", () => {
  /** The real answer shape, captured from the mainnet endpoint. */
  const live = {
    data: {
      transactionByTransactionHash: {
        transactionHash: TX,
        senderAccountAddress: { asString: "3Bd2m1js7XQgt2cqsH27E43JXmCRDdzbWWtGjC3QtUVFRg83ya" },
        block: { blockSlotTime: "2021-09-20T08:19:51.250+00:00", finalized: true },
        transactionType: { accountTransactionType: "REGISTER_DATA" },
        result: {
          __typename: "Success",
          events: { nodes: [{ __typename: "DataRegistered", dataAsHex: "7847474..." }] },
        },
      },
    },
  };

  it("reads the fields the check needs", () => {
    expect(readTransaction(live)).toEqual({
      hash: TX,
      sender: "3Bd2m1js7XQgt2cqsH27E43JXmCRDdzbWWtGjC3QtUVFRg83ya",
      finalized: true,
      succeeded: true,
      kind: "REGISTER_DATA",
      dataHex: "7847474...",
      at: "2021-09-20T08:19:51.250+00:00",
    });
  });

  it("returns null for a transaction the chain does not have", () => {
    expect(readTransaction({ data: { transactionByTransactionHash: null } })).toBeNull();
  });

  it("throws rather than reporting a broken explorer as a missing anchor", () => {
    expect(() => readTransaction({ errors: [{ message: "boom" }] })).toThrow();
    expect(() => readTransaction({})).toThrow();
    expect(() => readTransaction("nope")).toThrow();
  });

  it("skips events that are not data registrations", () => {
    const mixed = structuredClone(live);
    mixed.data.transactionByTransactionHash.result.events.nodes = [
      { __typename: "Transferred", dataAsHex: "00" },
      { __typename: "DataRegistered", dataAsHex: "abcd" },
    ];
    expect(readTransaction(mixed)?.dataHex).toBe("abcd");
  });

  it("refuses a transaction hash that is not 32 bytes of hex, without asking", async () => {
    let asked = false;
    const fake = (async () => {
      asked = true;
      return new Response("{}");
    }) as unknown as typeof fetch;
    const r = new CcdScanReader({ fetch: fake });
    expect(await r.transaction("short")).toBeNull();
    expect(await r.transaction(`${TX}/../x`)).toBeNull();
    expect(asked).toBe(false);
  });

  it("throws when the explorer answers with an error status", async () => {
    const fake = (async () => new Response("", { status: 502 })) as unknown as typeof fetch;
    await expect(new CcdScanReader({ fetch: fake }).transaction(TX)).rejects.toThrow();
  });

  it("links a transaction on the right explorer", () => {
    expect(explorerTransactionUrl(TX, "mainnet")).toContain("https://ccdscan.io/");
    expect(explorerTransactionUrl(TX, "testnet")).toContain("https://testnet.ccdscan.io/");
    expect(explorerTransactionUrl(TX, "mainnet")).toContain(TX);
  });
});
