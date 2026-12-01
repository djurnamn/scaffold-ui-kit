import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import type { Template } from "@js-template-engine/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommand } from "../src/commands/build";
import { scaffoldKit } from "../src/scaffold";
import {
  cascadeOrderOf,
  composedComponentsOf,
  stylesheetDependenciesOf,
  stylesheetGraphOf,
} from "../src/stylesheet-dependencies";

// Kits are scaffolded inside the package directory, so a template's
// imports resolve through the workspace's node_modules when jiti loads it.
const packageDirectory = join(__dirname, "..");

const component = (
  name: string,
  extra: Record<string, unknown> = {},
): Template =>
  ({
    type: "component",
    name,
    children: [],
    ...extra,
  }) as Template;

describe("composedComponentsOf", () => {
  it("names the kit components a template renders, the html override's too", () => {
    const template = component("Field", {
      children: [
        { type: "element", tag: "Hint" },
        { type: "element", tag: "Select.Root" },
        { type: "element", tag: "div", extensions: { html: { tag: "Icon" } } },
        { type: "element", tag: "span", extensions: { react: { tag: "Box" } } },
        { type: "element", tag: "Unknown" },
        { type: "element", tag: "Hint" },
      ],
    });
    expect(
      composedComponentsOf(
        template,
        new Set(["Field", "Hint", "Select", "Icon", "Box"]),
      ),
    ).toEqual(["Hint", "Select", "Icon"]);
  });
});

describe("stylesheetDependenciesOf", () => {
  const graph = stylesheetGraphOf(
    new Map([
      [
        "Field",
        component("Field", {
          stylesheetDependencies: ["Form"],
          children: [
            { type: "element", tag: "Hint" },
            { type: "element", tag: "Plain" },
          ],
        }),
      ],
      [
        "Hint",
        component("Hint", { children: [{ type: "element", tag: "Icon" }] }),
      ],
      [
        "Plain",
        component("Plain", { children: [{ type: "element", tag: "Icon" }] }),
      ],
      ["Icon", component("Icon")],
      ["Form", component("Form")],
      [
        "Table",
        component("Table", { children: [{ type: "element", tag: "TableTd" }] }),
      ],
      ["TableTd", component("TableTd", { stylesheetDependencies: ["Table"] })],
    ]),
  );
  const withSheets =
    (...names: string[]) =>
    (name: string) =>
      names.includes(name);

  it("orders composed components first, each after its own, then the declared ones", () => {
    expect(
      stylesheetDependenciesOf("Field", graph, {
        followComposed: true,
        hasStylesheet: withSheets("Field", "Hint", "Icon", "Form"),
      }),
    ).toEqual(["Icon", "Hint", "Form"]);
  });

  it("skips a component with no stylesheet, not what it depends on", () => {
    expect(
      stylesheetDependenciesOf("Field", graph, {
        followComposed: true,
        hasStylesheet: withSheets("Icon", "Form"),
      }),
    ).toEqual(["Icon", "Form"]);
  });

  it("follows only the declared ones on a scripted target", () => {
    expect(
      stylesheetDependenciesOf("Field", graph, {
        followComposed: false,
        hasStylesheet: withSheets("Hint", "Icon", "Form"),
      }),
    ).toEqual(["Form"]);
  });

  it("follows a cycle through composition once", () => {
    expect(
      stylesheetDependenciesOf("TableTd", graph, {
        followComposed: true,
        hasStylesheet: withSheets("Table", "TableTd"),
      }),
    ).toEqual(["Table"]);
    expect(
      stylesheetDependenciesOf("Table", graph, {
        followComposed: true,
        hasStylesheet: withSheets("Table", "TableTd"),
      }),
    ).toEqual(["TableTd"]);
  });

  it("orders an index after what each renders and declares, alphabetically otherwise", () => {
    expect(
      cascadeOrderOf(
        ["Field", "Form", "Hint", "Icon", "Plain", "Table", "TableTd", "Alert"],
        graph,
      ),
    ).toEqual([
      "Alert",
      "Form",
      "Icon",
      "Hint",
      "Plain",
      "Field",
      "Table",
      "TableTd",
    ]);
  });
});

describe("a kit's stylesheet links", () => {
  let parentDirectory: string;
  let directory: string;
  const at = (...segments: string[]): string => join(directory, ...segments);
  const read = (...segments: string[]): string =>
    readFileSync(at(...segments), "utf8");
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), content);
  };
  const configure = (extra: Record<string, unknown>): void => {
    const path = at("scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...configuration, ...extra }));
  };
  const template = (file: string, value: Record<string, unknown>): void =>
    write(
      `src/components/${file}`,
      `export default ${JSON.stringify(value, null, 2)};\n`,
    );
  const errors = (): string[] =>
    vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
  const manifest = () =>
    JSON.parse(read("dist", "scaffold-ui-kit-manifest.json"));

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    parentDirectory = mkdtempSync(join(packageDirectory, ".test-links-"));
    scaffoldKit({
      projectName: "links-kit",
      parentDirectory,
      targets: ["react", "vue", "html"],
      styling: [],
      includeExamples: false,
      includePreview: false,
      configurationFile: "scaffold-ui-kit.json",
    });
    directory = join(parentDirectory, "links-kit");
    configure({
      stylesheetPlacement: "separate-file",
      stylesheetLink: "component",
      baseStylesheet: "src/styles/base.css",
    });
    write(
      "src/styles/base.css",
      ".kit-visually-hidden { position: absolute; }\n",
    );
    const kitPackage = JSON.parse(read("package.json"));
    kitPackage.exports = {
      ...kitPackage.exports,
      "./styles/*": "./src/styles/*",
    };
    write("package.json", JSON.stringify(kitPackage, null, 2));
    const element = (className: string, style?: Record<string, string>) => ({
      type: "element",
      tag: "span",
      attributes: {
        class: [className],
        ...(style === undefined ? {} : { style }),
      },
    });
    template("hint.ts", {
      type: "component",
      name: "Hint",
      children: [element("hint", { color: "gray" })],
    });
    template("plain.ts", {
      type: "component",
      name: "Plain",
      children: [element("plain")],
    });
    template("field.ts", {
      type: "component",
      name: "Field",
      extensions: {
        react: {
          imports: [
            "import { Hint } from './Hint';",
            "import { Plain } from './Plain';",
          ],
        },
        vue: {
          imports: [
            "import Hint from './Hint.vue';",
            "import Plain from './Plain.vue';",
          ],
        },
      },
      children: [
        {
          type: "element",
          tag: "div",
          attributes: { class: ["field"], style: { display: "grid" } },
          children: [
            { type: "element", tag: "Hint" },
            { type: "element", tag: "Plain" },
          ],
        },
      ],
    });
    template("table.ts", {
      type: "component",
      name: "Table",
      parts: ["TableTd"],
      children: [element("table", { display: "table" })],
    });
    template("table-td.ts", {
      type: "component",
      name: "TableTd",
      stylesheetDependencies: ["Table"],
      children: [element("table__td")],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(parentDirectory, { recursive: true, force: true });
    process.exitCode = undefined;
  });

  it("links the base sheet, the composed and declared sheets, then its own", async () => {
    await buildCommand(directory);
    expect(errors().filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();

    expect(read("dist", "html", "Field.html")).toMatch(
      /^<link rel="stylesheet" href="\.\.\/\.\.\/src\/styles\/base\.css">\n<link rel="stylesheet" href="Hint\.css">\n<link rel="stylesheet" href="Field\.css">\n\n<div/,
    );
    // A part with no rules of its own links its root's sheet alone.
    expect(read("dist", "html", "TableTd.html")).toMatch(
      /^<link rel="stylesheet" href="\.\.\/\.\.\/src\/styles\/base\.css">\n<link rel="stylesheet" href="Table\.css">\n\n<span/,
    );
    // A component that has no sheet of its own still links the base.
    expect(read("dist", "html", "Plain.html")).toMatch(
      /^<link rel="stylesheet" href="\.\.\/\.\.\/src\/styles\/base\.css">\n\n<span/,
    );

    // The composed module imports its own sheet on a scripted target.
    expect(read("dist", "react", "Field.tsx")).toContain(
      "import { Plain } from './Plain';\nimport '../../src/styles/base.css';\nimport './Field.css';\n",
    );
    expect(read("dist", "react", "TableTd.tsx")).toMatch(
      /^import '\.\.\/\.\.\/src\/styles\/base\.css';\nimport '\.\/Table\.css';\n\n/,
    );
    expect(read("dist", "vue", "TableTd.vue")).toMatch(
      /<style src="\.\.\/\.\.\/src\/styles\/base\.css"><\/style>\n\n<style src="\.\/Table\.css"><\/style>\n$/,
    );

    const built = manifest();
    expect(built.baseStylesheet).toEqual({
      module: "base",
      path: "src/styles/base.css",
    });
    expect(built.shared.map((entry: { name: string }) => entry.name)).toEqual([
      "base",
    ]);
    expect(built.components.Field.files.html.stylesheetDependencies).toEqual([
      "Hint",
    ]);
    expect(built.components.Field.files.react.stylesheetDependencies).toBe(
      undefined,
    );
    expect(built.components.TableTd.files.react.stylesheetDependencies).toEqual(
      ["Table"],
    );
    expect(built.components.Plain.files.html.stylesheetDependencies).toBe(
      undefined,
    );
  });

  it("orders the stylesheet index as a page links it, the base first", async () => {
    template("alert.ts", {
      type: "component",
      name: "Alert",
      children: [
        {
          type: "element",
          tag: "p",
          attributes: { class: ["alert"], style: { color: "red" } },
        },
      ],
    });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    expect(read("dist", "html", "_index.css")).toBe(
      [
        "/* Generated by scaffold-ui-kit build - do not edit.",
        " * Every component stylesheet of this target, for a page that links them all. */",
        "",
        '@import "../../src/styles/base.css";',
        '@import "./Alert.css";',
        '@import "./Hint.css";',
        '@import "./Field.css";',
        '@import "./Table.css";',
        "",
      ].join("\n"),
    );
  });

  it("links the base and declared sheets under the in-file placement", async () => {
    configure({ stylesheetPlacement: "in-file" });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    // No component has a sheet of its own, so only the base is linked.
    expect(read("dist", "html", "Field.html")).toMatch(
      /^<link rel="stylesheet" href="\.\.\/\.\.\/src\/styles\/base\.css">\n\n<style>\n/,
    );
    expect(read("dist", "react", "TableTd.tsx")).toMatch(
      /^import '\.\.\/\.\.\/src\/styles\/base\.css';\n\n/,
    );
    expect(
      manifest().components.TableTd.files.react.stylesheetDependencies,
    ).toBe(undefined);
  });

  it("links nothing under 'none', and records the lists for add", async () => {
    configure({ stylesheetLink: "none" });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    expect(read("dist", "html", "Field.html")).not.toContain("<link");
    expect(read("dist", "react", "TableTd.tsx")).not.toContain("import");
    const built = manifest();
    expect(built.baseStylesheet).toEqual({
      module: "base",
      path: "src/styles/base.css",
    });
    expect(built.components.Field.files.html.stylesheetDependencies).toEqual([
      "Hint",
    ]);
  });

  it("links the compiled sheets from the linked modules and pages under 'both'", async () => {
    configure({ stylesheetLink: "both" });
    await buildCommand(directory);
    expect(errors().filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(read("dist", "react", "TableTd.tsx")).not.toContain("import");
    expect(read("dist", "react", "linked", "TableTd.ts")).toMatch(
      /^import '\.\.\/\.\.\/\.\.\/src\/styles\/base\.css';\nimport '\.\.\/Table\.css';\nimport \{ TableTd as TableTdExport \}/,
    );
    expect(read("dist", "react", "linked", "Field.ts")).toMatch(
      /^import '\.\.\/\.\.\/\.\.\/src\/styles\/base\.css';\nimport '\.\.\/Hint\.css';\nimport '\.\.\/Field\.css';\n/,
    );
    expect(read("dist", "html", "Field.html")).toMatch(
      /^<link rel="stylesheet" href="\.\.\/\.\.\/src\/styles\/base\.css">\n<link rel="stylesheet" href="Hint\.css">\n<link rel="stylesheet" href="Field\.css">\n\n<div/,
    );
  });

  it("rejects a stylesheet dependency that is no component of the kit", async () => {
    template("table-td.ts", {
      type: "component",
      name: "TableTd",
      stylesheetDependencies: ["Tabel"],
      children: [],
    });
    await buildCommand(directory);
    expect(process.exitCode).toBe(1);
    expect(errors()).toContain(
      "src/components/table-td.ts: error: stylesheetDependencies names 'Tabel', which is not a component of the kit (at stylesheetDependencies[0])",
    );
  });

  it("fails on a base stylesheet that does not exist", async () => {
    rmSync(at("src", "styles", "base.css"));
    await buildCommand(directory);
    expect(process.exitCode).toBe(1);
    expect(errors()).toContain(
      "scaffold-ui-kit.json: error: baseStylesheet names 'src/styles/base.css', which does not exist in the kit",
    );
  });

  it("keeps the name an add.shared entry gives the base stylesheet", async () => {
    configure({
      add: { shared: [{ name: "kit-base", source: "src/styles/base.css" }] },
    });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    const built = manifest();
    expect(built.baseStylesheet).toEqual({
      module: "kit-base",
      path: "src/styles/base.css",
    });
    expect(built.shared).toHaveLength(1);
  });

  it("takes a base stylesheet inside a directory module as that module's file", async () => {
    write("src/styles/tokens.css", ":root { --kit-gap: 4px; }\n");
    configure({ add: { shared: [{ source: "src/styles" }] } });
    await buildCommand(directory);
    expect(errors().filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    const built = manifest();
    expect(built.shared.map((entry: { name: string }) => entry.name)).toEqual([
      "styles",
    ]);
    expect(built.baseStylesheet).toEqual({
      module: "styles",
      path: "src/styles/base.css",
    });
    expect(read("dist", "react", "Plain.tsx")).toMatch(
      /^import '\.\.\/\.\.\/src\/styles\/base\.css';\n/,
    );
  });

  it("registers a base stylesheet a directory module excludes as a module of its own", async () => {
    configure({
      add: { shared: [{ source: "src/styles", exclude: ["base.css"] }] },
    });
    write("src/styles/tokens.css", ":root { --kit-gap: 4px; }\n");
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    const built = manifest();
    expect(built.shared.map((entry: { name: string }) => entry.name)).toEqual([
      "styles",
      "base",
    ]);
    expect(built.baseStylesheet).toEqual({
      module: "base",
      path: "src/styles/base.css",
    });
  });

  it("links each styling's own base stylesheet", async () => {
    write("src/styles/compact.css", ".kit-compact { gap: 0; }\n");
    const path = at("scaffold-ui-kit.json");
    const { styling: _styling, ...configuration } = JSON.parse(
      readFileSync(path, "utf8"),
    );
    writeFileSync(
      path,
      JSON.stringify({
        ...configuration,
        add: { ownership: "full" },
        stylings: {
          roomy: { styling: [] },
          compact: { styling: [], baseStylesheet: "src/styles/compact.css" },
        },
      }),
    );
    await buildCommand(directory);
    expect(errors().filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(read("dist", "roomy", "react", "Plain.tsx")).toMatch(
      /^import '\.\.\/\.\.\/\.\.\/src\/styles\/base\.css';\n/,
    );
    expect(read("dist", "compact", "react", "Plain.tsx")).toMatch(
      /^import '\.\.\/\.\.\/\.\.\/src\/styles\/compact\.css';\n/,
    );
    const built = manifest();
    expect(built.baseStylesheet).toEqual({
      module: "base",
      path: "src/styles/base.css",
    });
    expect(built.stylings.compact.baseStylesheet).toEqual({
      module: "compact",
      path: "src/styles/compact.css",
    });
    expect(existsSync(at("dist", "react"))).toBe(false);
  });
});
