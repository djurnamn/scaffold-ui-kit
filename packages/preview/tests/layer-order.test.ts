// The layer order the check reads from a theme stylesheet: where each layer
// takes its place, through the stylesheet's imports, and whether Tailwind's
// base comes ahead of a kit's layers.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { baseAheadOf, declaredLayers } from "../src/lib/layer-order";

const kitRoot = mkdtempSync(join(tmpdir(), "preview-layer-order-"));
afterAll(() => rmSync(kitRoot, { recursive: true, force: true }));

const KIT_LAYERS = ["mk.theme", "mk.components", "mk.owned"];

/** Writes the stylesheets, then reads the layers of the first. */
function layersOf(files: Record<string, string>): string[] {
  const directory = mkdtempSync(join(kitRoot, "case-"));
  for (const [path, css] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), css);
  }
  return declaredLayers(join(directory, Object.keys(files)[0]), kitRoot);
}

/** Whether the first stylesheet puts base ahead of the kit's layers. */
const ordered = (files: Record<string, string>) =>
  baseAheadOf(layersOf(files), KIT_LAYERS);

const KIT = "@layer mk.theme, mk.components, mk.owned;\n";
const ORDER =
  "@layer theme, base, mk.theme, mk.components, mk.owned, components, utilities;\n";

describe("the layers a stylesheet declares", () => {
  it("places a kit layer where its parent is: a parent after base orders it, one ahead of base does not", () => {
    expect(
      ordered({
        "theme.css":
          '@layer theme, base, mk, components, utilities;\n@import "tailwindcss";\n',
      }),
    ).toBe(true);
    expect(
      ordered({
        "theme.css":
          '@layer mk, theme, base, components, utilities;\n@import "./kit.css";\n@import "tailwindcss";\n',
        "kit.css": KIT,
      }),
    ).toBe(false);
  });

  it("declares a layer's parents where a statement first names it", () => {
    expect(layersOf({ "theme.css": KIT })).toEqual([
      "mk",
      "mk.theme",
      "mk.components",
      "mk.owned",
    ]);
  });

  it("follows an import through url(), unquoted or quoted, and a bare path naming a kit file", () => {
    for (const statement of [
      "@import url(./order.css);",
      '@import url("./order.css") screen;',
      '@import "order.css";',
    ]) {
      expect(
        ordered({
          "theme.css": `${statement}\n@import "tailwindcss";\n`,
          "order.css": ORDER,
        }),
        statement,
      ).toBe(true);
    }
  });

  it("does not follow a bare path that names no kit file", () => {
    expect(
      layersOf({ "theme.css": '@import "missing.css";\n@layer mk;\n' }),
    ).toEqual(["mk"]);
  });

  it("reads Tailwind's index as declaring its four layers in place, and an import's layer() as declaring that layer", () => {
    expect(
      layersOf({
        "theme.css": '@import "tailwindcss";\n@import "./kit.css";\n',
        "kit.css": KIT,
      }),
    ).toEqual([
      "theme",
      "base",
      "components",
      "utilities",
      "mk",
      "mk.theme",
      "mk.components",
      "mk.owned",
    ]);
    expect(
      ordered({
        "theme.css":
          '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/preflight.css" layer(base);\n@import "./kit.css";\n@import "tailwindcss/utilities.css" layer(utilities);\n',
        "kit.css": KIT,
      }),
    ).toBe(true);
  });

  it("nests an imported stylesheet's layers in the layer its import names", () => {
    expect(
      layersOf({
        "theme.css": `@import "./kit.css" layer(vendor);\n${ORDER}`,
        "kit.css": KIT,
      }).slice(0, 5),
    ).toEqual([
      "vendor",
      "vendor.mk",
      "vendor.mk.theme",
      "vendor.mk.components",
      "vendor.mk.owned",
    ]);
    expect(
      ordered({
        "theme.css": `@import "./kit.css" layer(vendor);\n${ORDER}`,
        "kit.css": KIT,
      }),
    ).toBe(true);
  });

  it("names a layer nested in a block by its full name, so a nested base is not Tailwind's", () => {
    expect(
      layersOf({
        "theme.css":
          "@layer mk.components { @layer base { a { color: red } } }\n",
      }),
    ).toEqual(["mk", "mk.components", "mk.components.base"]);
  });

  it("reads nothing from a string or a comment", () => {
    expect(
      layersOf({
        "theme.css":
          'a::before { content: "@layer theme, base, mk.components;"; }\n/* @layer base; */\n@layer mk.theme;\n',
      }),
    ).toEqual(["mk", "mk.theme"]);
  });

  it("ignores an import after a rule, as browsers do", () => {
    expect(
      layersOf({
        "theme.css": `:root { color: red; }\n@import "./order.css";\n`,
        "order.css": ORDER,
      }),
    ).toEqual([]);
  });

  it("takes a conditional import's condition to hold", () => {
    expect(
      ordered({
        "theme.css":
          '@import "./kit.css" supports(display: grid);\n@layer theme, base, mk.theme, mk.components;\n',
        "kit.css": KIT,
      }),
    ).toBe(false);
  });
});

describe("whether base comes ahead of the kit's layers", () => {
  it("needs base, and at least one of the kit's layers", () => {
    expect(baseAheadOf(["mk", "mk.theme"], KIT_LAYERS)).toBe(false);
    expect(baseAheadOf(["theme", "base"], KIT_LAYERS)).toBe(false);
    expect(baseAheadOf(["base", "mk", "mk.theme"], KIT_LAYERS)).toBe(true);
  });

  it("orders a layer the kit declares alone, with no order", () => {
    expect(baseAheadOf(["theme", "base", "acme"], ["acme"])).toBe(true);
    expect(baseAheadOf(["acme", "theme", "base"], ["acme"])).toBe(false);
  });
});
