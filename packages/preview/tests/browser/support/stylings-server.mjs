// What the styling switch's Playwright `webServer` runs: the kit delivered
// in two stylings (`tests/browser/stylings-kit`) built into
// `tests/browser/.kit-stylings` and served with this package's own `dev`
// command. A kit and a port of its own, so the interaction tests' server and
// its fixture kit are left as they are. The port is
// PREVIEW_E2E_STYLINGS_PORT, default 6212. PREVIEW_E2E_STYLINGS_KIT moves
// the built kit, relative to this package, such as under a scoped
// package's directory (`tests/browser/.kit-stylings-scoped/@acme/kit`).
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { packageRoot, prepareFixtureKit, previewCli } from "./fixture-kit.mjs";

const port = process.env.PREVIEW_E2E_STYLINGS_PORT ?? "6212";
const kitRoot = resolve(
  packageRoot,
  process.env.PREVIEW_E2E_STYLINGS_KIT ?? "tests/browser/.kit-stylings",
);

prepareFixtureKit(kitRoot, {
  source: resolve(packageRoot, "tests/browser/stylings-kit"),
});

const server = spawn(
  process.execPath,
  [previewCli, "--kit", kitRoot, "dev", "--port", port],
  {
    stdio: "inherit",
  },
);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.kill(signal));
}
server.on("exit", (code) => process.exit(code ?? 0));
