import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommand, diagnoseKit } from "../src/commands/build";
import { scaffoldKit } from "../src/scaffold";

// Kits are scaffolded inside the package directory (not the OS tmpdir) so
// the workspace's node_modules resolve when jiti loads their templates.
const packageDirectory = join(__dirname, "..");

let parentDirectory: string;
let kitDirectory: string;
let errorLines: string[];
let logLines: string[];

const write = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
const inKit = (...segments: string[]): string =>
  join(kitDirectory, ...segments);
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** A component of one element, named and styled both ways. */
const template = (name: string, block: string): string => `export default {
  type: 'component',
  name: '${name}',
  children: [
    {
      type: 'element',
      tag: 'div',
      naming: { component: '${block}' },
      extensions: { tailwind: { classes: ['p-4'] } },
      children: [{ type: 'slot' }],
    },
  ],
};
`;

const stylings = {
  semantic: {
    styling: ["bem", "tailwind"],
    tailwind: { output: "styles" },
    stylesheetLink: "both",
  },
  utility: { styling: ["tailwind"] },
};

function configure(overrides: Record<string, unknown> = {}): void {
  write(
    inKit("scaffold-ui-kit.json"),
    JSON.stringify({
      name: "styled-kit",
      targets: ["react", "html"],
      stylesheetPlacement: "separate-file",
      stylings,
      add: { ownership: "full" },
      ...overrides,
    }),
  );
}

beforeEach(() => {
  errorLines = [];
  logLines = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => {
    logLines.push(line);
  });
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    errorLines.push(line);
  });
  parentDirectory = mkdtempSync(
    join(packageDirectory, ".test-build-stylings-"),
  );
  scaffoldKit({
    projectName: "styled-kit",
    parentDirectory,
    targets: ["react", "html"],
    styling: ["bem"],
    includeExamples: false,
    includePreview: false,
    configurationFile: "scaffold-ui-kit.json",
  });
  kitDirectory = join(parentDirectory, "styled-kit");
  write(inKit("src", "components", "alpha.ts"), template("Alpha", "alpha"));
  write(inKit("src", "components", "beta.ts"), template("Beta", "beta"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(parentDirectory, { recursive: true, force: true });
  process.exitCode = undefined;
});

describe("building a kit delivered in several stylings", () => {
  it("moves a kit from one styling to several, each styling built as a kit of its own", async () => {
    // First with one styling, as scaffolded.
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(inKit("dist", "react", "Alpha.tsx"))).toBe(true);

    configure();
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();

    // The semantic styling publishes each component linked and unlinked,
    // in its own directory, as a kit with one styling does in `dist`.
    for (const path of [
      "semantic/react/Alpha.tsx",
      "semantic/react/Alpha.css",
      "semantic/react/index.ts",
      "semantic/react/linked/Alpha.ts",
      "semantic/react/unlinked/index.ts",
      "semantic/html/Alpha.html",
      "semantic/html/Alpha.css",
      "utility/react/Alpha.tsx",
      "utility/react/index.ts",
      "utility/html/Alpha.html",
      "scaffold-ui-kit-manifest.json",
    ]) {
      expect(existsSync(inKit("dist", path)), path).toBe(true);
    }
    for (const path of [
      "utility/react/Alpha.css",
      "utility/react/linked",
      "utility/react/unlinked",
    ]) {
      expect(existsSync(inKit("dist", path)), path).toBe(false);
    }
    // Each styling with stylesheets indexes its own, in its own directory.
    for (const target of ["react", "html"]) {
      expect(
        readFileSync(inKit("dist", "semantic", target, "_index.css"), "utf8"),
        target,
      ).toContain('@import "./Alpha.css";\n@import "./Beta.css";\n');
      expect(
        existsSync(inKit("dist", "utility", target, "_index.css")),
        target,
      ).toBe(false);
    }
    // The html target of the utility styling carries the classes, for the
    // Tailwind build of whoever copies the page.
    expect(
      readFileSync(inKit("dist", "utility", "html", "Alpha.html"), "utf8"),
    ).toContain('class="p-4"');
    expect(
      readFileSync(inKit("dist", "semantic", "html", "Alpha.html"), "utf8"),
    ).toContain('class="alpha"');

    // What the one-styling build wrote is gone with the next build.
    expect(existsSync(inKit("dist", "react"))).toBe(false);
    expect(logLines).toContain("removed dist/react/Alpha.tsx");

    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(manifest.defaultStyling).toBe("semantic");
    expect(manifest.stylesheetLink).toBe("both");
    expect(manifest.components.Alpha.files.react.linked.path).toBe(
      "dist/semantic/react/linked/Alpha.ts",
    );
    expect(manifest.components.Alpha.files.html.component.path).toBe(
      "dist/semantic/html/Alpha.html",
    );
    expect(manifest.stylings.utility.stylesheetLink).toBe("component");
    expect(
      manifest.stylings.utility.components.Alpha.files.react.component.path,
    ).toBe("dist/utility/react/Alpha.tsx");
  });

  it("builds variant arms with Tailwind utilities as arm rules in one styling and conditional utilities in the other", async () => {
    write(
      inKit("src", "components", "alpha.ts"),
      `export default {
  type: 'component',
  name: 'Alpha',
  props: {
    size: { type: "'small' | 'large'", default: 'small' },
    wide: { type: 'boolean', default: false },
  },
  children: [
    {
      type: 'element',
      tag: 'div',
      naming: {},
      extensions: { tailwind: { classes: ['flex'] } },
      variants: [
        {
          prop: 'size',
          values: {
            small: { extensions: { tailwind: { classes: 'p-2' } } },
            large: { extensions: { tailwind: { classes: 'p-4' } } },
          },
        },
        {
          condition: 'wide',
          modifier: 'wide',
          extensions: { tailwind: { classes: 'w-full' } },
        },
      ],
      children: [{ type: 'slot' }],
    },
  ],
};
`,
    );
    configure();
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();

    // The semantic styling: each arm's utilities are the rule of the class
    // of its modifier, and no utility reaches the markup.
    const semanticSheet = readFileSync(
      inKit("dist", "semantic", "react", "Alpha.css"),
      "utf8",
    );
    expect(semanticSheet).toMatch(/\.alpha \{\s*display: flex;/);
    expect(semanticSheet).toMatch(/\.alpha--large \{\s*padding: 1rem;/);
    expect(semanticSheet).toMatch(/\.alpha--wide \{\s*width: 100%;/);
    const semantic = readFileSync(
      inKit("dist", "semantic", "react", "Alpha.tsx"),
      "utf8",
    );
    expect(semantic).toContain("(wide ? ' alpha--wide' : '')");
    expect(semantic).not.toContain("w-full");

    // The utility styling: the arms' utilities on their conditions, no
    // semantic class, and no stylesheet.
    const utility = readFileSync(
      inKit("dist", "utility", "react", "Alpha.tsx"),
      "utf8",
    );
    expect(utility).toContain(
      "className={'flex' + (size === 'small' ? ' p-2' : '') + (size === 'large' ? ' p-4' : '') + (wide ? ' w-full' : '')}",
    );
    expect(existsSync(inKit("dist", "utility", "react", "Alpha.css"))).toBe(
      false,
    );
    expect(
      readFileSync(inKit("dist", "utility", "html", "Alpha.html"), "utf8"),
    ).toContain('<!-- if wide: class="w-full" -->');
  });

  it("suggests an export below the styling for a piece none reaches", async () => {
    configure({ add: { ownership: "partial" } });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    const gaps = errorLines.filter((line) => line.includes("no export"));
    expect(gaps).toContainEqual(
      expect.stringContaining(
        '"./semantic/react/unlinked/*": "./dist/semantic/react/*.tsx"',
      ),
    );
    expect(gaps).toContainEqual(
      expect.stringContaining(
        '"./utility/react/*": "./dist/utility/react/*.tsx"',
      ),
    );
    // A failed build writes no manifest.
    expect(existsSync(inKit("dist", "scaffold-ui-kit-manifest.json"))).toBe(
      false,
    );
  });

  it("reaches each styling's pieces through exports below its name, and names the stylesheet export it lacks", async () => {
    const exportsOf = (withStylesheets: boolean) =>
      Object.fromEntries(
        ["semantic", "utility"].flatMap((styling) => [
          [`./${styling}/react`, `./dist/${styling}/react/index.ts`],
          ...(withStylesheets
            ? [[`./${styling}/react/*.css`, `./dist/${styling}/react/*.css`]]
            : []),
          [`./${styling}/react/*`, `./dist/${styling}/react/*.tsx`],
        ]),
      );
    const packagePath = inKit("package.json");
    const writeExports = (withStylesheets: boolean): void =>
      writeFileSync(
        packagePath,
        JSON.stringify({
          ...readJson(packagePath),
          exports: exportsOf(withStylesheets),
        }),
      );
    configure({
      targets: ["react"],
      stylings: {
        ...stylings,
        semantic: { ...stylings.semantic, stylesheetLink: "none" },
      },
      add: undefined,
    });

    writeExports(false);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(errorLines.filter((line) => line.includes("no export"))).toEqual([
      'package.json: warning: no export reaches dist/semantic/react/Alpha.css, dist/semantic/react/Beta.css; for example, add "./semantic/react/*.css": "./dist/semantic/react/*.css" to "exports"',
    ]);

    errorLines = [];
    writeExports(true);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(errorLines).toEqual([]);
  });

  it("says which shared module of a styling package.json files would not publish", async () => {
    write(inKit("src", "styles", "theme.css"), ":root {}\n");
    write(inKit("src", "lib", "utilities.ts"), "export const join = 1;\n");
    const packagePath = inKit("package.json");
    const setFiles = (files: string[] | undefined): void =>
      writeFileSync(
        packagePath,
        JSON.stringify({ ...readJson(packagePath), files }),
      );
    configure({
      targets: ["react"],
      stylings: {
        ...stylings,
        semantic: {
          ...stylings.semantic,
          shared: [{ source: "src/styles/theme.css" }],
        },
      },
      add: { ownership: "full", shared: [{ source: "src/lib/utilities.ts" }] },
    });
    const left = (): string[] =>
      errorLines.filter((line) => line.includes('"files" leaves out'));

    // The styling's own module, and the kit's the other styling takes.
    setFiles(["bin", "dist"]);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(left().sort()).toEqual([
      'package.json: warning: "files" leaves out src/lib/utilities.ts, the shared module \'utilities\', so the published package does not hold what the kit\'s consumer command copies; add "src/lib/utilities.ts" to "files"',
      'package.json: warning: "files" leaves out src/styles/theme.css, the shared module \'theme\', so the published package does not hold what the kit\'s consumer command copies; add "src/styles/theme.css" to "files"',
    ]);

    errorLines = [];
    setFiles(["bin", "dist", "src/styles/theme.css", "src/lib"]);
    await buildCommand(kitDirectory);
    expect(left()).toEqual([]);

    // A package without "files" publishes everything.
    errorLines = [];
    setFiles(undefined);
    await buildCommand(kitDirectory);
    expect(left()).toEqual([]);
  });

  it("leaves an excluded component out of one styling, and says so", async () => {
    write(
      inKit("src", "drivers", "react", "Gamma.tsx"),
      "export function Gamma() {\n  return null;\n}\n",
    );
    configure({
      stylings: {
        ...stylings,
        utility: { styling: ["tailwind"], exclude: ["Beta", "Gamma"] },
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(inKit("dist", "semantic", "react", "Beta.tsx"))).toBe(
      true,
    );
    expect(existsSync(inKit("dist", "semantic", "react", "Gamma.tsx"))).toBe(
      true,
    );
    expect(existsSync(inKit("dist", "utility", "react", "Beta.tsx"))).toBe(
      false,
    );
    expect(existsSync(inKit("dist", "utility", "html", "Beta.html"))).toBe(
      false,
    );
    expect(existsSync(inKit("dist", "utility", "react", "Gamma.tsx"))).toBe(
      false,
    );
    expect(errorLines).toContain(
      "dist/utility: note: the 'utility' styling leaves out Beta, Gamma, as stylings.utility.exclude says",
    );
    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(Object.keys(manifest.components)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
    expect(Object.keys(manifest.stylings.utility.components)).toEqual([
      "Alpha",
    ]);
  });

  it("fails on an exclusion that names no component, empties the kit of one, or breaks an import", async () => {
    write(
      inKit("src", "drivers", "react", "Gamma.tsx"),
      "import { Alpha } from './Alpha';\n\nexport function Gamma() {\n  return <Alpha />;\n}\n",
    );
    configure({
      stylings: {
        semantic: { ...stylings.semantic, exclude: ["Beta"] },
        utility: {
          styling: ["tailwind"],
          exclude: ["Alpha", "Beta", "Delta"],
        },
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines).toContain(
      "scaffold-ui-kit.json: error: stylings.utility.exclude names 'Delta', which is not a component of the kit",
    );
    expect(errorLines).toContain(
      "scaffold-ui-kit.json: error: stylings.utility.exclude names 'Alpha', which 'Gamma' imports in the same styling; exclude 'Gamma' too, or keep 'Alpha'",
    );
    expect(errorLines).toContain(
      "scaffold-ui-kit.json: error: every styling leaves out 'Beta'; a component is built for at least one styling",
    );
    expect(existsSync(inKit("dist", "scaffold-ui-kit-manifest.json"))).toBe(
      false,
    );
  });

  it("takes a compound's parts out with its root, and refuses a part alone", async () => {
    write(
      inKit("src", "components", "beta.ts"),
      template("Beta", "beta").replace(
        "name: 'Beta',",
        "name: 'Beta',\n  parts: ['Alpha'],",
      ),
    );
    configure({
      stylings: {
        ...stylings,
        utility: { styling: ["tailwind"], exclude: ["Beta"] },
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(errorLines).toContain(
      "dist/utility: note: the 'utility' styling leaves out Alpha, Beta, as stylings.utility.exclude says",
    );

    configure({
      stylings: {
        ...stylings,
        utility: { styling: ["tailwind"], exclude: ["Alpha"] },
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines).toContain(
      "scaffold-ui-kit.json: error: stylings.utility.exclude names 'Alpha', a part of 'Beta', which the styling keeps; exclude 'Beta', which takes its parts with it",
    );
  });

  it("builds the styling named as the default at the top of the manifest", async () => {
    configure({ defaultStyling: "utility" });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(manifest.defaultStyling).toBe("utility");
    expect(Object.keys(manifest.stylings)).toEqual(["semantic", "utility"]);
    expect(manifest.stylings.utility).toEqual({});
    expect(manifest.components.Alpha.files.react.component.path).toBe(
      "dist/utility/react/Alpha.tsx",
    );
    expect(manifest.stylings.semantic.stylesheetLink).toBe("both");
    // Every key a styling's entry holds is listed as one styling's.
    for (const key of Object.keys(manifest.stylings.semantic)) {
      expect(manifest.stylingKeys).toContain(key);
    }
    expect(manifest.stylingKeys).not.toContain("targets");
  });

  it("diagnoses a styling without what it leaves out, a part with its root", async () => {
    write(
      inKit("src", "components", "beta.ts"),
      template("Beta", "beta").replace(
        "name: 'Beta',",
        "name: 'Beta',\n  parts: ['Alpha'],",
      ),
    );
    // Neither converts in the semantic styling, which leaves the compound out.
    for (const file of ["alpha.ts", "beta.ts"]) {
      const path = inKit("src", "components", file);
      write(
        path,
        readFileSync(path, "utf8").replace("['p-4']", "['not-a-utility']"),
      );
    }
    configure({
      stylings: {
        semantic: { ...stylings.semantic, exclude: ["Beta"] },
        utility: stylings.utility,
      },
    });
    expect((await diagnoseKit(kitDirectory)).errors).toEqual([]);
  });

  it("builds one styling as CSS Modules beside one with global classes", async () => {
    configure({
      targets: ["react"],
      stylings: {
        modules: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
          stylingClassScope: "module",
        },
        global: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
        },
      },
    });
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(
      existsSync(inKit("dist", "modules", "react", "Alpha.module.css")),
    ).toBe(true);
    expect(existsSync(inKit("dist", "global", "react", "Alpha.css"))).toBe(
      true,
    );
    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(manifest.stylingClassScope).toBe("module");
    expect(manifest.classScopeLink).toBeDefined();
    // The other styling has no class scope link, and inherits none.
    expect(manifest.stylings.global.stylingClassScope).toBe("global");
    expect(manifest.stylings.global.classScopeLink).toBeUndefined();
    expect(manifest.stylingKeys).toContain("classScopeLink");
  });

  it("builds one styling as vanilla-extract modules beside one in css", async () => {
    configure({
      targets: ["react", "html"],
      stylings: {
        extract: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
          stylingLanguage: "vanilla-extract",
        },
        plain: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
        },
      },
    });
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(
      readFileSync(inKit("dist", "extract", "react", "Alpha.css.ts"), "utf8"),
    ).toContain("export const alpha = style({");
    expect(
      readFileSync(inKit("dist", "extract", "react", "Alpha.tsx"), "utf8"),
    ).toContain("import * as styles from './Alpha.css';");
    // The styling's html pages are built in css.
    expect(existsSync(inKit("dist", "extract", "html", "Alpha.css"))).toBe(
      true,
    );
    expect(existsSync(inKit("dist", "plain", "react", "Alpha.css"))).toBe(true);
    expect(existsSync(inKit("dist", "plain", "react", "Alpha.css.ts"))).toBe(
      false,
    );
    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(manifest.stylingLanguage).toBe("vanilla-extract");
    expect(manifest.classScopeLink).toEqual({
      binding: { form: "namespace", name: "styles" },
    });
    expect(manifest.components.Alpha.files.react.stylesheet.path).toMatch(
      /dist\/extract\/react\/Alpha\.css\.ts$/,
    );
    expect(manifest.stylings.plain.stylingLanguage).toBe("css");
    expect(manifest.stylings.plain.classScopeLink).toBeUndefined();
  });

  it("names the styling a vanilla-extract problem belongs to", async () => {
    configure({
      targets: ["react"],
      stylings: {
        extract: {
          styling: ["bem"],
          stylingLanguage: "vanilla-extract",
          stylesheetLink: "both",
        },
        plain: { styling: ["bem"] },
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines.join("\n")).toContain(
      "stylings.extract: 'stylingLanguage' of 'vanilla-extract' requires 'stylesheetLink' of 'component'",
    );
  });

  describe("with a stylesheet beside a template", () => {
    // Written against the BEM names of the component.
    const siblingStylings = (third: Record<string, unknown>) => ({
      targets: ["react"],
      stylings: {
        bem: { styling: ["bem"] },
        utility: { styling: ["bem", "tailwind"] },
        suit: {
          styling: ["suit"],
          suit: { casing: { componentName: "kebab" } },
          ...third,
        },
      },
    });

    beforeEach(() => {
      write(
        inKit("src", "components", "beta.ts"),
        `export default {
  type: 'component',
  name: 'Beta',
  props: { large: { type: 'boolean', default: false } },
  children: [
    {
      type: 'element',
      tag: 'div',
      extensions: { tailwind: { classes: ['p-4'] } },
      variants: [{ condition: 'large', modifier: 'large' }],
      children: [
        {
          type: 'element',
          tag: 'span',
          naming: { part: 'title' },
          children: [{ type: 'slot' }],
        },
      ],
    },
  ],
};
`,
      );
      write(
        inKit("src", "components", "beta.styles.css"),
        ".beta {\n  margin: 0;\n}\n.beta--large {\n  margin: 1rem;\n}\n.beta__title {\n  font-weight: 700;\n}\n",
      );
    });

    it("attaches it per styling, re-spelled for a styling of other classes", async () => {
      configure(siblingStylings({}));
      await buildCommand(kitDirectory);
      expect(errorLines).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      // The two stylings that name with BEM carry the rules as written.
      for (const styling of ["bem", "utility"]) {
        const sheet = readFileSync(
          inKit("dist", styling, "react", "Beta.css"),
          "utf8",
        );
        expect(sheet).toMatch(/\.beta \{\s*margin: 0;/);
        expect(sheet).toMatch(/\.beta--large \{\s*margin: 1rem;/);
      }
      expect(
        readFileSync(inKit("dist", "utility", "react", "Beta.tsx"), "utf8"),
      ).toContain("beta p-4");
      // SUIT CSS, its component name in kebab case here, names the element
      // beta-title: the rules of `.beta__title` are written for it.
      const sheet = readFileSync(
        inKit("dist", "suit", "react", "Beta.css"),
        "utf8",
      );
      expect(sheet).toMatch(/\.beta--large \{\s*margin: 1rem;/);
      expect(sheet).toMatch(/\.beta-title \{\s*font-weight: 700;/);
      expect(sheet).not.toContain("beta__title");
    });

    it("reads the stylesheets in the styling stylesheetStyling names", async () => {
      write(
        inKit("src", "components", "beta.styles.css"),
        ".beta--large .beta-title {\n  margin: 1rem;\n}\n",
      );
      configure({ ...siblingStylings({}), stylesheetStyling: "suit" });
      await buildCommand(kitDirectory);
      expect(errorLines).toEqual([]);
      expect(
        readFileSync(inKit("dist", "bem", "react", "Beta.css"), "utf8"),
      ).toContain(".beta--large .beta__title {");
    });

    it("fails a styling that gives no class a rule needs, naming the rule and both stylings", async () => {
      configure({
        targets: ["react"],
        stylings: {
          bem: { styling: ["bem"] },
          plain: { styling: ["tailwind"], tailwind: { convertStyles: true } },
        },
      });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      const errors = errorLines.filter((line) => line.includes("error:"));
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^plain: src\/components\/beta\.ts: error: /);
      expect(errors[0]).toContain(
        "The rule '.beta--large' (line 4) names '.beta--large', which the stylesheet's styling (bem) gives Beta and this build's styling (tailwind) gives no class for",
      );
      expect(existsSync(inKit("dist", "plain", "react", "Beta.tsx"))).toBe(
        false,
      );
    });

    it("attaches the rules of a node's own class by position in a styling that names nothing", async () => {
      write(
        inKit("src", "components", "beta.styles.css"),
        ".beta {\n  margin: 0;\n}\n.beta__title:hover {\n  font-weight: 700;\n}\n",
      );
      configure({
        targets: ["react"],
        stylings: {
          bem: { styling: ["bem"] },
          plain: { styling: ["tailwind"], tailwind: { convertStyles: true } },
        },
      });
      await buildCommand(kitDirectory);
      expect(errorLines).toEqual([]);
      const component = readFileSync(
        inKit("dist", "plain", "react", "Beta.tsx"),
        "utf8",
      );
      expect(component).toContain("m-0");
      expect(component).toContain("hover:font-bold");
    });

    it("warns of a style key naming a class of the stylesheet's styling that no node carries, and of no other", async () => {
      write(
        inKit("src", "components", "beta.styles.css"),
        ".beta {\n  margin: 0;\n}\n",
      );
      write(
        inKit("src", "components", "beta.ts"),
        readFileSync(inKit("src", "components", "beta.ts"), "utf8").replace(
          "naming: { part: 'title' },",
          "naming: { part: 'title' },\n          attributes: { style: { '.beta__title + &': { margin: '1rem' }, '&.is-open': { color: 'red' } } },",
        ),
      );
      configure(siblingStylings({}));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(errorLines).toEqual([
        "suit: src/components/beta.ts: warning: the style key '.beta__title + &' at children[0].children[0] names the class 'beta__title', which a node of the kit carries in the 'bem' styling the kit's styles are written for and none carries in this one, so its rule matches nothing here; write the rule as the node's own style or a variant arm's, which every styling names",
      ]);
    });

    it("reads the stylesheets of a default styling that names nothing by their literal classes", async () => {
      write(
        inKit("src", "components", "beta.ts"),
        `export default {
  type: 'component',
  name: 'Beta',
  children: [{ type: 'element', tag: 'div', attributes: { class: ['box'] } }],
};
`,
      );
      write(
        inKit("src", "components", "beta.styles.css"),
        ".box {\n  margin: 0;\n}\n",
      );
      configure({
        targets: ["react"],
        stylings: {
          plain: { styling: ["tailwind"] },
          bem: { styling: ["bem"] },
        },
      });
      await buildCommand(kitDirectory);
      expect(errorLines).toEqual([]);
      for (const styling of ["plain", "bem"]) {
        expect(
          readFileSync(inKit("dist", styling, "react", "Beta.css"), "utf8"),
        ).toMatch(/\.box \{\s*margin: 0;/);
      }
    });

    it("builds once the styling leaves the component out", async () => {
      configure(siblingStylings({ exclude: ["Beta"] }));
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error:"))).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      expect(existsSync(inKit("dist", "suit", "react", "Beta.tsx"))).toBe(
        false,
      );
      expect(existsSync(inKit("dist", "bem", "react", "Beta.css"))).toBe(true);
      const { errors } = await diagnoseKit(kitDirectory);
      expect(errors).toEqual([]);
    });

    it("diagnoses it per styling too", async () => {
      configure(siblingStylings({}));
      expect((await diagnoseKit(kitDirectory)).errors).toEqual([]);
      configure({
        targets: ["react"],
        stylings: {
          bem: { styling: ["bem"] },
          plain: { styling: ["tailwind"], tailwind: { convertStyles: true } },
        },
      });
      const { errors } = await diagnoseKit(kitDirectory);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^plain: src\/components\/beta\.ts: /);
    });
  });

  it("diagnoses each styling, naming it", async () => {
    write(
      inKit("src", "components", "beta.ts"),
      template("Beta", "beta").replace("['p-4']", "['not-a-utility']"),
    );
    configure();
    const { errors } = await diagnoseKit(kitDirectory);
    // Only the styling that converts utilities to CSS fails on one it
    // cannot convert.
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((line) => line.startsWith("semantic: "))).toBe(true);
    expect(errors[0]).toContain("src/components/beta.ts");
  });
});
