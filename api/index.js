// The wine shop, as a Vercel serverless function.
//
// The same Express app the local dev server runs — `createDevApp` exists
// precisely so that nothing about the shop changes between a long-running
// process and a function. Only who calls `listen`.
//
// Dev mode is deliberate here and the shop says so on every page: the policy,
// the terms hash, the registry read and every refusal are real; the
// relationship is a variable. The *real* relationship is on chain at 13270,0
// and the dashboard at /owner reads it. Conflating the two would be the exact
// dishonesty this project exists to argue against.
import { createDevApp } from "../apps/wine-shop/dist/dev.js";

const app = createDevApp();
export default app;
