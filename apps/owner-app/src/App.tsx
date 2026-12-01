import { useState } from "react";
import { useStore } from "./data/store.js";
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

  const open = route.name === "one"
    ? store.relationships.find((r) => r.status.id === route.id)
    : undefined;

  return (
    <main className="shell">
      {route.name === "new" ? (
        <Setup
          ownerAccount={OWNER}
          agentAccount={AGENT}
          onCancel={() => setRoute({ name: "list" })}
          onCreate={(draft) => {
            const id = store.create(draft);
            setRoute({ name: "one", id });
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
