import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommand } from "../src/commands/build";
import { importCommand, kitConventionOf } from "../src/commands/import";
import { createProgram } from "../src/program";
import { scaffoldKit } from "../src/scaffold";

const packageDirectory = join(__dirname, "..");

let parentDirectory: string;
let kitDirectory: string;
let componentsDirectory: string;
let htmlPath: string;
let cssPath: string;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  parentDirectory = mkdtempSync(join(packageDirectory, ".test-build-import-"));
  scaffoldKit({
    projectName: "import-kit",
    parentDirectory,
    targets: ["react", "vue", "svelte", "html"],
    styling: ["bem"],
    includeExamples: false,
    configurationFile: "scaffold-ui-kit.json",
  });
  kitDirectory = join(parentDirectory, "import-kit");
  componentsDirectory = join(kitDirectory, "src", "components");
  configure({ naming: { namespace: "mk" } });
  htmlPath = join(parentDirectory, "alert.html");
  cssPath = join(parentDirectory, "alert.css");
  writeFileSync(
    htmlPath,
    '<div class="mk-alert mk-alert--filled" role="alert">\n  <p class="mk-alert__title">Saved</p>\n</div>\n',
  );
  writeFileSync(
    cssPath,
    ".mk-alert { padding: 1rem; }\n.mk-alert--filled { color: white; }\n.mk-alert__title { margin: 0; }\n",
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(parentDirectory, { recursive: true, force: true });
  process.exitCode = undefined;
});

function configure(changes: Record<string, unknown>): void {
  const configurationPath = join(kitDirectory, "scaffold-ui-kit.json");
  writeFileSync(
    configurationPath,
    JSON.stringify({
      ...JSON.parse(readFileSync(configurationPath, "utf8")),
      ...changes,
    }),
  );
}

const logLines = (): string[] =>
  vi.mocked(console.log).mock.calls.map(([line]) => String(line));

const errorLines = (): string[] =>
  vi.mocked(console.error).mock.calls.map(([line]) => String(line));

describe("kitConventionOf", () => {
  it("is the kit's first naming convention with its options and the naming block", () => {
    expect(
      kitConventionOf({
        name: "kit",
        targets: ["react"],
        styling: ["tailwind", "suit"],
        suit: { casing: { modifier: "kebab" } },
        naming: { namespace: "mk" },
      }),
    ).toEqual({
      convention: "suit",
      options: { casing: { modifier: "kebab" }, namespace: "mk" },
    });
  });

  it("is none for a kit without one", () => {
    expect(
      kitConventionOf({
        name: "kit",
        targets: ["react"],
        styling: ["tailwind"],
      }),
    ).toBe("none");
  });
});

describe("import", () => {
  it("writes the template into src/components, read with the kit's convention", async () => {
    await importCommand(htmlPath, { stylesheet: cssPath }, kitDirectory);

    expect(process.exitCode).toBeUndefined();
    const module = readFileSync(join(componentsDirectory, "alert.ts"), "utf8");
    expect(module).toContain('name: "Alert",');
    expect(module).toContain('modifiers: ["filled"],');
    expect(module).toContain('part: "title",');
    // The kit's namespace gives the class; no name is written for it.
    expect(module).not.toContain("mk");
    expect(
      readFileSync(join(componentsDirectory, "alert.styles.css"), "utf8"),
    ).toBe(readFileSync(cssPath, "utf8"));
    expect(logLines().slice(0, 3)).toEqual([
      "wrote src/components/alert.ts",
      "wrote src/components/alert.styles.css",
      "Alert: 0 left for a person, 0 guessed, 1 inferred",
    ]);
  });

  it("gives a template the kit builds for every target, classes as in the HTML", async () => {
    await importCommand(htmlPath, { stylesheet: cssPath }, kitDirectory);
    await buildCommand(kitDirectory);

    expect(errorLines().filter((line) => line.startsWith("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    const html = readFileSync(
      join(kitDirectory, "dist", "html", "Alert.html"),
      "utf8",
    );
    expect(html).toContain(
      '<div class="mk-alert mk-alert--filled" role="alert"\n  ><p class="mk-alert__title">Saved</p\n></div>',
    );
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Alert.css"), "utf8"),
    ).toContain(".mk-alert__title {\n  margin: 0;\n}");
    for (const file of [
      "react/Alert.tsx",
      "vue/Alert.vue",
      "svelte/Alert.svelte",
    ]) {
      expect(existsSync(join(kitDirectory, "dist", file))).toBe(true);
    }
  });

  it("writes the styles into the template with styles inline", async () => {
    await importCommand(
      htmlPath,
      { stylesheet: cssPath, styles: "inline", report: true },
      kitDirectory,
    );

    expect(existsSync(join(componentsDirectory, "alert.styles.css"))).toBe(
      false,
    );
    expect(
      readFileSync(join(componentsDirectory, "alert.ts"), "utf8"),
    ).toContain('padding: "1rem",');
    expect(
      readFileSync(join(componentsDirectory, "alert.import.md"), "utf8"),
    ).toContain("# Import report: Alert");
  });

  it("keeps every class as written in a kit without a naming convention", async () => {
    configure({ styling: [], naming: undefined });
    await importCommand(htmlPath, {}, kitDirectory);

    expect(
      readFileSync(join(componentsDirectory, "alert.ts"), "utf8"),
    ).toContain('class: ["mk-alert", "mk-alert--filled"],');
    expect(logLines()).toContain(
      "Alert: the kit applies no naming convention, so every class is kept as written",
    );
  });

  it("does not overwrite an existing template without force", async () => {
    writeFileSync(join(componentsDirectory, "alert.ts"), "mine");

    await importCommand(htmlPath, {}, kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines()).toEqual([
      "error: src/components/alert.ts already exists; pass --force to overwrite, or import under another --name",
    ]);
    expect(readFileSync(join(componentsDirectory, "alert.ts"), "utf8")).toBe(
      "mine",
    );

    process.exitCode = undefined;
    await importCommand(htmlPath, { force: true }, kitDirectory);
    expect(process.exitCode).toBeUndefined();

    process.exitCode = undefined;
    await importCommand(htmlPath, { name: "Notice" }, kitDirectory);
    expect(existsSync(join(componentsDirectory, "notice.ts"))).toBe(true);
  });

  it("refuses when the component has a template in another format", async () => {
    writeFileSync(join(componentsDirectory, "alert.json"), "{}");

    await importCommand(htmlPath, { force: true }, kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines()).toEqual([
      "error: The kit already has a template of Alert, src/components/alert.json; remove it, or import under another --name",
    ]);
  });

  it("fails outside a kit and for a missing file", async () => {
    await importCommand(htmlPath, {}, parentDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines()[0]).toMatch(/^error: /);

    await importCommand(join(parentDirectory, "none.html"), {}, kitDirectory);
    expect(errorLines()[1]).toMatch(/^error: No HTML file found at /);
  });

  it("reads the engine's annotations only with engineAnnotations", async () => {
    writeFileSync(
      htmlPath,
      '<!-- on click: opens the modal --><div class="mk-alert">{{ text }}</div>',
    );
    await importCommand(htmlPath, {}, kitDirectory);
    const plain = readFileSync(join(componentsDirectory, "alert.ts"), "utf8");
    expect(plain).toContain('content: "on click: opens the modal",');
    expect(plain).toContain('content: "{{ text }}",');

    await importCommand(
      htmlPath,
      { engineAnnotations: true, force: true },
      kitDirectory,
    );
    expect(
      readFileSync(join(componentsDirectory, "alert.ts"), "utf8"),
    ).toContain('handler: "opens the modal",');
  });

  it("checks its result in the kit's styling layer, and takes a stylesheet out of that layer", async () => {
    configure({
      stylingLayer: {
        name: "mk.components",
        order: ["mk.theme", "mk.components"],
      },
      stylesheetPlacement: "separate-file",
    });
    writeFileSync(
      cssPath,
      "@layer mk.theme, mk.components;\n\n@layer mk.components {\n  .mk-alert {\n    padding: 1rem;\n  }\n}\n",
    );
    await importCommand(htmlPath, { stylesheet: cssPath }, kitDirectory);
    expect(
      readFileSync(join(componentsDirectory, "alert.styles.css"), "utf8"),
    ).toBe(".mk-alert {\n  padding: 1rem;\n}\n");

    await buildCommand(kitDirectory);
    const built = readFileSync(
      join(kitDirectory, "dist", "html", "Alert.css"),
      "utf8",
    );
    expect(built.match(/@layer mk\.components \{/g)).toHaveLength(1);
    expect(built).toContain("@layer mk.components {\n  .mk-alert {");
  });

  it("refuses a stylesheet whose layers are not the kit's, naming both", async () => {
    configure({ stylingLayer: "mk.components" });
    writeFileSync(cssPath, "@layer other { .mk-alert { padding: 1rem; } }");
    await importCommand(htmlPath, { stylesheet: cssPath }, kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines()[0]).toContain(
      "cascade layers of its own (other), and the build wraps the component's rules in the layer 'mk.components'",
    );
    expect(existsSync(join(componentsDirectory, "alert.ts"))).toBe(false);
  });

  it("says where a stylesheet outside the kit is resolved when it does not compile", async () => {
    const scssPath = join(parentDirectory, "alert.scss");
    writeFileSync(
      scssPath,
      '@use "pkg:elsewhere/tokens" as *;\n.mk-alert { gap: $gap; }',
    );
    await importCommand(htmlPath, { stylesheet: scssPath }, kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errorLines().at(-1)).toContain(
      `the stylesheet lies outside the kit, and its imports are resolved against the kit: 'pkg:' URLs through the package.json of ${kitDirectory}`,
    );
  });

  it("is a command of the program, run in the working directory", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(kitDirectory);
    await createProgram().parseAsync([
      "node",
      "scaffold-ui-kit",
      "import",
      htmlPath,
      "--stylesheet",
      cssPath,
      "--name",
      "Banner",
      "--report",
    ]);

    expect(process.exitCode).toBeUndefined();
    for (const file of ["banner.ts", "banner.styles.css", "banner.import.md"]) {
      expect(existsSync(join(componentsDirectory, file))).toBe(true);
    }
    // The class is not the name's, so the root names its component.
    expect(
      readFileSync(join(componentsDirectory, "banner.ts"), "utf8"),
    ).toContain('component: "Alert",');
  });
});
