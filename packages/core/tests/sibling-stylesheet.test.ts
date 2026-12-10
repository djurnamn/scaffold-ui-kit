import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommand, diagnoseKit } from "../src/commands/build";
import { scaffoldKit } from "../src/scaffold";
import { siblingStylesheetOf } from "../src/sibling-stylesheet";

const packageDirectory = join(__dirname, "..");

let parentDirectory: string;
let kitDirectory: string;
let componentsDirectory: string;

const card = {
  type: "component",
  name: "Card",
  props: { size: { type: "'small' | 'large'" } },
  children: [
    {
      type: "element",
      tag: "article",
      variants: [{ prop: "size", values: { small: {}, large: {} } }],
      children: [
        {
          type: "element",
          tag: "h2",
          naming: { part: "title" },
          children: [{ type: "text", content: "Title" }],
        },
        { type: "slot" },
      ],
    },
  ],
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  parentDirectory = mkdtempSync(
    join(packageDirectory, ".test-build-stylesheet-"),
  );
  scaffoldKit({
    projectName: "styled-kit",
    parentDirectory,
    targets: ["react", "vue", "svelte", "html"],
    styling: ["bem"],
    includeExamples: false,
    configurationFile: "scaffold-ui-kit.json",
  });
  kitDirectory = join(parentDirectory, "styled-kit");
  componentsDirectory = join(kitDirectory, "src", "components");
  const configurationPath = join(kitDirectory, "scaffold-ui-kit.json");
  writeFileSync(
    configurationPath,
    JSON.stringify({
      ...JSON.parse(readFileSync(configurationPath, "utf8")),
      stylesheetPlacement: "separate-file",
      loadPaths: ["src/styles"],
    }),
  );
  writeFileSync(join(componentsDirectory, "card.json"), JSON.stringify(card));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(parentDirectory, { recursive: true, force: true });
  process.exitCode = undefined;
});

function errorLines(): string[] {
  return vi.mocked(console.error).mock.calls.map(([line]) => String(line));
}

describe("a stylesheet beside a template", () => {
  it("styles the component in every target", async () => {
    writeFileSync(
      join(componentsDirectory, "card.styles.css"),
      ".card { padding: 1rem }\n.card--large { padding: 2rem }\n.card__title { margin: 0 }\n",
    );

    await buildCommand(kitDirectory);

    expect(errorLines()).toEqual([]);
    for (const target of ["react", "vue", "svelte", "html"]) {
      expect(
        readFileSync(join(kitDirectory, "dist", target, "Card.css"), "utf8"),
        target,
      ).toBe(
        ".card {\n  padding: 1rem;\n}\n\n.card--large {\n  padding: 2rem;\n}\n\n.card__title {\n  margin: 0;\n}\n",
      );
    }
  });

  it("compiles an SCSS stylesheet against the kit's load paths", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "_space.scss"),
      "$space: 3rem;\n",
    );
    writeFileSync(
      join(componentsDirectory, "card.styles.scss"),
      "@use 'space' as *;\n.card { padding: $space; &__title { margin: 0; } }\n",
    );

    await buildCommand(kitDirectory);

    expect(errorLines()).toEqual([]);
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "Card.css"), "utf8"),
    ).toBe(".card {\n  padding: 3rem;\n}\n\n.card__title {\n  margin: 0;\n}\n");
  });

  describe("in a kit that writes SCSS", () => {
    beforeEach(() => {
      const configurationPath = join(kitDirectory, "scaffold-ui-kit.json");
      writeFileSync(
        configurationPath,
        JSON.stringify({
          ...JSON.parse(readFileSync(configurationPath, "utf8")),
          stylingLanguage: "scss",
          add: { ownership: "full" },
        }),
      );
      mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
      writeFileSync(
        join(kitDirectory, "src", "styles", "_typography.scss"),
        "@mixin typography($role) { font-size: 2rem; line-height: 1.2; }\n",
      );
      writeFileSync(
        join(kitDirectory, "src", "styles", "_helpers.scss"),
        "@mixin surface-corners { > :first-child { border-start-start-radius: inherit; } }\n",
      );
    });

    it("delivers the stylesheet's includes and @use lines, not their expansion", async () => {
      writeFileSync(
        join(componentsDirectory, "card.styles.scss"),
        '@use "typography" as *;\n@use "helpers";\n.card {\n  padding: 1rem;\n  @include helpers.surface-corners;\n  &__title { @include typography(title); }\n}\n',
      );

      await buildCommand(kitDirectory);

      expect(errorLines()).toEqual([]);
      const scss = readFileSync(
        join(kitDirectory, "dist", "react", "Card.scss"),
        "utf8",
      );
      expect(scss).toContain('@use "typography" as *;');
      expect(scss).toContain('@use "helpers";');
      expect(scss).toContain("@include helpers.surface-corners;");
      expect(scss).toContain("@include typography(title);");
      const manifest = readFileSync(
        join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
        "utf8",
      );
      expect(manifest).toContain('"typography"');
      expect(manifest).toContain('"helpers"');
    });

    it("names the source line of a rule it cannot attach", async () => {
      writeFileSync(
        join(componentsDirectory, "card.styles.scss"),
        '@use "typography" as *;\n.card {\n  &__title { @include typography(title); }\n}\n.card__subtitle { color: red; }\n',
      );

      await buildCommand(kitDirectory);

      expect(process.exitCode).toBe(1);
      expect(errorLines().join("\n")).toMatch(
        /src\/components\/card\.json: error: No node of the component carries a class of the rule '\.card__subtitle' \(line 5 of \S*card\.styles\.scss\)/,
      );
    });

    it("warns that an indented Sass stylesheet is compiled first", async () => {
      writeFileSync(
        join(componentsDirectory, "card.styles.sass"),
        "@use 'typography' as *\n.card\n  @include typography(title)\n",
      );

      await buildCommand(kitDirectory);

      expect(process.exitCode).toBeUndefined();
      expect(errorLines()).toEqual([
        expect.stringMatching(
          /^src\/components\/card\.json: warning: \S*card\.styles\.sass is written in Sass's indented syntax, so it is compiled first: /,
        ),
      ]);
      expect(
        readFileSync(join(kitDirectory, "dist", "react", "Card.scss"), "utf8"),
      ).toContain("font-size: 2rem;");
    });

    it("refuses a @use that resolves only beside the stylesheet", async () => {
      writeFileSync(
        join(componentsDirectory, "_local.scss"),
        "@mixin local { color: red; }\n",
      );
      writeFileSync(
        join(componentsDirectory, "card.styles.scss"),
        '@use "local";\n.card { @include local.local; }\n',
      );

      await buildCommand(kitDirectory);

      expect(process.exitCode).toBe(1);
      expect(errorLines().join("\n")).toMatch(
        /src\/components\/card\.json: error: The SCSS source loads a stylesheet with '@use "local";' \(line 1 of \S*card\.styles\.scss\) that does not resolve through the load paths/,
      );
    });

    it("refuses a mixin definition, naming its line", async () => {
      writeFileSync(
        join(componentsDirectory, "card.styles.scss"),
        ".card { padding: 1rem; }\n@mixin local { color: red; }\n",
      );

      await buildCommand(kitDirectory);

      expect(process.exitCode).toBe(1);
      expect(errorLines().join("\n")).toMatch(
        /src\/components\/card\.json: error: The SCSS source holds a mixin definition \(line 2 of \S*card\.styles\.scss\)/,
      );
    });
  });

  it("names the source line of a compiled SCSS stylesheet's rule it cannot attach", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "_typography.scss"),
      "@mixin typography { font-size: 2rem; line-height: 1.2; margin: 0; }\n",
    );
    writeFileSync(
      join(componentsDirectory, "card.styles.scss"),
      '@use "typography" as *;\n.card {\n  &__title { @include typography; }\n}\n.card__subtitle { color: red; }\n',
    );

    await buildCommand(kitDirectory);

    expect(process.exitCode).toBe(1);
    expect(errorLines().join("\n")).toMatch(
      /src\/components\/card\.json: error: No node of the component carries a class of the rule '\.card__subtitle' \(line 5 of \S*card\.styles\.scss\)/,
    );
  });

  it("resolves the kit's own pkg: URLs in an SCSS stylesheet, and reads indented Sass", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "_space.scss"),
      "$space: 5rem;\n",
    );
    const packagePath = join(kitDirectory, "package.json");
    const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
    manifest.exports = {
      ...manifest.exports,
      "./styles/*": "./src/styles/*",
    };
    writeFileSync(packagePath, JSON.stringify(manifest));
    writeFileSync(
      join(componentsDirectory, "card.styles.sass"),
      '@use "pkg:styled-kit/styles/space" as *\n.card\n  padding: $space\n',
    );

    await buildCommand(kitDirectory);

    expect(errorLines()).toEqual([]);
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "Card.css"), "utf8"),
    ).toBe(".card {\n  padding: 5rem;\n}\n");
  });

  it("refuses a stylesheet ordering layers of its own in a kit with a styling layer", async () => {
    const configurationPath = join(kitDirectory, "scaffold-ui-kit.json");
    writeFileSync(
      configurationPath,
      JSON.stringify({
        ...JSON.parse(readFileSync(configurationPath, "utf8")),
        stylingLayer: "kit.components",
      }),
    );
    writeFileSync(
      join(componentsDirectory, "card.styles.css"),
      "@layer a { .card { color: red } }\n@layer b { .card { color: blue } }\n",
    );

    await buildCommand(kitDirectory);

    expect(process.exitCode).toBe(1);
    expect(errorLines().join("\n")).toContain(
      "src/components/card.json: error: The stylesheet orders cascade layers (a, b)",
    );
  });

  it("is an error of the template when the template styles the same node", async () => {
    const styled = structuredClone(card) as typeof card & {
      children: [{ attributes?: unknown }];
    };
    styled.children[0].attributes = { style: { color: "red" } };
    writeFileSync(
      join(componentsDirectory, "card.json"),
      JSON.stringify(styled),
    );
    writeFileSync(
      join(componentsDirectory, "card.styles.css"),
      ".card { padding: 1rem }\n.card__footer { margin: 0 }\n",
    );

    await buildCommand(kitDirectory);

    // The stylesheet is named as the build reads it, from where it runs.
    const stylesheet = relative(
      process.cwd(),
      join(componentsDirectory, "card.styles.css"),
    );
    expect(process.exitCode).toBe(1);
    expect(errorLines().filter((line) => line.includes("card.json"))).toEqual([
      expect.stringMatching(
        /^src\/components\/card\.json: error: The node at children\[0\] has styles in the template, and the stylesheet styles it too with the rule '\.card' \(line 1 of /,
      ),
      expect.stringMatching(
        /^src\/components\/card\.json: error: No node of the component carries a class of the rule '\.card__footer' \(line 2 of /,
      ),
    ]);
    expect(errorLines().join("\n")).toContain(
      `the rule '.card__footer' (line 2 of ${stylesheet})`,
    );
    expect(existsSync(join(kitDirectory, "dist", "react", "Card.tsx"))).toBe(
      false,
    );
    expect((await diagnoseKit(kitDirectory)).errors).toEqual([
      expect.stringContaining(
        "The node at children[0] has styles in the template",
      ),
      expect.stringContaining(
        `the rule '.card__footer' (line 2 of ${stylesheet})`,
      ),
    ]);
  });

  it("is one file per template", () => {
    const templatePath = join(componentsDirectory, "card.json");
    expect(siblingStylesheetOf(templatePath)).toBeUndefined();
    writeFileSync(join(componentsDirectory, "card.styles.less"), "");
    expect(siblingStylesheetOf(templatePath)).toBe(
      join(componentsDirectory, "card.styles.less"),
    );
    writeFileSync(join(componentsDirectory, "card.styles.css"), "");
    expect(() => siblingStylesheetOf(templatePath)).toThrow(
      "card.styles.css and card.styles.less",
    );
  });
});
