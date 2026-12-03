import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryLedger, Renewer, readStanding } from "@coin/renewer";
import { afterAll, describe, expect, it } from "vitest";
import { ConfigError, readConfig, readGrpc, readStandings } from "../src/config.js";
import { DEV_RENEWER, devWorld } from "../src/dev.js";
import { FileLedger } from "../src/ledger.js";
import { renderTick, tickPayload } from "../src/report.js";

const scratch = mkdtempSync(join(tmpdir(), "coin-service-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const ENV = {
  COIN_NETWORK: "testnet",
  COIN_CONTRACT: "9001,0",
  CONCORDIUM_GRPC: "grpc.testnet.concordium.com:20000",
  COIN_RENEWER_ACCOUNT: DEV_RENEWER,
  COIN_RENEWER_KEY: "C:/keys/renewer.json",
  COIN_RENEWER_STANDINGS: "C:/keys/standings.json",
} as const;

describe("readConfig", () => {
  it("reads a complete environment", () => {
    const config = readConfig(ENV);
    expect(config.network).toBe("testnet");
    expect(config.grpcHost).toBe("grpc.testnet.concordium.com");
    expect(config.grpcPort).toBe(20_000);
    expect(config.intervalSeconds).toBe(300);
    expect(config.fuelFloorMicroCcd).toBe(2_000_000n);
    expect(config.ledgerPath).toBe("C:/keys/standings.json.ledger.json");
  });

  it("will not guess the network", () => {
    expect(() => readConfig({ ...ENV, COIN_NETWORK: undefined })).toThrow(/is not set/);
    expect(() => readConfig({ ...ENV, COIN_NETWORK: "devnet" })).toThrow(/testnet/);
  });

  it("names every missing setting rather than starting without it", () => {
    for (const key of ["COIN_CONTRACT", "COIN_RENEWER_ACCOUNT", "COIN_RENEWER_KEY", "COIN_RENEWER_STANDINGS"]) {
      expect(() => readConfig({ ...ENV, [key]: undefined })).toThrow(new RegExp(key));
    }
  });

  it("refuses a contract address that is not an address", () => {
    expect(() => readConfig({ ...ENV, COIN_CONTRACT: "9001" })).toThrow(/9001,0/);
  });

  it("refuses a bare gRPC host, because the port is not guessable", () => {
    expect(() => readGrpc("grpc.testnet.concordium.com")).toThrow(ConfigError);
    expect(() => readGrpc("host:70000")).toThrow(ConfigError);
    expect(readGrpc(" node.example:20000 ")).toEqual({ host: "node.example", port: 20_000 });
  });

  it("floors the interval at 30 seconds", () => {
    expect(() => readConfig({ ...ENV, COIN_RENEWER_INTERVAL_SECONDS: "5" })).toThrow(/30 or more/);
    expect(readConfig({ ...ENV, COIN_RENEWER_INTERVAL_SECONDS: "30" }).intervalSeconds).toBe(30);
  });

  it("reads the fuel floor in CCD and keeps it in microCCD", () => {
    expect(readConfig({ ...ENV, COIN_RENEWER_FUEL_FLOOR_CCD: "0.5" }).fuelFloorMicroCcd).toBe(500_000n);
    expect(() => readConfig({ ...ENV, COIN_RENEWER_FUEL_FLOOR_CCD: "lots" })).toThrow(ConfigError);
  });
});

describe("readStandings", () => {
  const one = { relationshipId: 1, leaseSeconds: 86_400, maxRenewals: 10 };

  it("reads an array or a wrapped object", () => {
    expect(readStandings(JSON.stringify([one]), "f")).toHaveLength(1);
    expect(readStandings(JSON.stringify({ relationships: [one] }), "f")).toHaveLength(1);
  });

  it("refuses an empty file rather than running with nothing to do", () => {
    expect(() => readStandings("[]", "f")).toThrow(/no instructions/);
  });

  it("refuses two instructions for one relationship", () => {
    expect(() => readStandings(JSON.stringify([one, { ...one, leaseSeconds: 3600 }]), "f")).toThrow(
      /two instructions/,
    );
  });

  it("names the entry that is wrong", () => {
    expect(() => readStandings(JSON.stringify([one, { relationshipId: 2 }]), "f")).toThrow(/entry 1/);
  });

  it("refuses an unbounded instruction read from a file", () => {
    expect(() => readStandings(JSON.stringify([{ relationshipId: 1, leaseSeconds: 3600 }]), "f")).toThrow(
      /maxRenewals or until/,
    );
  });

  it("refuses a field of the wrong type without quoting the file back", () => {
    expect(() =>
      readStandings(JSON.stringify([{ ...one, leaseSeconds: "a day" }]), "f"),
    ).toThrow(/must be a positive whole number/);
  });

  it("refuses something that is not JSON, and says where", () => {
    expect(() => readStandings("{", "standings.json")).toThrow(/standings\.json is not valid JSON/);
  });
});

describe("FileLedger", () => {
  it("counts renewals across a restart", () => {
    const path = join(scratch, "a.ledger.json");
    const first = new FileLedger(path);
    first.record(7n, "tx-1", new Date("2026-12-03T12:00:00Z"));
    first.record(7n, "tx-2", new Date("2026-12-03T13:00:00Z"));

    const reopened = new FileLedger(path);
    expect(reopened.renewalsSoFar(7n)).toBe(2);
    expect(reopened.renewalsSoFar(8n)).toBe(0);
    expect(reopened.summary).toEqual([
      { relationshipId: "7", count: 2, lastAt: "2026-12-03T13:00:00.000Z" },
    ]);
  });

  it("is the bound maxRenewals claims to be", async () => {
    const path = join(scratch, "bound.ledger.json");
    const world = devWorld({ ids: [1n], leaseSeconds: 60 * 60 });
    const standing = readStanding({ relationshipId: 1, leaseSeconds: 3600, renewWithinSeconds: 1800, maxRenewals: 1 });

    const before = new Renewer({ deps: world.deps, renewerAccount: DEV_RENEWER, ledger: new FileLedger(path) });
    before.watch(standing);
    world.advance(1800);
    expect((await before.tick()).renewed).toHaveLength(1);

    // A restart. With an in-memory ledger this would hand back the quota.
    const after = new Renewer({ deps: world.deps, renewerAccount: DEV_RENEWER, ledger: new FileLedger(path) });
    after.watch(standing);
    world.advance(1800);
    const second = await after.tick();
    expect(second.renewed).toEqual([]);
    expect(second.decisions[0]?.reason).toBe("quota_spent");
  });

  it("treats a corrupt ledger as an error, never as zero renewals", () => {
    const path = join(scratch, "corrupt.ledger.json");
    writeFileSync(path, "{not json", "utf8");
    expect(() => new FileLedger(path)).toThrow(/fresh quota/);
  });

  it("refuses a ledger with a bad count", () => {
    const path = join(scratch, "bad-count.ledger.json");
    writeFileSync(path, JSON.stringify({ "7": { count: -3 } }), "utf8");
    expect(() => new FileLedger(path)).toThrow(/bad count/);
  });

  it("starts empty when there is no file yet, and writes one on check", () => {
    const path = join(scratch, "fresh.ledger.json");
    const ledger = new FileLedger(path);
    expect(ledger.renewalsSoFar(1n)).toBe(0);
    ledger.check();
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({});
  });
});

describe("renderTick", () => {
  it("prints a tick where nothing happened", async () => {
    const service = new Renewer({ deps: devWorld({ ids: [] }).deps, renewerAccount: DEV_RENEWER });
    const text = renderTick(await service.tick());
    expect(text).toContain("nothing to watch");
  });

  it("prints what it did and why", async () => {
    const world = devWorld({ ids: [1n], leaseSeconds: 3600 });
    const service = new Renewer({
      deps: world.deps,
      renewerAccount: DEV_RENEWER,
      ledger: new InMemoryLedger(),
    });
    service.watch(readStanding({ relationshipId: 1, leaseSeconds: 3600, renewWithinSeconds: 1800, maxRenewals: 2 }));
    world.advance(1800);

    const report = await service.tick();
    const text = renderTick(report);
    expect(text).toContain("RENEW due");
    expect(text).toContain("renewed 1 in dev-1-");

    const payload = tickPayload(report);
    expect(payload["renewed"]).toHaveLength(1);
    // bigints are strings in the payload, so it survives JSON.stringify.
    expect(JSON.stringify(payload)).toContain('"relationshipId":"1"');
  });
});

describe("the dev world", () => {
  it("lets the lease be renewed to a fresh window, not extended past it", async () => {
    const world = devWorld({ ids: [1n], leaseSeconds: 3600 });
    const before = world.leaseExpiryOf(1n);
    world.advance(1800);
    await world.deps.renew(1n, 3600);
    const after = world.leaseExpiryOf(1n);
    // Renewed from now, so 1800s later than before — not 3600s.
    expect(after.getTime() - before.getTime()).toBe(1800 * 1000);
  });

  it("refuses to renew a revoked relationship, like the contract", async () => {
    const world = devWorld({ ids: [1n] });
    world.revoke(1n);
    await expect(world.deps.renew(1n, 3600)).rejects.toThrow(/Revoked/);
  });
});
