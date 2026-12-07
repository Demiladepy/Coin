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

  // Said in one place, so the dashboard warns before the click and the setup
  // screen explains after it, in the same words.
  const createBlocked =
    store.source === "chain"
      ? "Creating on chain is not wired yet: the relationship commits a consent anchor, and setup has no Verify & Access proof to anchor. Everything above is the real terms document and the real policy."
      : undefined;

  return (
    // The list is a dashboard and wants the window; a single relationship and
    // the setup flow are one column of decisions and read worse stretched.
    <main className={`shell${route.name === "list" ? " shell--wide" : ""}`}>
      <SourceBar store={store} />
      <PendingBar store={store} />
      {route.name === "new" ? (
        <Setup
          ownerAccount={ownerAccount}
          agentAccount={AGENT}
          createBlocked={createBlocked}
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
          source={store.source}
          contractAddress={store.contractAddress}
          contractUrl={store.explorerInstance()}
          viewing={store.viewing}
          createBlocked={createBlocked}
        />
      )}
    </main>
  );
}
