import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommand, diagnoseKit } from "../src/commands/build";
import { kitExportsOf } from "../src/kit-exports";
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

  it("writes the theme's variables as their utilities only in the styling that shares the theme", async () => {
    write(
      inKit("src", "styles", "theme.css"),
      "@theme { --color-primary: #123456; }",
    );
    write(
      inKit("src", "components", "alpha.ts"),
      `export default {
  type: 'component',
  name: 'Alpha',
  children: [
    {
      type: 'element',
      tag: 'div',
      attributes: { style: { backgroundColor: 'var(--color-primary)', color: 'var(--color-zinc-900)' } },
      children: [{ type: 'slot' }],
    },
  ],
};
`,
    );
    const utility = {
      styling: ["tailwind"],
      tailwind: {
        convertStyles: true,
        compiler: { theme: "src/styles/theme.css" },
      },
    };
    configure({
      targets: ["html"],
      stylings: {
        shared: { ...utility, shared: [{ source: "src/styles" }] },
        unshared: utility,
      },
    });
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    const alpha = (styling: string): string =>
      readFileSync(inKit("dist", styling, "html", "Alpha.html"), "utf8");
    expect(alpha("shared")).toContain('class="bg-primary text-zinc-900"');
    expect(alpha("unshared")).toContain(
      'class="bg-[var(--color-primary)] text-zinc-900"',
    );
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

  it("writes the naming module into each styling with a naming convention, and names the styling a driver needs it in", async () => {
    write(
      inKit("src", "drivers", "react", "Gamma.tsx"),
      "import { naming } from './naming';\n\nconst gamma = naming('Gamma');\n\nexport function Gamma() {\n  return <div className={gamma()} />;\n}\n",
    );
    configure();
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(
      readFileSync(inKit("dist", "semantic", "react", "naming.ts"), "utf8"),
    ).toContain("import { createBemNaming } from 'use-bem';");
    expect(existsSync(inKit("dist", "semantic", "html", "naming.ts"))).toBe(
      false,
    );
    expect(existsSync(inKit("dist", "utility", "react", "naming.ts"))).toBe(
      false,
    );
    expect(errorLines).toContain(
      "drivers/react/Gamma.tsx: error: imports './naming', the naming module the build writes only under a naming convention (bem or suit), which the styling 'utility' does not apply; under this styling the driver takes its classes some other way, such as from a prop or a constant of its own",
    );

    // Left out of the styling that has no naming convention, it builds.
    configure({
      stylings: {
        ...stylings,
        utility: { styling: ["tailwind"], exclude: ["Gamma"] },
      },
    });
    errorLines = [];
    process.exitCode = undefined;
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(manifest.components.Gamma.files.react.helpers).toEqual([
      { path: "dist/semantic/react/naming.ts", imports: ["use-bem"] },
    ]);
  });

  describe("a driver's own stylesheet", () => {
    /** Select's markup: its root named for the driver, with a part. */
    const selectVisual = `export default {
  type: 'component',
  name: 'SelectVisual',
  children: [
    {
      type: 'element',
      tag: 'div',
      naming: {
        component: 'Select',
        modifiers: ['compact'],
        setElsewhere: { states: ['open'] },
      },
      extensions: { tailwind: { classes: ['flex'] } },
      children: [{ type: 'element', tag: 'button', naming: { part: 'trigger' } }],
    },
  ],
};
`;
    const tokenStylesheet = `.app :--modifier(compact) > :--part(trigger) {
  padding: 0;
}

:--state(open) {
  & > :--part(trigger) {
    outline: 1px solid;
  }
}
`;
    const namingStylings = {
      semantic: { styling: ["bem"] },
      component: { styling: ["suit"] },
    };

    beforeEach(() => {
      write(inKit("src", "components", "select-visual.ts"), selectVisual);
      write(
        inKit("src", "drivers", "react", "Select.tsx"),
        "import './Select.css';\nimport { SelectVisual } from './SelectVisual';\n\nexport function Select() {\n  return <SelectVisual />;\n}\n",
      );
    });

    it("is written in each styling's naming convention, and recorded beside the driver", async () => {
      write(inKit("src", "drivers", "react", "Select.css"), tokenStylesheet);
      configure({ stylings: namingStylings });
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      expect(
        readFileSync(inKit("dist", "semantic", "react", "Select.css"), "utf8"),
      ).toBe(`.app .select--compact > .select__trigger {
  padding: 0;
}

.select--open {
  & > .select__trigger {
    outline: 1px solid;
  }
}
`);
      expect(
        readFileSync(inKit("dist", "component", "react", "Select.css"), "utf8"),
      ).toBe(`.app .Select--compact > .Select-trigger {
  padding: 0;
}

:where(.Select).is-open {
  & > .Select-trigger {
    outline: 1px solid;
  }
}
`);
      // The source is left as it is.
      expect(
        readFileSync(inKit("src", "drivers", "react", "Select.css"), "utf8"),
      ).toBe(tokenStylesheet);
      const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
      expect(manifest.components.Select.files.react.helpers).toEqual([
        { path: "dist/semantic/react/Select.css", imports: [] },
      ]);
      expect(
        manifest.stylings.component.components.Select.files.react.helpers,
      ).toEqual([{ path: "dist/component/react/Select.css", imports: [] }]);
    });

    it("is copied as it is when it holds no token, under any styling", async () => {
      const literal = ".select__trigger {\n  padding: 0;\n}\n";
      write(inKit("src", "drivers", "react", "Select.css"), literal);
      configure({
        stylings: { ...namingStylings, utility: { styling: ["tailwind"] } },
      });
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      for (const styling of ["semantic", "component", "utility"]) {
        expect(
          readFileSync(inKit("dist", styling, "react", "Select.css"), "utf8"),
        ).toBe(literal);
      }
    });

    it("is copied as it is when its only token is in a comment or a string, under any styling", async () => {
      const commented =
        '/* Was :--part(trigger). */\n.select__trigger::after {\n  content: ":--part(trigger)";\n}\n';
      write(inKit("src", "drivers", "react", "Select.css"), commented);
      configure({
        stylings: { ...namingStylings, utility: { styling: ["tailwind"] } },
      });
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      for (const styling of ["semantic", "component", "utility"]) {
        expect(
          readFileSync(inKit("dist", styling, "react", "Select.css"), "utf8"),
        ).toBe(commented);
      }
    });

    it("counts only the imports that load a generated component when finding the owner", async () => {
      // A type-only import and commented-out imports of Alpha leave
      // SelectVisual the one Visual the driver renders.
      write(
        inKit("src", "drivers", "react", "Select.tsx"),
        "import './Select.css';\nimport type { AlphaProps } from './Alpha';\n// import { Alpha } from './Alpha';\n/*\nimport { Alpha } from './Alpha';\n*/\nimport { SelectVisual } from './SelectVisual';\n\nexport function Select() {\n  return <SelectVisual />;\n}\n",
      );
      write(
        inKit("src", "drivers", "react", "Select.css"),
        ":--part(trigger) {\n  padding: 0;\n}\n",
      );
      configure({ stylings: namingStylings });
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      expect(
        readFileSync(inKit("dist", "semantic", "react", "Select.css"), "utf8"),
      ).toBe(".select__trigger {\n  padding: 0;\n}\n");
    });

    it("names a part, modifier or state the component does not declare, with its line", async () => {
      write(
        inKit("src", "drivers", "react", "Select.css"),
        ".app {\n  color: red;\n}\n\n:--part(trigger):--modifier(huge) {\n  gap: 0;\n}\n",
      );
      configure({ stylings: namingStylings });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      // Each styling's error names it, the component and how it was found.
      expect(errorLines).toContain(
        "drivers/react/Select.css: error: Under the styling 'semantic', its naming tokens are written for the component 'Select', which 'SelectVisual' names at its root, the generated component drivers/react/Select.tsx imports. The rule ':--part(trigger):--modifier(huge)' (line 5) holds a naming token that cannot be written: the naming token ':--modifier(huge)' names a modifier that is not declared for '.select__trigger'; no modifier is declared there",
      );
      expect(errorLines).toContain(
        "drivers/react/Select.css: error: Under the styling 'component', its naming tokens are written for the component 'Select', which 'SelectVisual' names at its root, the generated component drivers/react/Select.tsx imports. The rule ':--part(trigger):--modifier(huge)' (line 5) holds a naming token that cannot be written: the naming token ':--modifier(huge)' names a modifier that is not declared for '.Select-trigger'; no modifier is declared there",
      );
      expect(existsSync(inKit("dist", "semantic", "react", "Select.css"))).toBe(
        false,
      );
    });

    it("is written for the component the driver imports, whatever the driver is named", async () => {
      write(
        inKit("src", "components", "scroll-area-visual.ts"),
        `export default {
  type: 'component',
  name: 'ScrollAreaVisual',
  children: [
    {
      type: 'element',
      tag: 'div',
      naming: { component: 'ScrollArea', setElsewhere: { states: ['scrolling'] } },
      children: [{ type: 'element', tag: 'span', naming: { part: 'grip' } }],
    },
  ],
};
`,
      );
      write(
        inKit("src", "drivers", "react", "ScrollAreaDriver.tsx"),
        "import { ScrollAreaVisual } from './ScrollAreaVisual';\nimport './ScrollAreaDriver.css';\n\nexport function ScrollAreaDriver() {\n  return <ScrollAreaVisual />;\n}\n",
      );
      write(
        inKit("src", "drivers", "react", "ScrollAreaDriver.css"),
        ":--state(scrolling) :--part(grip) {\n  opacity: 1;\n}\n",
      );
      configure({ stylings: namingStylings });
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      expect(
        readFileSync(
          inKit("dist", "semantic", "react", "ScrollAreaDriver.css"),
          "utf8",
        ),
      ).toBe(
        ".scroll-area--scrolling .scroll-area__grip {\n  opacity: 1;\n}\n",
      );
      expect(
        readFileSync(
          inKit("dist", "component", "react", "ScrollAreaDriver.css"),
          "utf8",
        ),
      ).toBe(
        ":where(.ScrollArea).is-scrolling .ScrollArea-grip {\n  opacity: 1;\n}\n",
      );
    });

    it("falls back to the driver's own name when it imports no generated component", async () => {
      // Select imports no Visual, so its own name is the component, which
      // SelectVisual's root names.
      write(
        inKit("src", "drivers", "react", "Select.tsx"),
        "import './Select.css';\n\nexport function Select() {\n  return <div />;\n}\n",
      );
      write(
        inKit("src", "drivers", "react", "Select.css"),
        ":--part(trigger) {\n  padding: 0;\n}\n",
      );
      // Gamma's name names no template's root.
      write(
        inKit("src", "drivers", "react", "Gamma.tsx"),
        "import './Gamma.css';\nimport { Alpha } from './Alpha';\nimport { Beta } from './Beta';\n\nexport function Gamma() {\n  return <Alpha><Beta /></Alpha>;\n}\n",
      );
      write(
        inKit("src", "drivers", "react", "Gamma.css"),
        ":--part(icon) {\n  margin: 0;\n}\n",
      );
      configure({ stylings: namingStylings });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(
        readFileSync(inKit("dist", "semantic", "react", "Select.css"), "utf8"),
      ).toBe(".select__trigger {\n  padding: 0;\n}\n");
      expect(errorLines).toContain(
        "drivers/react/Gamma.css: error: holds naming tokens, and under the styling 'semantic' drivers/react/Gamma.tsx imports several components the kit builds from templates ('Alpha', 'Beta'), so they are written for the component the driver's own name gives, 'Gamma', which no template names at its root; import the one generated component whose names the tokens use, or give a template's root 'naming: { component: 'Gamma' }'",
      );
    });

    it("names the driver's own name as the component where a token fails under the fallback", async () => {
      write(
        inKit("src", "drivers", "react", "Select.tsx"),
        "import './Select.css';\n\nexport function Select() {\n  return <div />;\n}\n",
      );
      write(
        inKit("src", "drivers", "react", "Select.css"),
        ":--part(icon) {\n  margin: 0;\n}\n",
      );
      configure({ stylings: namingStylings });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(errorLines).toContain(
        "drivers/react/Select.css: error: Under the styling 'semantic', its naming tokens are written for the component 'Select', the driver's own name, since drivers/react/Select.tsx imports no component the kit builds from a template. The rule ':--part(icon)' (line 1) holds a naming token that cannot be written: the naming token ':--part(icon)' names a part that no node of '.select' has; its parts are 'trigger'",
      );
    });

    it("writes a part no node of the imported Visual has once its root names it set elsewhere", async () => {
      write(
        inKit("src", "drivers", "react", "Select.css"),
        ":--part(icon) {\n  margin: 0;\n}\n",
      );
      configure({ stylings: namingStylings });
      write(
        inKit("src", "components", "select-visual.ts"),
        selectVisual.replace(
          "setElsewhere: { states: ['open'] }",
          "setElsewhere: { states: ['open'], parts: { icon: {} } }",
        ),
      );
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      expect(
        readFileSync(inKit("dist", "semantic", "react", "Select.css"), "utf8"),
      ).toBe(".select__icon {\n  margin: 0;\n}\n");
    });

    it("names the file and the styling where a token has no naming convention to be written in", async () => {
      write(inKit("src", "drivers", "react", "Select.css"), tokenStylesheet);
      configure({
        stylings: { ...namingStylings, utility: { styling: ["tailwind"] } },
      });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(errorLines).toContain(
        "drivers/react/Select.css: error: holds naming tokens, which the build writes as classes only under a naming convention (bem or suit), and the styling 'utility' does not apply one; write the classes in the stylesheet itself, or keep the driver out of this styling",
      );

      // Left out of that styling with its driver, it builds.
      configure({
        stylings: {
          ...namingStylings,
          utility: { styling: ["tailwind"], exclude: ["Select"] },
        },
      });
      errorLines = [];
      process.exitCode = undefined;
      await buildCommand(kitDirectory);
      expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      expect(existsSync(inKit("dist", "utility", "react", "Select.css"))).toBe(
        false,
      );
    });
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

  it("places a target by its entry in every styling, ahead of each styling's key", async () => {
    configure({
      targets: [
        { target: "react", stylesheetPlacement: "separate-file" },
        "vue",
      ],
      stylesheetPlacement: "in-file",
      stylings: {
        semantic: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
        },
        utility: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
          stylesheetPlacement: "inline",
        },
      },
    });
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(inKit("dist", "semantic", "react", "Alpha.css"))).toBe(
      true,
    );
    expect(existsSync(inKit("dist", "semantic", "vue", "Alpha.css"))).toBe(
      false,
    );
    expect(
      readFileSync(inKit("dist", "semantic", "vue", "Alpha.vue"), "utf8"),
    ).toContain("<style");
    // The target's entry places react in the other styling too, ahead of
    // the styling's own key, which places vue.
    expect(existsSync(inKit("dist", "utility", "react", "Alpha.css"))).toBe(
      true,
    );
    expect(existsSync(inKit("dist", "utility", "vue", "Alpha.css"))).toBe(
      false,
    );
    const manifest = readJson(inKit("dist", "scaffold-ui-kit-manifest.json"));
    expect(manifest.targets).toEqual(["react", "vue"]);
    expect(manifest.targetStylesheetPlacements).toEqual({
      react: "separate-file",
      vue: "in-file",
    });
    expect(manifest.stylings.utility.targetStylesheetPlacements).toEqual({
      react: "separate-file",
      vue: "inline",
    });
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
        `The rule '.beta--large' (line 4 of ${relative(process.cwd(), inKit("src", "components", "beta.styles.css"))}) names '.beta--large', which the stylesheet's styling (bem) gives Beta and this build's styling (tailwind) gives no class for`,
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

describe("the exports a kit is missing", () => {
  // A kit scaffolded for react and vue in BEM, with the example components
  // and their stylesheets, then configured anew by each test.
  const threeStylings = {
    utility: { styling: ["tailwind"] },
    bem: { styling: ["bem"] },
    suit: { styling: ["suit"] },
  };
  let scaffoldedConfiguration: Record<string, unknown>;
  let scaffoldedExports: Record<string, string>;
  const packagePath = (): string => inKit("package.json");
  const readExports = (): Record<string, unknown> =>
    readJson(packagePath()).exports;
  const writeExports = (exports: Record<string, unknown>): void =>
    writeFileSync(
      packagePath(),
      JSON.stringify({ ...readJson(packagePath()), exports }, null, 2),
    );
  const reconfigure = (configuration: Record<string, unknown>): void => {
    const { styling: _styling, ...rest } = scaffoldedConfiguration;
    write(
      inKit("scaffold-ui-kit.json"),
      JSON.stringify({ ...rest, ...configuration }),
    );
  };
  const gapErrors = (): string[] =>
    errorLines.filter((line) => line.includes("no export reaches"));
  /** The entries of the printed block, as pasting them reads them. */
  const printedBlock = (): Record<string, string> => {
    const blocks = errorLines.filter((line) =>
      /add these \d+ entries to "exports"/.test(line),
    );
    expect(blocks).toHaveLength(1);
    const entries = blocks[0]
      .split("\n")
      .filter((line) => line.startsWith('  "'));
    return JSON.parse(`{\n${entries.join("\n")}\n}`);
  };
  /** Whether an exports target names a file the kit holds, or a pattern one matches. */
  const leadsToFile = (target: string): boolean => {
    const [prefix, suffix] = target.replace(/^\.\//, "").split("*");
    if (suffix === undefined) return existsSync(inKit(prefix));
    const directory = inKit(dirname(`${prefix}x`));
    return (
      existsSync(directory) &&
      readdirSync(directory, { recursive: true }).some((name) => {
        const path = `${dirname(`${prefix}x`)}/${String(name)}`;
        return path.startsWith(prefix) && path.endsWith(suffix);
      })
    );
  };
  /** Builds, pastes the printed block into exports, and builds again. */
  const pasteAndRebuild = async (): Promise<Record<string, string>> => {
    const block = printedBlock();
    for (const [key, target] of Object.entries(block)) {
      expect(leadsToFile(target), `${key}: ${target}`).toBe(true);
    }
    writeExports({ ...readExports(), ...block });
    errorLines = [];
    process.exitCode = undefined;
    await buildCommand(kitDirectory);
    expect(errorLines.filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    return block;
  };

  beforeEach(() => {
    rmSync(kitDirectory, { recursive: true, force: true });
    scaffoldKit({
      projectName: "styled-kit",
      parentDirectory,
      targets: ["react", "vue"],
      styling: ["bem"],
      includeExamples: true,
      includePreview: false,
      configurationFile: "scaffold-ui-kit.json",
    });
    scaffoldedConfiguration = readJson(inKit("scaffold-ui-kit.json"));
    expect(scaffoldedConfiguration.stylesheetLink).toBe("both");
    expect(scaffoldedConfiguration.add).toEqual({ ownership: "partial" });
    // Every target places its stylesheets beside its components, so each
    // gets the scaffolder's full set: linked, unlinked and stylesheets.
    scaffoldedConfiguration = {
      ...scaffoldedConfiguration,
      stylesheetPlacement: "separate-file",
    };
    reconfigure({ styling: ["bem"] });
    scaffoldedExports = kitExportsOf({
      targets: ["react", "vue"],
      linksBoth: true,
      stylesheets: true,
    });
    writeExports(scaffoldedExports);
    expect(Object.keys(scaffoldedExports)).toHaveLength(10);
  });

  it("prints no linked, unlinked or stylesheet entry for a target that keeps its styles in its files", async () => {
    // As initialize leaves it: vue in its style blocks, react beside.
    const { stylesheetPlacement: _placement, ...configuration } =
      scaffoldedConfiguration;
    scaffoldedConfiguration = configuration;
    reconfigure({ styling: ["bem"] });
    writeExports({ "./react": scaffoldedExports["./react"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(gapErrors()).toHaveLength(1);
    expect(printedBlock()).toEqual({
      "./react/unlinked": "./dist/react/unlinked/index.ts",
      "./react/unlinked/*": "./dist/react/*.tsx",
      "./react/*": "./dist/react/linked/*.ts",
      "./react/*.css": "./dist/react/*.css",
      "./vue": "./dist/vue/index.ts",
      "./vue/*": "./dist/vue/*",
    });
    await pasteAndRebuild();
  });

  it("prints every missing entry of every styling as one block, which makes the build pass once pasted", async () => {
    reconfigure({ stylings: threeStylings });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    // One error for the gaps, where each styling and target had its own.
    expect(gapErrors()).toHaveLength(1);
    expect(gapErrors()[0]).toMatch(
      /^package\.json: error: no export reaches \d+ pieces, such as dist\/utility\/react\/Button\.tsx, .*; add these 30 entries to "exports":\n/,
    );
    expect(
      errorLines.filter((line) => line.includes("builds only for full")),
    ).toHaveLength(1);
    // The scaffolder's ten entries, under each styling's name.
    const expected = Object.fromEntries(
      ["utility", "bem", "suit"].flatMap((styling) =>
        Object.entries(scaffoldedExports).map(([key, target]) => [
          key.replace(/^\.\//, `./${styling}/`),
          target.replace(/^\.\/dist\//, `./dist/${styling}/`),
        ]),
      ),
    );
    expect(printedBlock()).toEqual(expected);
    expect(existsSync(inKit("dist", "scaffold-ui-kit-manifest.json"))).toBe(
      false,
    );

    await pasteAndRebuild();
    expect(existsSync(inKit("dist", "scaffold-ui-kit-manifest.json"))).toBe(
      true,
    );
  });

  it("adds only what reaches the unreached pieces where an entry already works, and replaces only an entry that leads to no file", async () => {
    reconfigure({ stylings: threeStylings });
    const prefixed = (styling: string): Record<string, string> =>
      Object.fromEntries(
        Object.entries(scaffoldedExports).map(([key, target]) => [
          key.replace(/^\.\//, `./${styling}/`),
          target.replace(/^\.\/dist\//, `./dist/${styling}/`),
        ]),
      );
    // The bem styling exported in full; suit's react components but not
    // their stylesheets; utility's vue components under a key that leads
    // to no file.
    writeExports({
      ...prefixed("bem"),
      "./suit/react/unlinked/*": "./dist/suit/react/*.tsx",
      "./utility/vue/unlinked/*": "./dist/utility/vue/missing/*",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(gapErrors()).toHaveLength(1);
    expect(gapErrors()[0]).toContain(
      'add these 16 entries to "exports", in place of its "./utility/vue/unlinked/*", which leads to no file:',
    );
    const block = printedBlock();
    // Where nothing works, the scaffolder's set; where something does, only
    // the suggestion for what it leaves unreached.
    expect(block).toEqual({
      ...Object.fromEntries(
        Object.entries(prefixed("utility")).filter(([key]) =>
          key.startsWith("./utility/react"),
        ),
      ),
      ...Object.fromEntries(
        Object.entries(prefixed("utility")).filter(([key]) =>
          key.startsWith("./utility/vue"),
        ),
      ),
      ...Object.fromEntries(
        Object.entries(prefixed("suit")).filter(([key]) =>
          key.startsWith("./suit/vue"),
        ),
      ),
      "./suit/react/*.css": "./dist/suit/react/*.css",
    });
    await pasteAndRebuild();
  });

  it("names the stylings that failed before their exports were checked", async () => {
    write(
      inKit("src", "components", "broken.ts"),
      `export default {
  type: 'component',
  name: 'Broken',
  children: [
    {
      type: 'element',
      tag: 'div',
      extensions: { tailwind: { classes: ['not-a-utility'] } },
    },
  ],
};
`,
    );
    reconfigure({
      stylings: {
        ...threeStylings,
        bem: {
          styling: ["bem", "tailwind"],
          tailwind: { output: "styles" },
        },
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    const block = errorLines.find((line) => line.includes("add these"));
    expect(block).toBeDefined();
    expect(block!.split("\n")[1]).toMatch(/^ {2}"/);
    expect(
      errorLines.some((line) =>
        line.endsWith(
          "note: the 'bem' styling failed to build before its exports were checked, so it is not covered here",
        ),
      ),
    ).toBe(true);
    expect(
      Object.keys(printedBlock()).some((key) => key.startsWith("./bem/")),
    ).toBe(false);
  });

  it("prints the block for a kit of one styling that lacks several entries", async () => {
    writeExports({ "./react": scaffoldedExports["./react"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(gapErrors()).toHaveLength(1);
    expect(printedBlock()).toEqual(
      Object.fromEntries(
        Object.entries(scaffoldedExports).filter(([key]) => key !== "./react"),
      ),
    );
    await pasteAndRebuild();
  });

  it("keeps the working stylesheet entries of an scss kit, and exports the components beside them", async () => {
    reconfigure({ styling: ["bem"], stylingLanguage: "scss" });
    const stylesheets = {
      "./react/*.css": "./dist/stylesheets/*.css",
      "./vue/*.css": "./dist/stylesheets/*.css",
    };
    writeExports({ "./react": scaffoldedExports["./react"], ...stylesheets });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(gapErrors()).toHaveLength(1);
    expect(printedBlock()).toEqual({
      "./react/unlinked/*": "./dist/react/*.tsx",
      "./vue/unlinked/*": "./dist/vue/*",
    });
    await pasteAndRebuild();
    expect(readExports()).toMatchObject(stylesheets);
  });

  it("exports a compiled stylesheet directory by its own entry, keeping a working one", async () => {
    reconfigure({
      stylings: {
        bem: { styling: ["bem"], compiledStylesheetDirectory: "dist/css-bem" },
        suit: {
          styling: ["suit"],
          compiledStylesheetDirectory: "dist/css-suit",
        },
      },
      stylingLanguage: "scss",
    });
    writeExports({ "./css-bem/*.css": "./dist/css-bem/*.css" });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    const block = printedBlock();
    // No entry for a stylesheet beside the components, which has none.
    expect(Object.keys(block).filter((key) => key.endsWith(".css"))).toEqual([
      "./css-suit/*.css",
    ]);
    // The suit styling, which nothing reaches, gets the scaffolder's set;
    // the bem styling, whose stylesheets are reached, only its components.
    expect(Object.keys(block)).toEqual([
      "./suit/react",
      "./suit/react/unlinked",
      "./suit/react/unlinked/*",
      "./suit/react/*",
      "./suit/vue",
      "./suit/vue/unlinked",
      "./suit/vue/unlinked/*",
      "./suit/vue/*",
      "./bem/react/unlinked/*",
      "./bem/vue/unlinked/*",
      "./css-suit/*.css",
    ]);
    await pasteAndRebuild();
    expect(readExports()["./css-bem/*.css"]).toBe("./dist/css-bem/*.css");
  });

  it("keeps a conditional entry that works, and adds what it leaves unreached", async () => {
    reconfigure({ styling: ["bem"] });
    const conditional = {
      types: "./dist/react/*.tsx",
      default: "./dist/react/*.tsx",
    };
    writeExports({ "./react/unlinked/*": conditional });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    const block = printedBlock();
    expect(block["./react/unlinked/*"]).toBeUndefined();
    expect(block).toEqual({
      "./react/*.css": "./dist/react/*.css",
      ...Object.fromEntries(
        Object.entries(scaffoldedExports).filter(([key]) =>
          key.startsWith("./vue"),
        ),
      ),
    });
    await pasteAndRebuild();
    expect(readExports()["./react/unlinked/*"]).toEqual(conditional);
  });

  for (const stylesheetLink of ["none", undefined] as const) {
    it(`prints the scaffolder's entries for stylesheetLink ${stylesheetLink ?? "left out"} under stylings`, async () => {
      const { stylesheetLink: _link, ...configuration } =
        scaffoldedConfiguration;
      scaffoldedConfiguration = configuration;
      reconfigure({
        stylings: { bem: threeStylings.bem, suit: threeStylings.suit },
        ...(stylesheetLink === undefined ? {} : { stylesheetLink }),
      });
      writeExports({});
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      const block = printedBlock();
      expect(Object.keys(block)).toEqual(
        ["bem", "suit"].flatMap((styling) =>
          ["react", "vue"].flatMap((target) => [
            `./${styling}/${target}`,
            `./${styling}/${target}/*`,
            `./${styling}/${target}/*.css`,
          ]),
        ),
      );
      await pasteAndRebuild();
    });
  }
});
