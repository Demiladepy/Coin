import { useState } from "react";
import { PendingBar, SourceBar } from "./components/SourceBar.js";
import { type Relationship, useStore } from "./data/index.js";
import { Dashboard } from "./screens/Dashboard.js";
import { RelationshipScreen } from "./screens/RelationshipScreen.js";
import { Setup } from "./screens/Setup.js";
import "./app.css";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";

type Route = { name: "list" } | { name: "one"; id: bigint } | { name: "new" };

export function App() {
  const store = useStore();
  const [route, setRoute] = useState<Route>({ name: "list" });

  const open: Relationship | undefined =
    route.name === "one"
      ? store.relationships.find((r) => r.status.id === route.id)
      : undefined;

  // On chain the owner is whoever's wallet is connected. Falling back to the
  // demo constant would put someone else's account on a consent document.
  const ownerAccount = store.wallet.kind === "connected" ? store.wallet.account : OWNER;

  return (
    <main className="shell">
      <SourceBar store={store} />
      <PendingBar store={store} />
      {route.name === "new" ? (
        <Setup
          ownerAccount={ownerAccount}
          agentAccount={AGENT}
          createBlocked={
            store.source === "chain"
              ? "Creating on chain is not wired yet: the relationship commits a consent anchor, and setup has no Verify & Access proof to anchor. Everything above is the real terms document and the real policy."
              : undefined
          }
          onCancel={() => setRoute({ name: "list" })}
          onCreate={(draft) => {
            const id = store.create(draft);
            // `null` means this source cannot create one — on chain, because
            // setup has no consent anchor to commit yet. Stay on the list
            // rather than navigate to a relationship that does not exist.
            setRoute(id === null ? { name: "list" } : { name: "one", id });
          }}
        />
      ) : open !== undefined ? (
        <RelationshipScreen
          relationship={open}
          now={store.now}
          onBack={() => setRoute({ name: "list" })}
          onRevoke={store.revoke}
          onRenew={store.renew}
        />
      ) : (
        <Dashboard
          relationships={store.relationships}
          now={store.now}
          onOpen={(id) => setRoute({ name: "one", id })}
          onNew={() => setRoute({ name: "new" })}
        />
      )}
    </main>
  );
}
