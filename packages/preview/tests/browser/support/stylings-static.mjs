// Builds the static preview of the kit delivered in two stylings
// (`tests/browser/stylings-kit`) in a copy of its own,
// `tests/browser/.kit-stylings-static`, apart from the copy the styling
// switch's development server serves, and prints the build's directory.
import { resolve } from "node:path";
import {
  packageRoot,
  prepareFixtureKit,
  previewCli,
  run,
} from "./fixture-kit.mjs";

const kitRoot = resolve(packageRoot, "tests/browser/.kit-stylings-static");
prepareFixtureKit(kitRoot, {
  source: resolve(packageRoot, "tests/browser/stylings-kit"),
});
run(process.execPath, [previewCli, "--kit", kitRoot, "build"], {
  cwd: packageRoot,
});
