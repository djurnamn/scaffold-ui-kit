import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCommand, diagnoseKit } from "../src/commands/build";
import type { TargetName } from "../src/configuration";
import {
  PER_TARGET_PLACEMENT_CONSUMER_CLI,
  rangeSatisfies,
  scaffoldKit,
} from "../src/scaffold";

// Kits are scaffolded inside the package directory (not the OS tmpdir) so
// the example templates' `@js-template-engine/types` import resolves
// through the workspace's node_modules when jiti loads them.
const packageDirectory = join(__dirname, "..");

let parentDirectory: string;
let kitDirectory: string;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  parentDirectory = mkdtempSync(join(packageDirectory, ".test-build-"));
  scaffoldKit({
    projectName: "built-kit",
    parentDirectory,
    targets: ["react", "vue", "svelte", "html"],
    styling: ["bem", "tailwind"],
    includeExamples: true,
    // JSON, so a test can rewrite the configuration it builds with.
    configurationFile: "scaffold-ui-kit.json",
  });
  kitDirectory = join(parentDirectory, "built-kit");
  // The tests build this Tailwind kit with stylesheets, so its components
  // carry style blocks, those of the examples of a kit without Tailwind, and
  // it publishes them.
  for (const example of ["button.ts", "card.ts"]) {
    copyFileSync(
      join(packageDirectory, "assets", "components", example),
      join(kitDirectory, "src", "components", example),
    );
  }
  const packagePath = join(kitDirectory, "package.json");
  const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
  manifest.exports = {
    ...manifest.exports,
    "./react/*.css": "./dist/react/*.css",
    "./stylesheets/*.css": "./dist/stylesheets/*.css",
  };
  writeFileSync(packagePath, JSON.stringify(manifest, null, 2));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(parentDirectory, { recursive: true, force: true });
  process.exitCode = undefined;
});

describe("a freshly scaffolded kit", () => {
  /** The files one `exports` target leads to, relative to the kit root. */
  const filesOfExport = (directory: string, target: string): string[] => {
    if (!target.includes("*")) {
      return existsSync(join(directory, target)) ? [target] : [];
    }
    const [before, after] = target.split("*");
    const walk = (current: string): string[] =>
      readdirSync(join(directory, current), { withFileTypes: true }).flatMap(
        (entry) =>
          entry.isDirectory()
            ? walk(`${current}/${entry.name}`)
            : [`${current}/${entry.name}`],
      );
    return walk("./dist").filter(
      (file) => file.startsWith(before) && file.endsWith(after),
    );
  };

  it.each([
    [["react", "vue", "svelte", "html"], ["bem"]],
    [["react", "vue", "svelte", "html"], []],
    [["react"], ["bem"]],
    [["vue"], []],
    [["svelte"], ["bem"]],
    [["html"], ["bem"]],
    [["react", "vue", "svelte", "html"], ["tailwind"]],
    [["react"], ["bem", "tailwind"]],
    [["react", "vue", "svelte", "html"], ["suit"]],
    [["react"], ["suit", "tailwind"]],
  ] as const)(
    "builds %j styled %j without a warning, its exports all leading to files",
    async (targets, styling) => {
      scaffoldKit({
        projectName: "fresh-kit",
        parentDirectory,
        targets: [...targets],
        styling: [...styling],
        includeExamples: true,
        includePreview: false,
        configurationFile: "scaffold-ui-kit.json",
      });
      const directory = join(parentDirectory, "fresh-kit");
      vi.mocked(console.error).mockClear();
      await buildCommand(directory);
      expect(vi.mocked(console.error).mock.calls).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      const { exports: kitExports = {} } = JSON.parse(
        readFileSync(join(directory, "package.json"), "utf8"),
      ) as { exports?: Record<string, string> };
      // A Tailwind kit exports the stylesheets its components get once
      // its utilities convert to CSS, so turning that on needs no export.
      const awaitsStylesheets = (key: string): boolean =>
        (styling as readonly string[]).includes("tailwind") &&
        key.endsWith("/*.css");
      const dangling = Object.entries(kitExports).filter(
        ([key, target]) =>
          filesOfExport(directory, target).length === 0 &&
          !awaitsStylesheets(key),
      );
      expect(dangling).toEqual([]);
    },
  );
  describe("styled with Tailwind classes, once its utilities convert to CSS", () => {
    const scaffoldConverted = (configuration: object): string => {
      scaffoldKit({
        projectName: "fresh-kit",
        parentDirectory,
        targets: ["react", "vue"],
        styling: ["tailwind"],
        includeExamples: false,
        includePreview: false,
        configurationFile: "scaffold-ui-kit.json",
      });
      const directory = join(parentDirectory, "fresh-kit");
      mkdirSync(join(directory, "src", "components"), { recursive: true });
      writeFileSync(
        join(directory, "src", "components", "button.ts"),
        [
          "export default {",
          "  type: 'component',",
          "  name: 'Button',",
          "  props: { label: { type: 'string', required: true } },",
          "  children: [",
          "    {",
          "      type: 'element',",
          "      tag: 'button',",
          "      attributes: { class: ['button'], type: 'button' },",
          "      extensions: {",
          "        tailwind: { classes: ['inline-flex', 'px-4', 'bg-zinc-900'] },",
          "      },",
          "      children: [{ type: 'text', expression: 'label' }],",
          "    },",
          "  ],",
          "};",
          "",
        ].join("\n"),
      );
      // The configuration as a kit author rewrites it, without the
      // scaffolded add block.
      writeFileSync(
        join(directory, "scaffold-ui-kit.json"),
        JSON.stringify({
          name: "fresh-kit",
          targets: ["react", "vue"],
          styling: ["tailwind"],
          tailwind: { output: "styles" },
          stylesheetPlacement: "separate-file",
          ...configuration,
        }),
      );
      vi.mocked(console.error).mockClear();
      return directory;
    };
    const messages = (): string[] =>
      vi.mocked(console.error).mock.calls.map((call) => String(call[0]));

    it("reaches each component stylesheet through the scaffolded exports", async () => {
      const directory = scaffoldConverted({ stylesheetLink: "both" });
      await buildCommand(directory);
      expect(process.exitCode).toBeUndefined();
      expect(messages()).toEqual([]);
      const manifest = JSON.parse(
        readFileSync(
          join(directory, "dist", "scaffold-ui-kit-manifest.json"),
          "utf8",
        ),
      );
      expect(manifest.ownership).toBe("partial");
      expect(manifest.components.Button.files.react.css.import).toBe(
        "fresh-kit/react/Button.css",
      );
    });

    it("says why the manifest records partial ownership when each component links its own stylesheet", async () => {
      const directory = scaffoldConverted({});
      await buildCommand(directory);
      expect(process.exitCode).toBeUndefined();
      expect(
        messages().filter((line) => line.includes("no export reaches")),
      ).toEqual([]);
      expect(messages()).toEqual([
        'scaffold-ui-kit.json: warning: every piece is exported, so the manifest records add.ownership "partial"; under add.ownership "partial" with stylesheetLink "component", a consumer who owns only a component\'s stylesheet imports the component from the package, which loads the kit\'s stylesheet too, beside their copy; set stylesheetLink to "both" so the package offers the component unlinked, or set add.ownership to "full" to have a consumer copy a component with its stylesheet',
      ]);
    });
  });
});

describe("the example components of a kit named with SUIT CSS", () => {
  it("build with SUIT CSS classes in every target", async () => {
    scaffoldKit({
      projectName: "fresh-kit",
      parentDirectory,
      targets: ["react", "vue", "svelte", "html"],
      styling: ["suit"],
      includeExamples: true,
      includePreview: false,
      configurationFile: "scaffold-ui-kit.json",
    });
    const directory = join(parentDirectory, "fresh-kit");
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    const emitted = (target: string, file: string): string =>
      readFileSync(join(directory, "dist", target, file), "utf8");
    expect(emitted("html", "Card.html")).toContain('<article class="Card"');
    expect(emitted("html", "Card.html")).toContain('class="Card-header"');
    expect(emitted("html", "Card.css")).toContain(".Card-title {");
    expect(emitted("html", "Button.css")).toContain(
      ".Button--secondary {\n  background-color: #e5e7eb;",
    );
    expect(emitted("vue", "Button.vue")).toContain(
      "'Button--secondary': variant === 'secondary'",
    );
    expect(emitted("react", "Button.tsx")).toContain("'Button'");
    const manifest = JSON.parse(
      emitted(".", "scaffold-ui-kit-manifest.json"),
    ) as { styling: unknown; bem?: unknown; suit?: unknown; naming?: unknown };
    expect(manifest.styling).toEqual([{ name: "suit", classKind: "semantic" }]);
    expect(manifest.bem).toBeUndefined();
    expect(manifest.suit).toEqual({
      casing: {
        componentName: "pascal",
        descendantName: "camel",
        modifier: "camel",
        state: "camel",
      },
    });
    expect(manifest.naming).toEqual({ root: "named-components" });
  });
});

describe("the example components of a kit styled with Tailwind, converted to CSS", () => {
  it.each([
    [
      ["tailwind"],
      ['[data-jte-button-0="Button"]', '[data-jte-button-1="Button"]'],
    ],
    [
      ["bem", "tailwind"],
      [".button--primary", ".button--secondary"],
    ],
    [
      ["suit", "tailwind"],
      [".Button--primary", ".Button--secondary"],
    ],
  ] as const)(
    "build styled %j under tailwind.output 'styles', each variant arm a rule",
    async (styling, [primary, secondary]) => {
      scaffoldKit({
        projectName: "fresh-kit",
        parentDirectory,
        targets: ["react", "vue", "svelte"],
        styling: [...styling],
        includeExamples: true,
        includePreview: false,
        configurationFile: "scaffold-ui-kit.json",
      });
      const directory = join(parentDirectory, "fresh-kit");
      const path = join(directory, "scaffold-ui-kit.json");
      const configuration = JSON.parse(readFileSync(path, "utf8"));
      writeFileSync(
        path,
        JSON.stringify({ ...configuration, tailwind: { output: "styles" } }),
      );
      vi.mocked(console.error).mockClear();
      await buildCommand(directory);
      const messages = vi
        .mocked(console.error)
        .mock.calls.map((call) => String(call[0]));
      expect(messages.filter((line) => line.includes("error"))).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      // React places its stylesheet beside the component by default.
      const button = readFileSync(
        join(directory, "dist", "react", "Button.css"),
        "utf8",
      );
      expect(button).toContain(`${primary} {\n  background-color:`);
      expect(button).toContain(`${secondary} {\n  background-color:`);
      expect(button).not.toContain("bg-gray-200");
      // Each arm's rule has the one selector its styling gives it.
      if (!(styling as readonly string[]).includes("bem")) {
        expect(button).not.toContain("button--primary");
      }
    },
  );
});

describe("the example components of a kit with stylesheets", () => {
  it.each([[["bem"]], [[]]] as const)(
    "build styled %j with each variant's rule and each part's rule in its stylesheet",
    async (styling) => {
      scaffoldKit({
        projectName: "fresh-kit",
        parentDirectory,
        targets: ["react", "vue", "svelte", "html"],
        styling: [...styling],
        includeExamples: true,
        includePreview: false,
        configurationFile: "scaffold-ui-kit.json",
      });
      const directory = join(parentDirectory, "fresh-kit");
      vi.mocked(console.error).mockClear();
      await buildCommand(directory);
      expect(vi.mocked(console.error).mock.calls).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      const emitted = (target: string, file: string): string =>
        readFileSync(join(directory, "dist", target, file), "utf8");
      // Each target places a component's styles by its default: React and
      // html beside the component, Vue and Svelte in its own file.
      const styles = (target: string, name: string): string =>
        emitted(
          target,
          `${name}.${{ react: "css", vue: "vue", svelte: "svelte", html: "css" }[target]}`,
        );
      for (const target of ["react", "vue", "svelte", "html"]) {
        const button = styles(target, "Button");
        expect(button, target).toContain(".button {\n  cursor: pointer;");
        expect(button, target).toContain(
          ".button--primary {\n  background-color: #4f46e5;",
        );
        expect(button, target).toContain(
          ".button--secondary {\n  background-color: #e5e7eb;",
        );
        const card = styles(target, "Card");
        for (const rule of [".card {", ".card__header {", ".card__body {"]) {
          expect(card, target).toContain(rule);
        }
      }
      expect(emitted("react", "Button.tsx")).toContain(
        "(variant === 'secondary' ? ' button--secondary' : '')",
      );
      expect(emitted("vue", "Button.vue")).toContain(
        "'button--secondary': variant === 'secondary'",
      );
      expect(emitted("svelte", "Button.svelte")).toContain(
        "class:button--secondary={variant === 'secondary'}",
      );
    },
  );
});

describe("the example components of a kit styled with Tailwind", () => {
  it.each([
    [["react", "vue", "svelte", "html"], ["tailwind"]],
    [
      ["react", "vue", "svelte"],
      ["bem", "tailwind"],
    ],
  ] as const)(
    "build for %j styled %j with no style block in any component",
    async (targets, styling) => {
      scaffoldKit({
        projectName: "fresh-kit",
        parentDirectory,
        targets: [...targets],
        styling: [...styling],
        includeExamples: true,
        includePreview: false,
        configurationFile: "scaffold-ui-kit.json",
      });
      const directory = join(parentDirectory, "fresh-kit");
      vi.mocked(console.error).mockClear();
      await buildCommand(directory);
      expect(vi.mocked(console.error).mock.calls).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      const componentFiles: Array<[string, string]> = [
        ["react", "Button.tsx"],
        ["react", "Card.tsx"],
        ["vue", "Button.vue"],
        ["vue", "Card.vue"],
        ["svelte", "Button.svelte"],
        ["svelte", "Card.svelte"],
      ];
      for (const [target, file] of componentFiles) {
        const emitted = readFileSync(
          join(directory, "dist", target, file),
          "utf8",
        );
        expect(emitted).not.toContain("<style");
      }
      const button = readFileSync(
        join(directory, "dist", "react", "Button.tsx"),
        "utf8",
      );
      expect(button).toContain("px-4");
      expect(button).toMatch(
        /\(variant === 'secondary' \? ' (button--secondary )?bg-gray-200 text-gray-900' : ''\)/,
      );
    },
  );
});

describe("the stylesheet index of a css kit", () => {
  let directory: string;
  beforeEach(() => {
    scaffoldKit({
      projectName: "css-kit",
      parentDirectory,
      targets: ["react", "vue", "svelte", "html"],
      styling: ["bem"],
      includeExamples: true,
      includePreview: false,
      configurationFile: "scaffold-ui-kit.json",
    });
    directory = join(parentDirectory, "css-kit");
    // Every target writes its stylesheets beside its components, so each
    // gets an index.
    const path = join(directory, "scaffold-ui-kit.json");
    writeFileSync(
      path,
      JSON.stringify({
        ...JSON.parse(readFileSync(path, "utf8")),
        stylesheetPlacement: "separate-file",
      }),
    );
  });
  const emitted = (...segments: string[]): string =>
    readFileSync(join(directory, "dist", ...segments), "utf8");
  const configure = (extra: Record<string, unknown>): void => {
    const path = join(directory, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...configuration, ...extra }));
  };

  it("imports every component sheet of each target, sorted, for one link", async () => {
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    for (const target of ["react", "vue", "svelte", "html"]) {
      expect(emitted(target, "_index.css"), target).toBe(
        [
          "/* Generated by scaffold-ui-kit build - do not edit.",
          " * Every component stylesheet of this target, for a page that links them all. */",
          "",
          '@import "./Button.css";',
          '@import "./Card.css";',
          "",
        ].join("\n"),
      );
      expect(
        existsSync(join(directory, "dist", target, "_index.scss")),
        target,
      ).toBe(false);
    }
    // Neither the manifest nor a consumer's copy has a use for it: it is
    // the package's, linked from where the build wrote it.
    expect(emitted("scaffold-ui-kit-manifest.json")).not.toContain("_index");
  });

  it("states the declared layer order ahead of its imports", async () => {
    configure({
      stylingLayer: {
        name: "kit.components",
        order: ["kit.base", "kit.components"],
      },
    });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    expect(emitted("html", "_index.css")).toContain(
      '\n\n@layer kit.base, kit.components;\n@import "./Button.css";\n@import "./Card.css";\n',
    );
  });

  it("states no order for a layer without one", async () => {
    configure({ stylingLayer: "kit.components" });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    expect(emitted("react", "_index.css")).not.toContain("@layer");
  });

  it("keeps a failed component's entry while its sheet is there, and drops it once it is gone", async () => {
    await buildCommand(directory);
    const card = join(directory, "src", "components", "card.ts");
    rmSync(card);
    writeFileSync(
      join(directory, "src", "components", "card.json"),
      JSON.stringify({ type: "nonsense" }),
    );
    await buildCommand(directory);
    expect(process.exitCode).toBe(1);
    expect(emitted("react", "_index.css")).toContain(
      '@import "./Button.css";\n@import "./Card.css";\n',
    );

    rmSync(join(directory, "dist", "react", "Card.css"));
    await buildCommand(directory);
    expect(emitted("react", "_index.css")).toContain('@import "./Button.css";');
    expect(emitted("react", "_index.css")).not.toContain("Card");
  });

  it("fails the build when a driver collides with it", async () => {
    const driver = join(directory, "src", "drivers", "vue", "_index.css");
    mkdirSync(dirname(driver), { recursive: true });
    writeFileSync(driver, "/* a driver */\n");
    await buildCommand(directory);
    expect(process.exitCode).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      "drivers/vue/_index.css: error: collides with the target's stylesheet index the build writes at dist/vue/_index.css; rename the driver",
    );
  });
});

describe("a kit placing each target's stylesheets on their own", () => {
  let directory: string;
  beforeEach(() => {
    scaffoldKit({
      projectName: "placed-kit",
      parentDirectory,
      targets: ["react", "vue", "svelte"],
      styling: ["bem"],
      includeExamples: true,
      includePreview: false,
      configurationFile: "scaffold-ui-kit.json",
    });
    directory = join(parentDirectory, "placed-kit");
  });
  const emitted = (...segments: string[]): string =>
    readFileSync(join(directory, "dist", ...segments), "utf8");
  const emits = (...segments: string[]): boolean =>
    existsSync(join(directory, "dist", ...segments));
  const configure = (extra: Record<string, unknown>): void => {
    const path = join(directory, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(
      path,
      JSON.stringify({
        ...configuration,
        // Each component links its own stylesheet, where it has one.
        stylesheetLink: "component",
        add: { ownership: "full" },
        ...extra,
      }),
    );
  };

  it("places each target's stylesheets by its default, as initialize leaves them", async () => {
    await buildCommand(directory);
    expect(vi.mocked(console.error).mock.calls).toEqual([]);
    expect(process.exitCode).toBeUndefined();

    // React: a stylesheet beside the component, linked and unlinked.
    expect(emitted("react", "Button.css")).toContain(".button");
    expect(emitted("react", "Button.tsx")).not.toContain("<style");
    expect(emitted("react", "_index.css")).toContain('@import "./Button.css";');
    expect(emits("react", "linked", "Button.ts")).toBe(true);
    expect(emits("react", "unlinked", "index.ts")).toBe(true);

    // Vue and Svelte: the styles in the component's own style block, which
    // builds as under stylesheetLink 'component'.
    for (const [target, file] of [
      ["vue", "Button.vue"],
      ["svelte", "Button.svelte"],
    ]) {
      expect(emitted(target, file), target).toContain("<style");
      expect(emitted(target, file), target).toContain(".button");
      expect(emits(target, "Button.css"), target).toBe(false);
      expect(emits(target, "_index.css"), target).toBe(false);
      expect(emits(target, "linked"), target).toBe(false);
      expect(emits(target, "unlinked"), target).toBe(false);
      expect(emitted(target, "index.ts"), target).toContain(file);
    }

    const manifest = JSON.parse(emitted("scaffold-ui-kit-manifest.json"));
    expect(manifest.stylesheetPlacement).toBe("separate-file");
    expect(manifest.targetStylesheetPlacements).toEqual({
      react: "separate-file",
      vue: "in-file",
      svelte: "in-file",
    });
    expect(manifest.components.Button.files.react.stylesheet.path).toBe(
      "dist/react/Button.css",
    );
    expect(manifest.components.Button.files.react.linked).toBeDefined();
    expect(manifest.components.Button.files.vue.stylesheet).toBeUndefined();
    expect(manifest.components.Button.files.vue.linked).toBeUndefined();
    expect(manifest.components.Button.files.svelte.stylesheet).toBeUndefined();
    // An earlier consumer CLI would link every target's copies by the kit's
    // one stylesheetLink, so the kit depends on one that reads each.
    const dependency = JSON.parse(
      readFileSync(join(directory, "package.json"), "utf8"),
    ).dependencies["@scaffold-ui-kit/add"];
    expect(rangeSatisfies(dependency, "2.4.0")).toBe(false);
    // The range starts at this release, published beside the consumer CLI,
    // which reads each target's placement from the minimum on.
    const { version } = createRequire(import.meta.url)("../package.json") as {
      version: string;
    };
    expect(rangeSatisfies(dependency, version)).toBe(true);
    expect(
      rangeSatisfies(`>=${PER_TARGET_PLACEMENT_CONSUMER_CLI}`, version),
    ).toBe(true);
  });

  it("places a target by its entry in targets ahead of the kit's key", async () => {
    configure({
      targets: [
        "react",
        "vue",
        { target: "svelte", stylesheetPlacement: "separate-file" },
      ],
      stylesheetPlacement: "in-file",
    });
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    expect(emits("svelte", "Button.css")).toBe(true);
    expect(emits("react", "Button.css")).toBe(false);
    expect(emitted("react", "Button.tsx")).toContain("<style");
    expect(emits("vue", "Button.css")).toBe(false);
    const manifest = JSON.parse(emitted("scaffold-ui-kit-manifest.json"));
    expect(manifest.targets).toEqual(["react", "vue", "svelte"]);
    expect(manifest.stylesheetPlacement).toBe("in-file");
    expect(manifest.targetStylesheetPlacements).toEqual({
      react: "in-file",
      vue: "in-file",
      svelte: "separate-file",
    });
  });

  it("records one placement when every target has the same", async () => {
    configure({ stylesheetPlacement: "separate-file" });
    const consumerCliRange = (): string =>
      JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))
        .dependencies["@scaffold-ui-kit/add"];
    const before = consumerCliRange();
    await buildCommand(directory);
    expect(process.exitCode).toBeUndefined();
    const manifest = JSON.parse(emitted("scaffold-ui-kit-manifest.json"));
    expect(manifest.stylesheetPlacement).toBe("separate-file");
    expect(manifest).not.toHaveProperty("targetStylesheetPlacements");
    // Any release of the consumer CLI reads one placement, so the build
    // leaves the kit's range as it was.
    expect(consumerCliRange()).toBe(before);
  });

  it("fails on a stylesheet link no target's placement can take, naming the targets", async () => {
    configure({
      targets: [
        { target: "react", stylesheetPlacement: "in-file" },
        "vue",
        "svelte",
      ],
      stylesheetLink: "both",
    });
    await buildCommand(directory);
    expect(process.exitCode).toBe(1);
    expect(
      vi
        .mocked(console.error)
        .mock.calls.map(([message]) => String(message))
        .join("\n"),
    ).toContain(
      "'stylesheetLink' of 'both' requires 'stylesheetPlacement' of 'separate-file' on at least one target: it applies to the targets whose stylesheets sit beside their components, and the react target's is 'in-file', the vue target's is 'in-file', the svelte target's is 'in-file'. Set it in 'targets': { target: 'react', stylesheetPlacement: 'separate-file' }",
    );
  });
});

describe("buildCommand", () => {
  it("renders every template for every configured target", async () => {
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    const expectations: Array<[string, string]> = [
      [join("react", "Button.tsx"), "export function Button"],
      [join("react", "Card.tsx"), "export function Card"],
      [join("vue", "Button.vue"), '<script setup lang="ts">'],
      [join("vue", "Card.vue"), "<slot>"],
      [join("svelte", "Button.svelte"), "export let label: string = 'Button';"],
      [join("svelte", "Card.svelte"), "<slot>"],
      [join("html", "Button.html"), "<button"],
      [join("html", "Card.html"), "<article"],
    ];
    for (const [file, marker] of expectations) {
      const filePath = join(kitDirectory, "dist", file);
      expect(existsSync(filePath), file).toBe(true);
      expect(readFileSync(filePath, "utf8"), file).toContain(marker);
    }
  });

  it("applies the configured styling extensions in order", async () => {
    await buildCommand(kitDirectory);
    const button = readFileSync(
      join(kitDirectory, "dist", "react", "Button.tsx"),
      "utf8",
    );
    expect(button).toContain("button rounded px-4 py-2");
  });

  it("builds a template written with extensions.bem as SUIT CSS classes, with no key for it", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["html"],
        styling: ["suit"],
      }),
    );
    writeFileSync(
      join(kitDirectory, "src", "components", "alert.ts"),
      `export default {
  type: 'component',
  name: 'Alert',
  children: [
    {
      type: 'element',
      tag: 'div',
      extensions: { bem: { block: 'mk-alert', modifiers: ['with-icon'] } },
      attributes: { style: { display: 'flex' } },
      children: [
        {
          type: 'element',
          tag: 'span',
          extensions: { bem: { element: 'icon-label' } },
        },
      ],
    },
  ],
};
`,
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const alert = readFileSync(
      join(kitDirectory, "dist", "html", "Alert.html"),
      "utf8",
    );
    expect(alert).toContain('class="MkAlert MkAlert--withIcon"');
    expect(alert).toContain('class="MkAlert-iconLabel"');
  });

  it("accepts the deprecated scripting keys with one warning and writes no script", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["bem"],
        scriptingStrategy: "separate-file",
        scriptingLanguage: "typescript",
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const warnings = vi
      .mocked(console.error)
      .mock.calls.filter(([message]) =>
        String(message).includes("scriptingStrategy"),
      );
    expect(warnings).toHaveLength(1);
    expect(existsSync(join(kitDirectory, "dist", "html", "Button.ts"))).toBe(
      false,
    );
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Button.html"), "utf8"),
    ).not.toContain("<script");
  });

  it("converts Tailwind utilities to styles under tailwind.output: styles", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["bem", "tailwind"],
        tailwind: { output: "styles" },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    // The utility classes no longer ride along on the element...
    const button = readFileSync(
      join(kitDirectory, "dist", "react", "Button.tsx"),
      "utf8",
    );
    expect(button).not.toContain("rounded px-4 py-2");

    // ...they have become plain CSS instead (px-4 → padding-inline: 1rem).
    // The html target writes its stylesheet beside the page by default.
    const html = readFileSync(
      join(kitDirectory, "dist", "html", "Button.css"),
      "utf8",
    );
    expect(html).toContain("padding-inline: 1rem");
  });

  it("writes @apply statements under tailwind.output: apply, and says what the consumer needs", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "vue"],
        styling: ["bem", "tailwind"],
        stylesheetPlacement: "separate-file",
        tailwind: { output: "apply", reference: "../styles/app.css" },
        add: { notes: ["A note of the kit."] },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    // The utilities are a statement of the rule of the button's own class.
    const button = readFileSync(
      join(kitDirectory, "dist", "react", "Button.tsx"),
      "utf8",
    );
    expect(button).not.toContain("px-4");
    for (const target of ["react", "vue"]) {
      const stylesheet = readFileSync(
        join(kitDirectory, "dist", target, "Button.css"),
        "utf8",
      );
      expect(stylesheet).toMatch(/\.button \{\n {2}@apply [^;]*px-4[^;]*;/);
      expect(stylesheet).toMatch(/\n@reference "\.\.\/styles\/app\.css";\n?$/);
    }

    const manifest = JSON.parse(
      readFileSync(
        join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
        "utf8",
      ),
    );
    expect(manifest.tailwind).toEqual({
      output: "apply",
      convertStyles: false,
      reference: "../styles/app.css",
    });
    expect(manifest.notes).toEqual([
      "A note of the kit.",
      'The stylesheets of these components hold Tailwind @apply statements, so your build has to run Tailwind (version 4) over them: its Vite plugin and its PostCSS plugin process every CSS file your app imports. Each ends with @reference "../styles/app.css"; point it at your own Tailwind entry stylesheet where the components should resolve against your theme and custom variants.',
    ]);
  });

  it("records the fallbacks a kit declares, with a note for the classes it keeps", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["bem", "tailwind"],
        tailwind: { output: "styles", unconvertible: "keep-class" },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const manifest = JSON.parse(
      readFileSync(
        join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
        "utf8",
      ),
    );
    expect(manifest.tailwind).toEqual({
      output: "styles",
      convertStyles: false,
      unconvertible: "keep-class",
    });
    expect(manifest.notes).toEqual([
      expect.stringContaining("stay Tailwind classes in the markup"),
    ]);
  });

  it("records tailwind.classMerge in the manifest", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["tailwind"],
        tailwind: {
          classMerge: { importSource: "tailwind-merge", name: "twMerge" },
        },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const manifest = JSON.parse(
      readFileSync(
        join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
        "utf8",
      ),
    );
    expect(manifest.tailwind).toEqual({
      output: "classes",
      convertStyles: false,
      classMerge: { importSource: "tailwind-merge", name: "twMerge" },
    });
  });

  it("converts through the kit theme and writes the compiled theme under tailwind.compiler", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "tokens.css"),
      "@theme { --color-brand: #123456; }\n:root { --radius: 0.5rem; }",
    );
    writeFileSync(
      join(kitDirectory, "src", "components", "panel.ts"),
      `export default {
        type: 'component',
        name: 'Panel',
        children: [
          {
            type: 'element',
            tag: 'section',
            attributes: { class: ['panel'] },
            extensions: {
              tailwind: { classes: ['bg-brand', 'space-y-2', 'dark:[&>p]:text-brand'] },
            },
            children: [{ type: 'slot' }],
          },
        ],
      };`,
    );
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["bem", "tailwind"],
        tailwind: {
          output: "styles",
          darkSelector: ".dark",
          compiler: { theme: "src/styles/tokens.css" },
        },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    // The page and the stylesheet the html target writes beside it.
    const html = ["Panel.html", "Panel.css"]
      .map((file) =>
        readFileSync(join(kitDirectory, "dist", "html", file), "utf8"),
      )
      .join("\n");
    expect(html).toContain("background-color: var(--color-brand);");
    expect(html).toContain(":where(.panel > :not(:last-child)) {");
    expect(html).toContain(":where(:root:is(.dark)) .panel > p {");
    expect(html).toContain("@property --tw-space-y-reverse {");
    // The default theme is written inline, as the table writes it.
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Button.css"), "utf8"),
    ).toContain("padding-inline: calc(0.25rem * 4)");

    const theme = readFileSync(
      join(kitDirectory, "dist", "stylesheets", "tailwind-theme.css"),
      "utf8",
    );
    expect(theme).toContain("--color-brand: #123456;");
    expect(theme).toContain(":root {\n  --radius: 0.5rem;\n}");
    expect(theme).not.toContain(".bg-brand");
    expect(vi.mocked(console.log).mock.calls.flat()).toContain(
      "wrote dist/stylesheets/tailwind-theme.css",
    );
    // The manifest lists it as a shared module, beside the kit's own, so a
    // consumer who owns shared modules copies it with a component.
    const manifest = JSON.parse(
      readFileSync(
        join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
        "utf8",
      ),
    );
    expect(
      manifest.shared.find(
        (entry: { name: string }) => entry.name === "tailwind-theme",
      ),
    ).toEqual({
      name: "tailwind-theme",
      source: "dist/stylesheets/tailwind-theme.css",
      import: "built-kit/stylesheets/tailwind-theme.css",
      copy: "all",
      files: [
        {
          path: "dist/stylesheets/tailwind-theme.css",
          import: "built-kit/stylesheets/tailwind-theme.css",
          imports: [],
        },
      ],
    });

    // A later build without the compiler removes the theme it wrote.
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["bem", "tailwind"],
      }),
    );
    rmSync(join(kitDirectory, "src", "components", "panel.ts"));
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      existsSync(
        join(kitDirectory, "dist", "stylesheets", "tailwind-theme.css"),
      ),
    ).toBe(false);
  });

  it("builds with a generated reset, plain composition and utilities read from class", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "tokens.css"),
      "@theme { --color-brand: #123456; }",
    );
    writeFileSync(
      join(kitDirectory, "src", "components", "panel.ts"),
      `export default {
        type: 'component',
        name: 'Panel',
        props: { tone: { type: "'plain' | 'strong'", default: 'plain' } },
        children: [
          {
            type: 'element',
            tag: 'section',
            attributes: { class: 'panel bg-brand shadow-sm ring-1' },
            conditionalAttributes: [
              { condition: "tone === 'strong'", attributes: { class: 'panel--strong font-bold' } },
            ],
            children: [{ type: 'slot' }],
          },
        ],
      };`,
    );
    const configuration = (tailwind: object): string =>
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "html"],
        styling: ["tailwind"],
        tailwind,
      });
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      configuration({
        output: "styles",
        compiler: { theme: "src/styles/tokens.css", preflightReset: true },
        plainComposition: true,
        classSource: true,
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    // The page and the stylesheet the html target writes beside it.
    const html = ["Panel.html", "Panel.css"]
      .map((file) =>
        readFileSync(join(kitDirectory, "dist", "html", file), "utf8"),
      )
      .join("\n");
    // The utilities left the class strings and became rules.
    expect(html).toContain('<section class="panel"');
    expect(html).toContain('class="panel--strong"');
    expect(html).toContain("background-color: var(--color-brand);");
    expect(html).toMatch(/\.panel--strong \{[^}]*font-weight: 700;/);
    // One plain box-shadow, with no custom property of Tailwind's.
    expect(html).toContain("box-shadow: 0 0 0 1px currentcolor, 0 1px 3px 0 ");
    expect(html).not.toContain("--tw-shadow");
    // The element's part of preflight, and the page's in the theme file.
    expect(html).toContain(
      "@layer base.reset {\n  .panel, .panel::after, .panel::before {",
    );
    expect(
      readFileSync(
        join(kitDirectory, "dist", "stylesheets", "tailwind-theme.css"),
        "utf8",
      ),
    ).toContain("@layer base.reset {\n  html, body {");
    // The manifest records what the components were compiled with.
    const manifestTailwind = (): unknown =>
      JSON.parse(
        readFileSync(
          join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
          "utf8",
        ),
      ).tailwind;
    expect(manifestTailwind()).toEqual({
      output: "styles",
      convertStyles: false,
      compiler: { theme: "src/styles/tokens.css", preflightReset: true },
      plainComposition: true,
      classSource: true,
    });

    // As classes the compiler only tells which classes are utilities: the
    // markup is as written, and no theme file is written.
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      configuration({
        compiler: { theme: "src/styles/tokens.css" },
        classSource: { except: ["panel"] },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(manifestTailwind()).toEqual({
      output: "classes",
      convertStyles: false,
      compiler: { theme: "src/styles/tokens.css" },
      classSource: { except: ["panel"] },
    });
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Panel.html"), "utf8"),
    ).toContain('<section class="panel bg-brand shadow-sm ring-1"');
    expect(
      existsSync(
        join(kitDirectory, "dist", "stylesheets", "tailwind-theme.css"),
      ),
    ).toBe(false);
  });

  it("reports a tailwind.compiler theme that is missing and builds nothing", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["html"],
        styling: ["tailwind"],
        tailwind: { output: "styles", compiler: { theme: "src/missing.css" } },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(vi.mocked(console.error).mock.calls[0][0]).toMatch(
      /^scaffold-ui-kit\.json: error: tailwind\.compiler: The Tailwind theme stylesheet src\/missing\.css does not exist/,
    );
    expect(existsSync(join(kitDirectory, "dist"))).toBe(false);
    expect((await diagnoseKit(kitDirectory)).errors).toEqual([
      expect.stringMatching(
        /^tailwind\.compiler: The Tailwind theme stylesheet/,
      ),
    ]);
  });

  it("loads no compiler when the utilities pass through as classes", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["html"],
        styling: ["tailwind"],
        tailwind: { compiler: { theme: "src/missing.css" } },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Button.html"), "utf8"),
    ).toContain("px-4");
  });

  it("writes a style's theme variables as their utilities under convertStyles with tailwind.compiler", async () => {
    // The kit's other components pair styles with utilities, which
    // convertStyles has its own errors for.
    rmSync(join(kitDirectory, "src", "components", "button.ts"));
    rmSync(join(kitDirectory, "src", "components", "card.ts"));
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "theme.css"),
      "@theme { --color-primary: #123456; }\n@theme inline { --color-accent: var(--accent); }",
    );
    writeFileSync(
      join(kitDirectory, "src", "components", "panel.ts"),
      `export default {
        type: 'component',
        name: 'Panel',
        children: [
          {
            type: 'element',
            tag: 'section',
            attributes: {
              style: {
                backgroundColor: 'var(--color-primary)',
                color: 'var(--accent)',
                borderColor: 'var(--color-zinc-900)',
                outlineColor: 'var(--color-secondary)',
              },
            },
            children: [{ type: 'slot' }],
          },
        ],
      };`,
    );
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["html"],
        styling: ["tailwind"],
        tailwind: {
          convertStyles: true,
          compiler: { theme: "src/styles/theme.css" },
        },
      }),
    );
    await buildCommand(kitDirectory);
    expect(vi.mocked(console.error).mock.calls).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    const panel = (): string =>
      readFileSync(join(kitDirectory, "dist", "html", "Panel.html"), "utf8");
    // The theme is no shared module, so a consumer's Tailwind build would
    // not load it: its variables stay arbitrary values, the default
    // theme's convert.
    expect(panel()).toContain(
      '<section class="bg-[var(--color-primary)] text-[var(--accent)] border-zinc-900 [outline-color:var(--color-secondary)]"',
    );

    // Shared, add copies it to the consumer, whose build loads it.
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["html"],
        styling: ["tailwind"],
        tailwind: {
          convertStyles: true,
          compiler: { theme: "src/styles/theme.css" },
        },
        add: { shared: [{ name: "theme", source: "src/styles/theme.css" }] },
      }),
    );
    await buildCommand(kitDirectory);
    // Warnings about publishing the new shared module, no error.
    expect(
      vi
        .mocked(console.error)
        .mock.calls.flat()
        .filter((line) => String(line).includes("error")),
    ).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(panel()).toContain(
      '<section class="bg-primary text-accent border-zinc-900 [outline-color:var(--color-secondary)]"',
    );
    // The consumer's Tailwind build generates the utilities, so no theme
    // file is written.
    expect(
      existsSync(
        join(kitDirectory, "dist", "stylesheets", "tailwind-theme.css"),
      ),
    ).toBe(false);
    expect(
      JSON.parse(
        readFileSync(
          join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
          "utf8",
        ),
      ).tailwind,
    ).toEqual({
      output: "classes",
      convertStyles: true,
      compiler: { theme: "src/styles/theme.css" },
    });
  });

  it("emits unlinked, layered stylesheets under stylesheetLink and stylingLayer", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "vue", "svelte", "html"],
        styling: ["bem"],
        stylesheetPlacement: "separate-file",
        stylesheetLink: "none",
        stylingLayer: {
          name: "kit.components",
          order: ["kit.base", "kit.components"],
        },
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    for (const [component, stylesheet] of [
      [join("react", "Button.tsx"), join("react", "Button.css")],
      [join("vue", "Button.vue"), join("vue", "Button.css")],
      [join("svelte", "Button.svelte"), join("svelte", "Button.css")],
      [join("html", "Button.html"), join("html", "Button.css")],
    ]) {
      const componentContent = readFileSync(
        join(kitDirectory, "dist", component),
        "utf8",
      );
      expect(componentContent).not.toContain("Button.css");
      const stylesheetContent = readFileSync(
        join(kitDirectory, "dist", stylesheet),
        "utf8",
      );
      expect(stylesheetContent).toContain("@layer kit.base, kit.components;");
      expect(stylesheetContent).toContain("@layer kit.components {");
    }
  });

  describe("stylesheetLink: 'both'", () => {
    const configureBoth = (extra: Record<string, unknown> = {}): void => {
      writeFileSync(
        join(kitDirectory, "scaffold-ui-kit.json"),
        JSON.stringify({
          name: "built-kit",
          targets: ["react", "vue", "svelte", "html"],
          styling: [],
          stylesheetPlacement: "separate-file",
          stylingLanguage: "scss",
          stylesheetLink: "both",
          ...extra,
        }),
      );
      // A template whose stylesheet needs the kit's load paths to compile.
      mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
      writeFileSync(
        join(kitDirectory, "src", "styles", "_tokens.scss"),
        "$chip-gap: 4px;\n",
      );
      writeFileSync(
        join(kitDirectory, "src", "components", "chip.ts"),
        [
          "export default {",
          "  type: 'component',",
          "  name: 'Chip',",
          `  style: '@use "styles/tokens" as *;',`,
          "  children: [",
          "    { type: 'element', tag: 'span', attributes: { class: ['chip'], style: { gap: '$chip-gap' } } },",
          "  ],",
          "};",
          "",
        ].join("\n"),
      );
      // A driver composing both, whose linked module must link both sheets.
      const driverDirectory = join(kitDirectory, "src", "drivers", "react");
      mkdirSync(driverDirectory, { recursive: true });
      writeFileSync(
        join(driverDirectory, "Fancy.tsx"),
        "import { Button } from './Button';\nimport { Chip } from './Chip';\n\nexport function Fancy() {}\n",
      );
    };
    const built = (...segments: string[]): string =>
      readFileSync(join(kitDirectory, "dist", ...segments), "utf8");

    it("keeps a failed component's entries in both barrels and _index.scss", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(built("react", "_index.scss")).toContain('@use "./Chip"');

      // Chip's template now fails validation.
      const componentsDirectory = join(kitDirectory, "src", "components");
      rmSync(join(componentsDirectory, "chip.ts"));
      writeFileSync(
        join(componentsDirectory, "chip.json"),
        JSON.stringify({ type: "nonsense" }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(built("react", "_index.scss")).toContain('@use "./Button"');
      expect(built("react", "_index.scss")).toContain('@use "./Chip"');
      expect(built("react", "index.ts")).toContain("from './linked/Chip'");
      expect(built("react", "unlinked", "index.ts")).toContain(
        "export * from '../Chip';",
      );
    });

    it("drops a failed component's _index.scss entry once its sheet is gone", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      const componentsDirectory = join(kitDirectory, "src", "components");
      rmSync(join(componentsDirectory, "chip.ts"));
      writeFileSync(
        join(componentsDirectory, "chip.json"),
        JSON.stringify({ type: "nonsense" }),
      );
      rmSync(join(kitDirectory, "dist", "react", "Chip.scss"));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(built("react", "_index.scss")).toContain('@use "./Button"');
      expect(built("react", "_index.scss")).not.toContain("Chip");
      // The module is still there, so the barrels keep it.
      expect(built("react", "unlinked", "index.ts")).toContain(
        "export * from '../Chip';",
      );
    });

    it("renders the components once, unlinked", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(built("react", "Button.tsx")).not.toContain("Button.scss");
      expect(built("vue", "Button.vue")).not.toContain("<style");
      expect(built("svelte", "Button.svelte")).not.toContain("Button.scss");
      expect(built("react", "Button.scss")).toContain(".button");
      expect(existsSync(join(kitDirectory, "dist", "html", "linked"))).toBe(
        false,
      );
    });

    it("links each html page to its compiled stylesheet, which a browser can load", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      const page = built("html", "Button.html");
      expect(
        page.startsWith(
          '<link rel="stylesheet" href="../stylesheets/Button.css">\n\n',
        ),
      ).toBe(true);
      expect(page).not.toContain("Button.scss");
      // The html sheet compiles to the scripted targets' CSS, so it shares their copy.
      expect(built("html", "Chip.html")).toMatch(
        /^<link rel="stylesheet" href="\.\.\/stylesheets\/Chip\.css">\n\n/,
      );
    });

    it("writes an index of each target's SCSS sheets that a kit stylesheet can take whole", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      for (const target of ["react", "vue", "svelte", "html"]) {
        expect(built(target, "_index.scss")).toContain(
          '@use "./Button" as button;\n@use "./Card" as card;\n@use "./Chip" as chip;\n',
        );
      }
      // `@use` of the target directory resolves to its index and compiles every sheet.
      const sass = await import("sass");
      const { css } = sass.compileString('@use "dist/react";', {
        loadPaths: [kitDirectory, join(kitDirectory, "src")],
      });
      expect(css).toContain(".button");
      expect(css).toContain(".chip");
    });

    it("states the layer order first in every compiled sheet, ahead of what a loaded module emits", async () => {
      configureBoth({
        loadPaths: ["src"],
        stylingLayer: {
          name: "kit.components",
          order: ["kit.base", "kit.components"],
        },
      });
      // A loaded module that emits a rule inside one of the kit's layers.
      writeFileSync(
        join(kitDirectory, "src", "styles", "_tokens.scss"),
        "$chip-gap: 4px;\n@layer kit.components { .chip-base { margin: 0; } }\n",
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      const compiledDirectory = join(kitDirectory, "dist", "stylesheets");
      const sheets = readdirSync(compiledDirectory).filter((file) =>
        file.endsWith(".css"),
      );
      expect(sheets).toContain("Chip.css");
      for (const sheet of sheets) {
        const css = readFileSync(join(compiledDirectory, sheet), "utf8");
        expect(css.startsWith("@layer kit.base, kit.components;"), sheet).toBe(
          true,
        );
        expect(
          css.split("@layer kit.base, kit.components;"),
          sheet,
        ).toHaveLength(2);
      }
      const chip = readFileSync(join(compiledDirectory, "Chip.css"), "utf8");
      expect(chip).toContain(".chip-base{margin:0}");
    });

    it("writes the layer order module beside each target's sheets, which load it first", async () => {
      configureBoth({
        loadPaths: ["src"],
        stylingLayer: {
          name: "kit.components",
          order: ["kit.base", "kit.components"],
        },
      });
      writeFileSync(
        join(kitDirectory, "src", "styles", "_tokens.scss"),
        "$chip-gap: 4px;\n@layer kit.components { .chip-base { margin: 0; } }\n",
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      for (const target of ["react", "vue", "svelte", "html"]) {
        expect(built(target, "_layer-order.scss"), target).toBe(
          "@layer kit.base, kit.components;\n",
        );
        const sheet = built(target, "Chip.scss");
        expect(sheet.startsWith("@use './layer-order' as *;\n"), target).toBe(
          true,
        );
        expect(sheet, target).not.toContain("@layer kit.base, kit.components;");
        expect(built(target, "_index.scss"), target).not.toContain(
          "layer-order",
        );
      }
      const manifest = JSON.parse(
        readFileSync(
          join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
          "utf8",
        ),
      );
      expect(manifest.stylingLayer).toMatchObject({
        name: "kit.components",
        order: ["kit.base", "kit.components"],
      });
      // One per target, published where the package's exports reach it.
      expect(manifest.stylingLayer.orderModules).toMatchObject(
        ["react", "vue", "svelte", "html"].map((target) => ({
          path: `dist/${target}/_layer-order.scss`,
          imports: [],
        })),
      );
      expect(manifest.stylingLayer.orderModules[1].import).toBe(
        "built-kit/vue/_layer-order.scss",
      );

      // A consumer compiling the emitted sheet with their own sass, against
      // the kit's load paths, gets the order first and once.
      const sass = await import("sass");
      const { css } = sass.compile(
        join(kitDirectory, "dist", "react", "Chip.scss"),
        {
          loadPaths: [join(kitDirectory, "src")],
          style: "compressed",
        },
      );
      expect(css.startsWith("@layer kit.base, kit.components;")).toBe(true);
      expect(css.split("@layer kit.base, kit.components;")).toHaveLength(2);
      expect(css.indexOf(".chip-base{margin:0}")).toBeLessThan(
        css.indexOf(".chip{"),
      );
    });

    it("writes no layer order module for a layer without an order", async () => {
      configureBoth({
        loadPaths: ["src"],
        stylingLayer: { name: "kit.components" },
      });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(
        existsSync(join(kitDirectory, "dist", "react", "_layer-order.scss")),
      ).toBe(false);
      expect(built("react", "Chip.scss")).not.toContain("layer-order");
      const manifest = JSON.parse(
        readFileSync(
          join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json"),
          "utf8",
        ),
      );
      expect(manifest.stylingLayer).toEqual({ name: "kit.components" });
    });

    it("writes a css kit an index of its CSS sheets and no _index.scss", async () => {
      configureBoth({ stylingLanguage: "css", loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(
        existsSync(join(kitDirectory, "dist", "react", "_index.scss")),
      ).toBe(false);
      expect(built("react", "_index.css")).toContain('@import "./Button.css";');
    });

    it("writes an scss kit no _index.css", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      for (const target of ["react", "html"]) {
        expect(
          existsSync(join(kitDirectory, "dist", target, "_index.css")),
          target,
        ).toBe(false);
      }
    });

    it("links a css kit's html pages the way the engine does", async () => {
      configureBoth({ stylingLanguage: "css", loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(
        built("html", "Button.html").startsWith(
          '<link rel="stylesheet" href="Button.css">\n\n',
        ),
      ).toBe(true);
    });

    it("compiles each stylesheet against the load paths, once for every target", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(built("stylesheets", "Button.css")).toContain(
        ".button{cursor:pointer",
      );
      expect(built("stylesheets", "Chip.css")).toBe(".chip{gap:4px}\n");
      for (const target of ["react", "vue", "svelte"]) {
        expect(
          existsSync(
            join(kitDirectory, "dist", target, "linked", "Button.css"),
          ),
        ).toBe(false);
      }
    });

    it("writes the shared stylesheets to the directory the kit names", async () => {
      configureBoth({
        loadPaths: ["src"],
        compiledStylesheetDirectory: "dist/components",
      });
      // A consumer who owns a component imports its compiled sheet from there.
      const packagePath = join(kitDirectory, "package.json");
      const kitPackage = JSON.parse(readFileSync(packagePath, "utf8"));
      kitPackage.exports["./components/*.css"] = "./dist/components/*.css";
      writeFileSync(packagePath, JSON.stringify(kitPackage));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(built("components", "Chip.css")).toBe(".chip{gap:4px}\n");
      expect(built("vue", "linked", "Chip.ts")).toMatch(
        /^import '\.\.\/\.\.\/components\/Chip\.css';\n/,
      );
    });

    describe("naming tokens a shared Sass mixin writes", () => {
      /** Gives Chip a shared mixin, written with the given rules, to include. */
      const includeMixin = (rules: string): void => {
        writeFileSync(
          join(kitDirectory, "src", "styles", "_mixins.scss"),
          `@mixin chip-variants {\n${rules}\n}\n`,
        );
        writeFileSync(
          join(kitDirectory, "src", "components", "chip.ts"),
          [
            "export default {",
            "  type: 'component',",
            "  name: 'Chip',",
            `  style: '@use "styles/tokens" as *; @use "styles/mixins" as *;',`,
            "  children: [",
            "    { type: 'element', tag: 'span', attributes: { class: ['chip'], style: { gap: '$chip-gap', '@include chip-variants': true } } },",
            "  ],",
            "};",
            "",
          ].join("\n"),
        );
      };
      const tokenRules = [
        "  &:--modifier(dense) { gap: 2px; }",
        "  :--part(icon) { width: 1em; }",
        "  &:--state(open) { color: red; }",
      ].join("\n");
      const errors = (): string =>
        vi
          .mocked(console.error)
          .mock.calls.map((call) => call.join(" "))
          .join("\n");

      it.each([
        [
          "bem",
          ".chip{gap:4px}.chip--dense{gap:2px}.chip .chip__icon{width:1em}.chip--open{color:red}\n",
        ],
        [
          "suit",
          ".chip{gap:4px}.chip--dense{gap:2px}.chip .chip-icon{width:1em}:where(.chip).is-open{color:red}\n",
        ],
      ])(
        "writes them as the %s classes in the compiled sheet, the delivered scss unchanged",
        async (styling, expected) => {
          configureBoth({
            loadPaths: ["src"],
            styling: [styling],
            compiledStylesheetDirectory: "dist/components",
          });
          includeMixin(tokenRules);
          await buildCommand(kitDirectory);
          expect(errors()).not.toContain("naming token");
          expect(process.exitCode).toBeUndefined();

          expect(built("components", "Chip.css")).toBe(expected);
          expect(built("react", "Chip.scss")).toContain(
            "@include chip-variants;",
          );
          expect(
            readFileSync(
              join(kitDirectory, "src", "styles", "_mixins.scss"),
              "utf8",
            ),
          ).toContain("&:--modifier(dense)");
        },
      );

      it("leaves a sheet without tokens as it compiles", async () => {
        configureBoth({
          loadPaths: ["src"],
          styling: ["bem"],
          compiledStylesheetDirectory: "dist/components",
        });
        includeMixin("  &.chip--dense { gap: 2px; }");
        await buildCommand(kitDirectory);
        expect(process.exitCode).toBeUndefined();

        expect(built("components", "Chip.css")).toBe(
          ".chip{gap:4px}.chip.chip--dense{gap:2px}\n",
        );
      });

      it("fails a token it cannot write, naming the sheet and the selector", async () => {
        configureBoth({
          loadPaths: ["src"],
          styling: ["bem"],
          compiledStylesheetDirectory: "dist/components",
        });
        includeMixin("  > :--modifier(dense) { gap: 2px; }");
        await buildCommand(kitDirectory);
        expect(process.exitCode).toBe(1);

        expect(errors()).toMatch(
          /Chip\.scss: error: the compiled selector '\.chip>:--modifier\(dense\)' holds a naming token that cannot be written as a class: /,
        );
        expect(
          existsSync(join(kitDirectory, "dist", "components", "Chip.css")),
        ).toBe(false);
      });

      it("fails a token in a kit with no naming extension", async () => {
        configureBoth({
          loadPaths: ["src"],
          compiledStylesheetDirectory: "dist/components",
        });
        includeMixin(tokenRules);
        await buildCommand(kitDirectory);
        expect(process.exitCode).toBe(1);

        expect(errors()).toContain(
          "error: the compiled selector '.chip:--modifier(dense)' holds a naming token",
        );
        expect(errors()).toContain("The build has no naming extension");
      });
    });

    it("writes a linked module per module, linking its closure dependencies first", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(built("react", "linked", "Button.ts")).toBe(
        "import '../../stylesheets/Button.css';\n" +
          "import { Button as ButtonExport } from '../Button';\n" +
          "export * from '../Button';\n" +
          "export const Button = ButtonExport;\n",
      );
      expect(built("react", "linked", "Fancy.ts")).toMatch(
        /^import '\.\.\/\.\.\/stylesheets\/Button\.css';\nimport '\.\.\/\.\.\/stylesheets\/Chip\.css';\nimport \{ Fancy as FancyExport \}/,
      );
      expect(built("vue", "linked", "Chip.ts")).toBe(
        "import '../../stylesheets/Chip.css';\n" +
          "import ChipExport from '../Chip.vue';\n" +
          "export * from '../Chip.vue';\n" +
          "export default ChipExport;\n",
      );
      expect(built("svelte", "linked", "Button.ts")).toBe(
        "import '../../stylesheets/Button.css';\n" +
          "import ButtonExport from '../Button.svelte';\n" +
          "export * from '../Button.svelte';\n" +
          "export default ButtonExport;\n",
      );
    });

    it("binds every runtime export in the linked module, so none passes through", async () => {
      configureBoth({ loadPaths: ["src"] });
      const reactDrivers = join(kitDirectory, "src", "drivers", "react");
      writeFileSync(
        join(reactDrivers, "Fancy.tsx"),
        [
          "import { Button } from './Button';",
          "import { Chip } from './Chip';",
          "",
          "export function Fancy() {}",
          "export const fancyDefaults = {};",
          "export class FancyStore {}",
          "export type FancyProps = {};",
          "export interface FancyOptions {}",
          "export { Chip as FancyChip, type Chip as FancyChipType };",
          "export * from './fancy-helpers';",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(reactDrivers, "fancy-helpers.ts"),
        "export function helpFancy() {}\nexport const enum FancyKind { A }\n",
      );
      const svelteDrivers = join(kitDirectory, "src", "drivers", "svelte");
      mkdirSync(svelteDrivers, { recursive: true });
      writeFileSync(
        join(svelteDrivers, "Tag.svelte"),
        '<script context="module" lang="ts">\nexport const tagSize = 2;\n</script>\n\n<script lang="ts">\nexport let label: string;\n</script>\n\n<span>{label}</span>\n',
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(built("react", "linked", "Fancy.ts")).toBe(
        "import '../../stylesheets/Button.css';\n" +
          "import '../../stylesheets/Chip.css';\n" +
          "import { Fancy as FancyExport, fancyDefaults as fancyDefaultsExport, FancyStore as FancyStoreExport, FancyChip as FancyChipExport, helpFancy as helpFancyExport } from '../Fancy';\n" +
          "export * from '../Fancy';\n" +
          "export const Fancy = FancyExport;\n" +
          "export const fancyDefaults = fancyDefaultsExport;\n" +
          "export const FancyStore = FancyStoreExport;\n" +
          "export type FancyStore = FancyStoreExport;\n" +
          "export const FancyChip = FancyChipExport;\n" +
          "export const helpFancy = helpFancyExport;\n",
      );
      expect(built("svelte", "linked", "Tag.ts")).toBe(
        "import TagExport, { tagSize as tagSizeExport } from '../Tag.svelte';\n" +
          "export * from '../Tag.svelte';\n" +
          "export default TagExport;\n" +
          "export const tagSize = tagSizeExport;\n",
      );
    });

    it("warns about an export * the linked module cannot bind", async () => {
      configureBoth({ loadPaths: ["src"] });
      writeFileSync(
        join(kitDirectory, "src", "drivers", "react", "Shared.tsx"),
        "export * from 'some-package';\n",
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining(
          "dist/react/Shared.tsx: warning: re-exports 'some-package' through 'export *'",
        ),
      );
    });

    it("exports the linked modules from index.ts and the components from unlinked/", async () => {
      configureBoth({ loadPaths: ["src"] });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(built("react", "index.ts")).toBe(
        "export * from './linked/Button';\n" +
          "export * from './linked/Card';\n" +
          "export * from './linked/Chip';\n" +
          "export * from './linked/Fancy';\n",
      );
      expect(built("react", "unlinked", "index.ts")).toBe(
        "export * from '../Button';\n" +
          "export * from '../Card';\n" +
          "export * from '../Chip';\n" +
          "export * from '../Fancy';\n",
      );
      expect(built("vue", "index.ts")).toContain(
        "export { default as Button } from './linked/Button';\n" +
          "export * from './linked/Button';\n",
      );
      expect(built("vue", "unlinked", "index.ts")).toContain(
        "export { default as Button } from '../Button.vue';\n" +
          "export * from '../Button.vue';\n",
      );
    });

    it("reports a stylesheet that fails to compile and exits non-zero", async () => {
      configureBoth();
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("dist/react/Chip.scss: "),
      );
    });
  });

  it("writes a barrel per scripted target and none for html", async () => {
    await buildCommand(kitDirectory);
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "index.ts"), "utf8"),
    ).toBe("export * from './Button';\nexport * from './Card';\n");
    expect(
      readFileSync(join(kitDirectory, "dist", "vue", "index.ts"), "utf8"),
    ).toBe(
      "export { default as Button } from './Button.vue';\n" +
        "export * from './Button.vue';\n" +
        "export { default as Card } from './Card.vue';\n" +
        "export * from './Card.vue';\n",
    );
    expect(existsSync(join(kitDirectory, "dist", "html", "index.ts"))).toBe(
      false,
    );
  });

  it("re-exports a component template's exported types from the barrel", async () => {
    // A template may declare `export type` / `export interface` beside its
    // component (module-scope lines ride the `imports` field verbatim). The
    // barrel must carry that full module surface on every scripted target
    // with no post-build step.
    writeFileSync(
      join(kitDirectory, "src", "components", "table.json"),
      JSON.stringify({
        type: "component",
        name: "Table",
        imports: [
          "export interface TableColumn { key: string; label: string; }",
        ],
        props: { columns: { type: "TableColumn[]", required: true } },
        children: [{ type: "element", tag: "table", children: [] }],
      }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    const cases: Array<[string, string, string[]]> = [
      ["react", "Table.tsx", ["export * from './Table';"]],
      [
        "vue",
        "Table.vue",
        [
          "export { default as Table } from './Table.vue';",
          "export * from './Table.vue';",
        ],
      ],
      [
        "svelte",
        "Table.svelte",
        [
          "export { default as Table } from './Table.svelte';",
          "export * from './Table.svelte';",
        ],
      ],
    ];
    for (const [target, fileName, barrelLines] of cases) {
      expect(
        readFileSync(join(kitDirectory, "dist", target, fileName), "utf8"),
        fileName,
      ).toContain("export interface TableColumn");
      const barrel = readFileSync(
        join(kitDirectory, "dist", target, "index.ts"),
        "utf8",
      );
      for (const barrelLine of barrelLines) {
        expect(barrel, target).toContain(barrelLine);
      }
    }
  });

  const writeDriver = (target: string, fileName: string, content: string) => {
    const path = join(kitDirectory, "src", "drivers", target, fileName);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };

  it("copies drivers through and merges them into the barrel", async () => {
    writeDriver("react", "Toast.tsx", "export function Toast() {}\n");
    writeDriver("vue", "Toast.vue", "<template><div /></template>\n");
    writeDriver("svelte", "Toast.svelte", "<div />\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    const cases: Array<[string, string, string[]]> = [
      ["react", "Toast.tsx", ["export * from './Toast';"]],
      [
        "vue",
        "Toast.vue",
        [
          "export { default as Toast } from './Toast.vue';",
          "export * from './Toast.vue';",
        ],
      ],
      [
        "svelte",
        "Toast.svelte",
        [
          "export { default as Toast } from './Toast.svelte';",
          "export * from './Toast.svelte';",
        ],
      ],
    ];
    for (const [target, fileName, barrelLines] of cases) {
      const driverPath = join(kitDirectory, "dist", target, fileName);
      expect(existsSync(driverPath), fileName).toBe(true);
      const barrel = readFileSync(
        join(kitDirectory, "dist", target, "index.ts"),
        "utf8",
      );
      for (const barrelLine of barrelLines) {
        // The generated Visuals are exported first, the drivers after them.
        expect(barrel.indexOf("Button")).toBeLessThan(
          barrel.indexOf(barrelLine),
        );
        expect(barrel, target).toContain(barrelLine);
      }
    }
  });

  it("preserves driver subdirectories and only barrels top-level modules", async () => {
    writeDriver("react", "Toast.tsx", "export function Toast() {}\n");
    writeDriver(
      join("react", "internal"),
      "use-toast.ts",
      "export const useToast = () => {};\n",
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    expect(
      existsSync(
        join(kitDirectory, "dist", "react", "internal", "use-toast.ts"),
      ),
    ).toBe(true);
    const barrel = readFileSync(
      join(kitDirectory, "dist", "react", "index.ts"),
      "utf8",
    );
    expect(barrel).toContain("export * from './Toast';");
    expect(barrel).not.toContain("use-toast");
  });

  it("ignores drivers for the html target", async () => {
    writeDriver("html", "Toast.html", "<div>Toast</div>\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(kitDirectory, "dist", "html", "Toast.html"))).toBe(
      false,
    );
  });

  it("fails the build when a driver collides with a generated file", async () => {
    writeDriver("react", "Button.tsx", 'export const Button = "driver";\n');
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("collides with generated dist/react/Button.tsx"),
    );
    // The generated component is left intact, not clobbered by the driver.
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "Button.tsx"), "utf8"),
    ).toContain("export function Button");
  });

  it("fails the build when a driver collides with the target index", async () => {
    writeDriver("react", "index.ts", "// a driver\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      "drivers/react/index.ts: error: collides with the target's index the build writes at dist/react/index.ts; rename the driver",
    );
  });

  it("fails the build when a driver collides with the stylesheet index of a target with SCSS sheets", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["vue"],
        styling: [],
        stylesheetPlacement: "separate-file",
        stylingLanguage: "scss",
      }),
    );
    writeDriver("vue", "_index.scss", "// a driver\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      "drivers/vue/_index.scss: error: collides with the target's stylesheet index the build writes at dist/vue/_index.scss; rename the driver",
    );
  });

  it("copies an _index.scss driver for a target the build writes no stylesheet index for", async () => {
    writeDriver("vue", "_index.scss", "// a driver\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      readFileSync(join(kitDirectory, "dist", "vue", "_index.scss"), "utf8"),
    ).toBe("// a driver\n");
  });

  it("fails the build when a driver collides with the linked modules or the unlinked index", async () => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react"],
        styling: [],
        stylesheetPlacement: "separate-file",
        stylingLanguage: "scss",
        stylesheetLink: "both",
      }),
    );
    writeDriver("react", "linked/Button.ts", "// a driver\n");
    writeDriver("react", "unlinked/index.ts", "// a driver\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      "drivers/react/linked/Button.ts: error: collides with the linked modules the build writes at dist/react/linked/Button.ts; rename the driver",
    );
    expect(console.error).toHaveBeenCalledWith(
      "drivers/react/unlinked/index.ts: error: collides with the target's unlinked index the build writes at dist/react/unlinked/index.ts; rename the driver",
    );
  });

  it("copies a driver under linked/ when the build writes no linked modules", async () => {
    writeDriver("react", "linked/helper.ts", "export const helper = 1;\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      existsSync(join(kitDirectory, "dist", "react", "linked", "helper.ts")),
    ).toBe(true);
  });

  it("reports a failing template, continues, and exits non-zero", async () => {
    writeFileSync(
      join(kitDirectory, "src", "components", "broken.json"),
      JSON.stringify({ type: "nonsense" }),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(kitDirectory, "dist", "react", "Button.tsx"))).toBe(
      true,
    );
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("broken.json: error:"),
    );
  });

  describe("diagnostics", () => {
    const errorLines = (): string[] =>
      vi.mocked(console.error).mock.calls.map(([line]) => String(line));

    it("reports every validation error of a template once, and renders it for no target", async () => {
      writeFileSync(
        join(kitDirectory, "src", "components", "Tabs.json"),
        JSON.stringify({
          type: "component",
          name: "Tabs",
          props: { go: { type: "() => void" } },
          children: [
            {
              type: "element",
              tag: "div",
              events: [
                { name: "keydown", handler: "go", modifiers: ["home", "end"] },
              ],
              conditionalAttributes: [
                {
                  condition: "go",
                  attributes: { style: { $expression: "color" } },
                },
              ],
            },
          ],
        }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      const tabs = errorLines().filter((line) => line.includes("Tabs.json"));
      expect(tabs).toEqual([
        expect.stringMatching(
          /^src\/components\/Tabs\.json: error: Expression bindings are not allowed on 'style' inside conditionalAttributes.* \(at children\[0\]\.conditionalAttributes\[0\]\.attributes\.style\)$/,
        ),
        expect.stringMatching(
          /^src\/components\/Tabs\.json: error: Unknown event modifier "home".* \(at children\[0\]\.events\[0\]\.modifiers\[0\]\)$/,
        ),
        expect.stringMatching(
          /^src\/components\/Tabs\.json: error: Unknown event modifier "end".* \(at children\[0\]\.events\[0\]\.modifiers\[1\]\)$/,
        ),
      ]);
      expect(existsSync(join(kitDirectory, "dist", "html", "Tabs.html"))).toBe(
        false,
      );
      expect(
        existsSync(join(kitDirectory, "dist", "react", "Button.tsx")),
      ).toBe(true);
    });

    it("prints a warning every target reports once, and one target reports labeled with it", async () => {
      writeFileSync(
        join(kitDirectory, "src", "components", "Panel.json"),
        JSON.stringify({
          type: "component",
          name: "Panel",
          extensions: { vue: { omitProps: ["open"] } },
          children: [
            {
              type: "element",
              tag: "div",
              extensions: { bem: { block: "panel", blok: "typo" } },
            },
          ],
        }),
      );
      await buildCommand(kitDirectory);
      const panel = errorLines().filter((line) => line.includes("Panel.json"));
      expect(panel).toEqual([
        expect.stringMatching(
          /^src\/components\/Panel\.json: warning: The bem override has no 'blok' key.* \(at children\[0\]\.extensions\.bem\.blok\)$/,
        ),
        expect.stringMatching(
          /^src\/components\/Panel\.json \(vue\): warning: The vue override has no 'omitProps' key.* \(at extensions\.vue\.omitProps\)$/,
        ),
      ]);
    });

    it("reports what the build reports, as diagnoseKit, writing no output", async () => {
      writeFileSync(
        join(kitDirectory, "src", "components", "Panel.json"),
        JSON.stringify({
          type: "component",
          name: "Panel",
          extensions: { vue: { omitProps: ["open"] } },
          children: [{ type: "element", tag: "div" }],
        }),
      );
      writeFileSync(
        join(kitDirectory, "src", "components", "Counter.json"),
        JSON.stringify({
          type: "component",
          name: "Counter",
          props: { label: { type: "string", default: 5 } },
          children: [{ type: "element", tag: "span" }],
        }),
      );
      const report = await diagnoseKit(kitDirectory);
      expect(report.errors).toEqual([
        expect.stringMatching(/^src\/components\/Counter\.json: .*label/),
      ]);
      expect(report.warnings).toEqual([
        expect.stringMatching(
          /^src\/components\/Panel\.json \(vue\): The vue override has no 'omitProps' key.* \(at extensions\.vue\.omitProps\)$/,
        ),
      ]);
      expect(existsSync(join(kitDirectory, "dist"))).toBe(false);
      // A kit directory relative to the working directory reads the same.
      expect(await diagnoseKit(relative(process.cwd(), kitDirectory))).toEqual(
        report,
      );
      expect(console.log).not.toHaveBeenCalled();
      expect(console.error).not.toHaveBeenCalled();
    });

    describe("Svelte compiler warnings", () => {
      // The workspace's Svelte, installed in the kit as a kit targeting
      // Svelte installs it.
      const installSvelte = (): void => {
        mkdirSync(join(kitDirectory, "node_modules"), { recursive: true });
        symlinkSync(
          realpathSync(join(packageDirectory, "node_modules")) + "/svelte",
          join(kitDirectory, "node_modules", "svelte"),
          "dir",
        );
      };
      const writeTrack = (ignore?: string[]): void => {
        writeFileSync(
          join(kitDirectory, "src", "components", "Track.json"),
          JSON.stringify({
            type: "component",
            name: "Track",
            props: { onPress: { type: "() => void" } },
            children: [
              {
                type: "element",
                tag: "div",
                events: [{ name: "pointerdown", handler: "onPress" }],
                ...(ignore === undefined
                  ? {}
                  : { extensions: { svelte: { ignore } } }),
              },
            ],
          }),
        );
      };
      const trackLines = (lines: string[]): string[] =>
        lines.filter((line) => line.includes("Track.json"));
      // A printed line names its severity; diagnoseKit's report holds it apart.
      const trackDiagnostic =
        /^src\/components\/Track\.json \(svelte\): a11y_no_static_element_interactions: .*<div>.* must have an ARIA role \(at dist\/svelte\/Track\.svelte:\d+:\d+\)$/;
      const trackWarning =
        /^src\/components\/Track\.json \(svelte\): warning: a11y_no_static_element_interactions: .*<div>.* must have an ARIA role \(at dist\/svelte\/Track\.svelte:\d+:\d+\)$/;

      it("reports a warning the kit's Svelte compiler gives the emitted component, in build and diagnoseKit", async () => {
        installSvelte();
        writeTrack();
        await buildCommand(kitDirectory);
        expect(process.exitCode).toBeUndefined();
        const track = trackLines(errorLines());
        expect(track).toEqual([expect.stringMatching(trackWarning)]);
        expect(track[0]).toContain(": warning: ");
        // The location points at the element in the emitted file.
        const [, line, column] = /:(\d+):(\d+)\)$/.exec(track[0]) ?? [];
        const emitted = readFileSync(
          join(kitDirectory, "dist", "svelte", "Track.svelte"),
          "utf8",
        ).split("\n");
        expect(emitted[Number(line) - 1].slice(Number(column) - 1)).toMatch(
          /^<div/,
        );

        const report = await diagnoseKit(kitDirectory);
        expect(report.errors).toEqual([]);
        expect(trackLines(report.warnings)).toEqual([
          expect.stringMatching(trackDiagnostic),
        ]);
      });

      describe("a component the Svelte compiler cannot compile", () => {
        // The script and the Svelte override's script are joined, so the
        // function is declared twice.
        const writeTwice = (): void => {
          const script = "function removeTag() {}";
          writeFileSync(
            join(kitDirectory, "src", "components", "Twice.json"),
            JSON.stringify({
              type: "component",
              name: "Twice",
              script,
              extensions: { svelte: { script } },
              children: [{ type: "element", tag: "p" }],
            }),
          );
        };
        const twiceLines = (lines: string[]): string[] =>
          lines.filter((line) => line.includes("Twice.json"));
        const twiceDiagnostic =
          /^src\/components\/Twice\.json \(svelte\): js_parse_error: the Svelte compiler could not compile the component: .*removeTag.* \(at dist\/svelte\/Twice\.svelte:\d+:\d+\)$/;
        const twiceError =
          /^src\/components\/Twice\.json \(svelte\): error: js_parse_error: the Svelte compiler could not compile the component: .*removeTag.* \(at dist\/svelte\/Twice\.svelte:\d+:\d+\)$/;

        it("fails the build as an error and leaves the file written", async () => {
          installSvelte();
          writeTwice();
          await buildCommand(kitDirectory);
          expect(process.exitCode).toBe(1);
          expect(twiceLines(errorLines())).toEqual([
            expect.stringMatching(twiceError),
          ]);
          expect(
            existsSync(join(kitDirectory, "dist", "svelte", "Twice.svelte")),
          ).toBe(true);
          // The component is this build's, so its target still indexes it.
          expect(
            readFileSync(
              join(kitDirectory, "dist", "svelte", "index.ts"),
              "utf8",
            ),
          ).toContain("Twice");
        });

        it("is an error in diagnoseKit, beside a warning that stays one", async () => {
          installSvelte();
          writeTwice();
          writeTrack();
          const report = await diagnoseKit(kitDirectory);
          expect(twiceLines(report.errors)).toEqual([
            expect.stringMatching(twiceDiagnostic),
          ]);
          expect(trackLines(report.errors)).toEqual([]);
          expect(trackLines(report.warnings)).toEqual([
            expect.stringMatching(trackDiagnostic),
          ]);
        });
      });

      it("leaves out a warning the template ignores with a svelte-ignore comment", async () => {
        installSvelte();
        writeTrack(["a11y_no_static_element_interactions"]);
        const report = await diagnoseKit(kitDirectory);
        expect(report.errors).toEqual([]);
        expect(trackLines(report.warnings)).toEqual([]);
      });

      // Outside this package, which installs Svelte for these tests, so that
      // no Svelte above the kit can be found. JSON templates only: a
      // TypeScript one imports the engine's types from this package.
      const useKitOutsideThisPackage = (targets: TargetName[]): void => {
        rmSync(parentDirectory, { recursive: true, force: true });
        parentDirectory = mkdtempSync(join(tmpdir(), "scaffold-build-"));
        scaffoldKit({
          projectName: "built-kit",
          parentDirectory,
          targets,
          styling: [],
          includeExamples: false,
          configurationFile: "scaffold-ui-kit.json",
        });
        kitDirectory = join(parentDirectory, "built-kit");
      };
      const skippedNotes = (): unknown[] =>
        vi
          .mocked(console.error)
          .mock.calls.map(([line]) => line)
          .filter((line) => String(line).includes("not compile-checked"));

      it("checks nothing when the kit has no Svelte installed", async () => {
        useKitOutsideThisPackage(["react", "svelte"]);
        writeTrack();
        const report = await diagnoseKit(kitDirectory);
        expect(trackLines(report.warnings)).toEqual([]);
      });

      it("says the check was skipped when a kit with a Svelte target has no Svelte installed", async () => {
        useKitOutsideThisPackage(["react", "svelte"]);
        writeTrack();
        await buildCommand(kitDirectory);
        expect(process.exitCode).toBeUndefined();
        expect(skippedNotes()).toEqual([
          expect.stringMatching(/^note: .*Svelte 5 or later is not installed/),
        ]);
      });

      it("says nothing of the check when the kit has Svelte installed", async () => {
        installSvelte();
        await buildCommand(kitDirectory);
        expect(skippedNotes()).toEqual([]);
      });

      it("says nothing of the check when the kit has no Svelte target", async () => {
        useKitOutsideThisPackage(["react"]);
        await buildCommand(kitDirectory);
        expect(skippedNotes()).toEqual([]);
      });
    });
  });

  describe("output the build no longer produces", () => {
    const distributionPath = (...segments: string[]): string =>
      join(kitDirectory, "dist", ...segments);

    it("removes a deleted template's files from every target, and nothing the kit put in dist", async () => {
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      writeFileSync(distributionPath("react", "theme.css"), ":root {}\n");
      writeFileSync(distributionPath("notes.md"), "hand-written\n");

      rmSync(join(kitDirectory, "src", "components", "card.ts"));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      for (const file of [
        ["react", "Card.tsx"],
        ["vue", "Card.vue"],
        ["svelte", "Card.svelte"],
        ["html", "Card.html"],
      ]) {
        expect(existsSync(distributionPath(...file)), file.join("/")).toBe(
          false,
        );
        expect(console.log).toHaveBeenCalledWith(
          `removed dist/${file.join("/")}`,
        );
      }
      expect(existsSync(distributionPath("react", "Button.tsx"))).toBe(true);
      expect(
        readFileSync(distributionPath("react", "index.ts"), "utf8"),
      ).not.toContain("Card");
      expect(existsSync(distributionPath("react", "theme.css"))).toBe(true);
      expect(existsSync(distributionPath("notes.md"))).toBe(true);
      // The record stays out of the published dist.
      expect(
        existsSync(
          join(
            kitDirectory,
            "node_modules",
            ".cache",
            "scaffold-ui-kit",
            "build-record.json",
          ),
        ),
      ).toBe(true);
      expect(readdirSync(distributionPath())).toEqual([
        "html",
        "notes.md",
        "react",
        "scaffold-ui-kit-manifest.json",
        "svelte",
        "vue",
      ]);
    });

    it("removes a deleted driver's copy and a dropped target's output", async () => {
      writeDriver(
        join("react", "internal"),
        "use-toast.ts",
        "export const useToast = () => {};\n",
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      rmSync(join(kitDirectory, "src", "drivers"), { recursive: true });
      const configurationPath = join(kitDirectory, "scaffold-ui-kit.json");
      const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
      writeFileSync(
        configurationPath,
        JSON.stringify({
          ...configuration,
          targets: ["react", "vue", "svelte"],
        }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      // The emptied directories go with the files.
      expect(existsSync(distributionPath("react", "internal"))).toBe(false);
      expect(existsSync(distributionPath("html"))).toBe(false);
      expect(existsSync(distributionPath("vue", "Card.vue"))).toBe(true);
    });

    it("keeps a file changed since the build wrote it, with a warning", async () => {
      await buildCommand(kitDirectory);
      writeFileSync(distributionPath("react", "Card.tsx"), "// edited\n");

      rmSync(join(kitDirectory, "src", "components", "card.ts"));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      expect(readFileSync(distributionPath("react", "Card.tsx"), "utf8")).toBe(
        "// edited\n",
      );
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining(
          "dist/react/Card.tsx: warning: no longer built",
        ),
      );
      expect(existsSync(distributionPath("vue", "Card.vue"))).toBe(false);
    });

    it("keeps the files of a component renamed only by case, under the new spelling", async () => {
      await buildCommand(kitDirectory);
      // A JSON template in the module's place, as a module already loaded
      // is not read again.
      const componentsDirectory = join(kitDirectory, "src", "components");
      rmSync(join(componentsDirectory, "card.ts"));
      writeFileSync(
        join(componentsDirectory, "card.json"),
        JSON.stringify({
          type: "component",
          name: "CARD",
          children: [{ type: "element", tag: "article" }],
        }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      // Where file names ignore case the old spelling is the file the build
      // just wrote, which a removal would take with it.
      for (const [target, extension] of [
        ["react", "tsx"],
        ["vue", "vue"],
        ["svelte", "svelte"],
        ["html", "html"],
      ]) {
        const files = readdirSync(distributionPath(target));
        expect(files, target).toContain(`CARD.${extension}`);
        expect(files, target).not.toContain(`Card.${extension}`);
      }
      expect(console.error).not.toHaveBeenCalledWith(
        expect.stringContaining("no longer built"),
      );
    });

    it("fails on two templates that declare one component name", async () => {
      writeFileSync(
        join(kitDirectory, "src", "components", "second-card.json"),
        JSON.stringify({
          type: "component",
          name: "Card",
          children: [{ type: "element", tag: "div" }],
        }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(console.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /error: The component name 'Card' is also src\/components\/\S+'s, and the two would write the same files/,
        ),
      );
    });

    it("removes nothing when the build fails, and catches up on the next good one", async () => {
      await buildCommand(kitDirectory);
      const componentsDirectory = join(kitDirectory, "src", "components");
      const brokenCardPath = join(componentsDirectory, "card.json");

      // A template that fails to process keeps its last good output.
      rmSync(join(componentsDirectory, "card.ts"));
      writeFileSync(brokenCardPath, JSON.stringify({ type: "nonsense" }));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(existsSync(distributionPath("react", "Card.tsx"))).toBe(true);

      rmSync(brokenCardPath);
      process.exitCode = undefined;
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(existsSync(distributionPath("react", "Card.tsx"))).toBe(false);
    });

    it("keeps a failed component's barrel entry from the last build, and adds the components this build made", async () => {
      await buildCommand(kitDirectory);
      const barrelPath = distributionPath("react", "index.ts");
      expect(readFileSync(barrelPath, "utf8")).toContain("from './Card'");

      const componentsDirectory = join(kitDirectory, "src", "components");
      // Pill is new in a build where Card fails.
      writeFileSync(
        join(componentsDirectory, "pill.json"),
        JSON.stringify({
          type: "component",
          name: "Pill",
          children: [{ type: "element", tag: "span" }],
        }),
      );
      rmSync(join(componentsDirectory, "card.ts"));
      writeFileSync(
        join(componentsDirectory, "card.json"),
        JSON.stringify({ type: "nonsense" }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(existsSync(distributionPath("react", "Card.tsx"))).toBe(true);
      expect(existsSync(distributionPath("react", "Pill.tsx"))).toBe(true);
      const barrel = readFileSync(barrelPath, "utf8");
      expect(barrel).toContain("from './Pill'");
      expect(barrel).toContain("from './Button'");
      expect(barrel.match(/from '\.\/Card'/g)).toHaveLength(1);
      const vueBarrel = readFileSync(
        distributionPath("vue", "index.ts"),
        "utf8",
      );
      expect(vueBarrel).toContain(
        "export { default as Card } from './Card.vue';",
      );
      expect(vueBarrel).toContain("export * from './Card.vue';");
      expect(vueBarrel).toContain("from './Pill.vue'");
      const warnings = vi
        .mocked(console.error)
        .mock.calls.map(([line]) => String(line))
        .filter((line) => line.startsWith("dist/react: warning:"));
      expect(warnings).toEqual([
        "dist/react: warning: Card failed to build, so its files from the last build stay, and the target's index files keep naming them until a build succeeds",
      ]);
    });

    it("drops a failed component's entry once its files are gone", async () => {
      await buildCommand(kitDirectory);
      const componentsDirectory = join(kitDirectory, "src", "components");
      rmSync(join(componentsDirectory, "card.ts"));
      writeFileSync(
        join(componentsDirectory, "card.json"),
        JSON.stringify({ type: "nonsense" }),
      );
      rmSync(distributionPath("react", "Card.tsx"));
      // A stylesheet of the same name is not what the barrel imports.
      writeFileSync(distributionPath("react", "Card.css"), ".card {}\n");
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(
        readFileSync(distributionPath("react", "index.ts"), "utf8"),
      ).not.toContain("Card");
    });

    it("writes the barrel of a failed build when there is none yet", async () => {
      writeFileSync(
        join(kitDirectory, "src", "components", "broken.json"),
        JSON.stringify({ type: "nonsense" }),
      );
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      const barrel = readFileSync(
        distributionPath("react", "index.ts"),
        "utf8",
      );
      expect(barrel).toContain("from './Card'");
      expect(barrel).not.toContain("Broken");
    });
  });

  it("errors without a configuration file", async () => {
    rmSync(join(kitDirectory, "scaffold-ui-kit.json"));
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
  });

  it("builds a kit configured by the scaffold-ui-kit.ts initialize writes", async () => {
    const typed = mkdtempSync(join(packageDirectory, ".test-build-"));
    try {
      scaffoldKit({
        projectName: "typed-kit",
        parentDirectory: typed,
        targets: ["react"],
        styling: ["bem"],
        includeExamples: true,
        includePreview: false,
      });
      const typedKit = join(typed, "typed-kit");
      // The kit imports defineKit from scaffold-ui-kit, which a kit installs.
      mkdirSync(join(typedKit, "node_modules"));
      symlinkSync(
        packageDirectory,
        join(typedKit, "node_modules", "scaffold-ui-kit"),
      );
      await buildCommand(typedKit);
      expect(process.exitCode).toBeUndefined();
      expect(existsSync(join(typedKit, "dist", "react", "Button.tsx"))).toBe(
        true,
      );
    } finally {
      rmSync(typed, { recursive: true, force: true });
    }
  });

  it("reads scaffold-ui-kit.config.json under its old name, warning once in its name", async () => {
    renameSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      join(kitDirectory, "scaffold-ui-kit.config.json"),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const warnings = vi
      .mocked(console.error)
      .mock.calls.map(([line]) => String(line))
      .filter((line) => line.includes("old name"));
    expect(warnings).toEqual([
      "scaffold-ui-kit.config.json: warning: the kit configuration is read under its old name, which stops being read in 3.0.0; rename it to scaffold-ui-kit.json, or write it as scaffold-ui-kit.ts with defineKit",
    ]);
  });

  it("builds with the configuration --configuration names", async () => {
    renameSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      join(kitDirectory, "kit-configuration.json"),
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
    await buildCommand(kitDirectory, {
      configuration: join(kitDirectory, "kit-configuration.json"),
    });
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(kitDirectory, "dist", "react", "Button.tsx"))).toBe(
      true,
    );
  });

  it("errors when src/components has no templates", async () => {
    rmSync(join(kitDirectory, "src", "components"), {
      recursive: true,
      force: true,
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
  });
});

describe("the kit manifest", () => {
  const manifestPath = (): string =>
    join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the manifest is read as the JSON the build wrote
  const readManifest = (): any =>
    JSON.parse(readFileSync(manifestPath(), "utf8"));
  const writeConfiguration = (configuration: Record<string, unknown>): void => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({ name: "built-kit", styling: [], ...configuration }),
    );
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the kit's package.json, edited in place as parsed JSON
  const updatePackage = (update: (kitPackage: any) => void): void => {
    const packagePath = join(kitDirectory, "package.json");
    const kitPackage = JSON.parse(readFileSync(packagePath, "utf8"));
    update(kitPackage);
    writeFileSync(packagePath, JSON.stringify(kitPackage));
  };
  const errors = (): string[] =>
    vi.mocked(console.error).mock.calls.map(([message]) => String(message));
  const writeTemplate = (file: string, source: string[]): void => {
    writeFileSync(
      join(kitDirectory, "src", "components", file),
      [...source, ""].join("\n"),
    );
  };

  it("records each component per target with the imports the exports give", async () => {
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    const manifest = readManifest();
    expect(manifest).toMatchObject({
      format: 1,
      kit: { name: "built-kit", version: "0.1.0" },
      targets: ["react", "vue", "svelte", "html"],
      consumerConfiguration: "built-kit.json",
      ownership: "partial",
      shared: [],
    });
    expect(Object.keys(manifest.components)).toEqual(["Button", "Card"]);
    expect(manifest.components.Button.kebabName).toBe("button");
    expect(manifest.components.Button.files.react.component).toEqual({
      path: "dist/react/Button.tsx",
      import: "built-kit/react/Button",
      // React places its stylesheet beside the component by default.
      imports: ["react", "./Button.css"],
    });
    expect(manifest.components.Button.files.vue.component).toMatchObject({
      path: "dist/vue/Button.vue",
      import: "built-kit/vue/Button.vue",
    });
    // An html page has no module to import: its consumers copy it.
    // It links the stylesheet the html target writes beside it by default.
    expect(manifest.components.Button.files.html.component).toEqual({
      path: "dist/html/Button.html",
      imports: ["Button.css"],
    });
  });

  it("records a compound root's parts and each part's compound", async () => {
    writeTemplate("dialog.ts", [
      "export default {",
      "  type: 'component',",
      "  name: 'Dialog',",
      "  parts: ['DialogTrigger'],",
      "  children: [{ type: 'element', tag: 'div' }],",
      "};",
    ]);
    writeTemplate("dialog-trigger.ts", [
      "export default {",
      "  type: 'component',",
      "  name: 'DialogTrigger',",
      "  children: [{ type: 'element', tag: 'button' }],",
      "};",
    ]);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    const { components } = readManifest();
    expect(components.Dialog.parts).toEqual(["DialogTrigger"]);
    expect(components.DialogTrigger.partOf).toBe("Dialog");
    expect(components.DialogTrigger.kebabName).toBe("dialog-trigger");
    expect(components.Button.parts).toBeUndefined();
    expect(components.Button.partOf).toBeUndefined();
  });

  it("fails on a part that is not a component of the kit", async () => {
    writeTemplate("dialog.ts", [
      "export default {",
      "  type: 'component',",
      "  name: 'Dialog',",
      "  parts: ['DialogTriger'],",
      "  children: [{ type: 'element', tag: 'div' }],",
      "};",
    ]);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errors()).toContain(
      "Dialog: error: parts names 'DialogTriger', which is not a component of the kit",
    );
    expect(existsSync(manifestPath())).toBe(false);
  });

  describe("parts of a compound whose root has no template", () => {
    const writeDriver = (name: string): void => {
      const directory = join(kitDirectory, "src", "drivers", "react");
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, `${name}.tsx`),
        `export function ${name}() { return <div />; }\n`,
      );
    };
    const writeHeader = (): void => {
      writeTemplate("shell-header.ts", [
        "export default {",
        "  type: 'component',",
        "  name: 'ShellHeader',",
        "  children: [{ type: 'element', tag: 'header' }],",
        "};",
      ]);
    };

    it("records the configuration's parts on a hand-written root and each part's compound", async () => {
      writeDriver("Shell");
      writeHeader();
      writeConfiguration({
        targets: ["react"],
        parts: { Shell: ["ShellHeader"] },
      });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();

      const { components } = readManifest();
      expect(components.Shell.parts).toEqual(["ShellHeader"]);
      expect(components.ShellHeader.partOf).toBe("Shell");
    });

    it("fails on a root that has a template, which lists its own parts", async () => {
      writeConfiguration({ targets: ["react"], parts: { Card: ["Button"] } });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(errors()).toContain(
        "scaffold-ui-kit.json: error: parts names 'Card', which has a template; list its parts in the template's parts instead",
      );
      expect(existsSync(manifestPath())).toBe(false);
    });

    it("fails on a root that is not a component of the kit", async () => {
      writeConfiguration({ targets: ["react"], parts: { Shel: ["Button"] } });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(errors()).toContain(
        "scaffold-ui-kit.json: error: parts names 'Shel', which is not a component of the kit",
      );
      expect(existsSync(manifestPath())).toBe(false);
    });

    it("fails on a part that a template root also lists", async () => {
      writeDriver("Shell");
      writeHeader();
      writeTemplate("dialog.ts", [
        "export default {",
        "  type: 'component',",
        "  name: 'Dialog',",
        "  parts: ['ShellHeader'],",
        "  children: [{ type: 'element', tag: 'div' }],",
        "};",
      ]);
      writeConfiguration({
        targets: ["react"],
        parts: { Shell: ["ShellHeader"] },
      });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBe(1);
      expect(errors()).toContain(
        "Shell: error: parts names 'ShellHeader', which is already a part of 'Dialog'; a part belongs to one compound",
      );
      expect(existsSync(manifestPath())).toBe(false);
    });
  });

  it("fails on a piece no export reaches under declared partial ownership, naming the export to add", async () => {
    updatePackage((kitPackage) => {
      kitPackage.exports = { "./react": "./dist/react/index.ts" };
    });
    // Each component one file, so one export reaches them.
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "in-file",
      add: { ownership: "partial" },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errors()).toContain(
      'package.json: error: no export reaches dist/react/Button.tsx, dist/react/Card.tsx; for example, add "./react/*": "./dist/react/*.tsx" to "exports"',
    );
    expect(
      errors().filter((line) =>
        line.includes("builds only for full ownership"),
      ),
    ).toHaveLength(1);
    expect(existsSync(manifestPath())).toBe(false);
  });

  it("builds a kit that declares no ownership and exports only its barrels for full ownership, with a warning", async () => {
    // A kit as 2.2.1 built it: barrels only, no add.ownership.
    updatePackage((kitPackage) => {
      kitPackage.exports = { "./react": "./dist/react/index.ts" };
    });
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "scss",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(errors().filter((line) => line.includes("error:"))).toEqual([]);
    expect(errors()).toContain(
      'package.json: warning: no export reaches dist/react/Button.tsx, dist/react/Card.tsx; for example, add "./react/*": "./dist/react/*.tsx" to "exports"',
    );
    expect(
      errors().filter((line) =>
        line.includes('set add.ownership to "partial"'),
      ),
    ).toHaveLength(1);
    const manifest = readManifest();
    expect(manifest.ownership).toBe("full");
    // A sheet no linked module links and no consumer imports is not compiled.
    expect(existsSync(join(kitDirectory, "dist", "stylesheets"))).toBe(false);
    expect(manifest.components.Button.files.react.css).toBeUndefined();
  });

  it("records full ownership when only some pieces have an export, and warns of the rest", async () => {
    updatePackage((kitPackage) => {
      kitPackage.exports = {
        "./react": "./dist/react/index.ts",
        "./react/Button": "./dist/react/Button.tsx",
      };
    });
    writeConfiguration({ targets: ["react"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(errors()).toContain(
      'package.json: warning: no export reaches dist/react/Card.tsx; for example, add "./react/*": "./dist/react/*.tsx" to "exports"',
    );
    const manifest = readManifest();
    expect(manifest.ownership).toBe("full");
    expect(manifest.components.Button.files.react.component.import).toBe(
      "built-kit/react/Button",
    );
  });

  it("builds a kit that exports only its barrels for declared full ownership", async () => {
    updatePackage((kitPackage) => {
      kitPackage.exports = { "./react": "./dist/react/index.ts" };
    });
    writeConfiguration({ targets: ["react"], add: { ownership: "full" } });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      errors().filter((line) => line.includes("no export reaches")),
    ).toEqual([]);
    const manifest = readManifest();
    expect(manifest.ownership).toBe("full");
    expect(manifest.components.Button.files.react.component.import).toBe(
      undefined,
    );
  });

  it("compiles each component stylesheet to css for a consumer who owns only the component", async () => {
    writeConfiguration({
      targets: ["react", "vue"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "scss",
      add: { ownership: "partial" },
      stylingLayer: {
        name: "kit.components",
        order: ["kit.components", "kit.owned"],
        owned: "kit.owned",
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    expect(
      readFileSync(
        join(kitDirectory, "dist", "stylesheets", "Button.css"),
        "utf8",
      ),
    ).toContain("@layer kit.components");
    const manifest = readManifest();
    expect(manifest.stylingLayer).toMatchObject({
      name: "kit.components",
      order: ["kit.components", "kit.owned"],
      owned: "kit.owned",
      orderModules: [
        { path: "dist/react/_layer-order.scss", imports: [] },
        { path: "dist/vue/_layer-order.scss", imports: [] },
      ],
    });
    expect(manifest.stylingLayer.orderModules).toHaveLength(2);
    expect(manifest.components.Button.files.react).toMatchObject({
      component: { imports: ["react", "./Button.scss"] },
      stylesheet: { path: "dist/react/Button.scss" },
      css: {
        path: "dist/stylesheets/Button.css",
        import: "built-kit/stylesheets/Button.css",
      },
    });
    expect(manifest.components.Button.files.vue.css.path).toBe(
      "dist/stylesheets/Button.css",
    );
  });

  it("records the css of a css kit as its stylesheet", async () => {
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "separate-file",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(readManifest().components.Button.files.react.css).toEqual({
      path: "dist/react/Button.css",
      import: "built-kit/react/Button.css",
      imports: [],
    });
  });

  it("warns that a stylesheet-only consumer loads the kit sheet too, unless stylesheetLink is both", async () => {
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "separate-file",
    });
    await buildCommand(kitDirectory);
    expect(readManifest().ownership).toBe("partial");
    const warning = (): string[] =>
      errors().filter((line) =>
        line.includes("loads the kit's stylesheet too, beside their copy"),
      );
    expect(warning()).toHaveLength(1);
    expect(warning()[0]).toContain('set stylesheetLink to "both"');

    vi.mocked(console.error).mockClear();
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "separate-file",
      stylesheetLink: "none",
    });
    await buildCommand(kitDirectory);
    expect(warning()).toEqual([]);
  });

  it("records shared modules by name with the import the exports give", async () => {
    mkdirSync(join(kitDirectory, "src", "scripts"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "scripts", "index.ts"),
      "export * from './ids';\n",
    );
    writeFileSync(
      join(kitDirectory, "src", "scripts", "ids.ts"),
      "export const nextId = () => 1;\n",
    );
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "theme.css"),
      ":root {}\n",
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./scripts/*"] = "./src/scripts/*.ts";
      kitPackage.exports["./theme.css"] = "./src/styles/theme.css";
      kitPackage.files.push("src/scripts", "src/styles");
    });
    writeConfiguration({
      targets: ["react"],
      add: {
        shared: [
          {
            name: "scripts",
            source: "src/scripts",
            copy: "reached",
            exclude: ["index.ts"],
          },
          { source: "src/styles/theme.css" },
        ],
        notes: ["Import the theme once."],
        consumerConfiguration: "kit-settings.json",
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();

    const manifest = readManifest();
    expect(manifest.consumerConfiguration).toBe("kit-settings.json");
    expect(manifest.notes).toEqual(["Import the theme once."]);
    expect(manifest.shared).toEqual([
      {
        name: "scripts",
        source: "src/scripts",
        import: "built-kit/scripts",
        copy: "reached",
        files: [
          {
            path: "src/scripts/ids.ts",
            import: "built-kit/scripts/ids",
            imports: [],
          },
        ],
      },
      {
        name: "theme",
        source: "src/styles/theme.css",
        import: "built-kit/theme.css",
        copy: "all",
        files: [
          {
            path: "src/styles/theme.css",
            import: "built-kit/theme.css",
            imports: [],
          },
        ],
      },
    ]);
  });

  it("fails on a shared module no export reaches", async () => {
    mkdirSync(join(kitDirectory, "src", "scripts"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "scripts", "ids.ts"),
      "export const nextId = () => 1;\n",
    );
    writeConfiguration({
      targets: ["react"],
      add: { shared: [{ source: "src/scripts" }], ownership: "partial" },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(
      errors().find((line) => line.includes("no export reaches src/scripts")),
    ).toContain('add "./scripts/*": "./src/scripts/*.ts"');
  });

  it("warns of a deprecated destination and specifier and builds", async () => {
    mkdirSync(join(kitDirectory, "src", "lib"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "lib", "index.ts"),
      'export const cn = () => "";\n',
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./lib"] = "./src/lib/index.ts";
    });
    writeConfiguration({
      targets: ["react"],
      add: {
        shared: [
          { source: "src/lib", destination: "lib", specifier: "built-kit/lib" },
        ],
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      errors().filter((line) =>
        line.includes(
          "add.shared[0].destination, add.shared[0].specifier are deprecated",
        ),
      ),
    ).toHaveLength(1);
    expect(readManifest().shared[0]).toMatchObject({
      name: "lib",
      import: "built-kit/lib",
    });
  });

  it("fails when package.json files leaves the manifest out", async () => {
    updatePackage((kitPackage) => {
      kitPackage.files = ["bin", "dist/react", "README.md"];
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(errors()).toContain(
      'package.json: error: "files" leaves out dist/scaffold-ui-kit-manifest.json, which the kit\'s consumer command reads; add "dist"',
    );
  });

  it("only warns of files leaving the manifest out when the kit declares no ownership", async () => {
    updatePackage((kitPackage) => {
      kitPackage.files = ["bin", "dist/react", "README.md"];
    });
    writeConfiguration({ targets: ["react"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(errors()).toContain(
      'package.json: warning: "files" leaves out dist/scaffold-ui-kit-manifest.json, which the kit\'s consumer command reads; add "dist"',
    );
  });

  it("reports a shared module package.json files would not publish, naming the entry to add", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "theme.css"),
      ":root {}\n",
    );
    mkdirSync(join(kitDirectory, "src", "scripts"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "scripts", "ids.ts"),
      "export const nextId = () => 1;\n",
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./theme.css"] = "./src/styles/theme.css";
      kitPackage.exports["./scripts/*"] = "./src/scripts/*.ts";
    });
    const shared = [
      { source: "src/styles/theme.css" },
      { source: "src/scripts" },
    ];
    const lines = [
      '"files" leaves out src/styles/theme.css, the shared module \'theme\', so the published package does not hold what the kit\'s consumer command copies; add "src/styles/theme.css" to "files"',
      '"files" leaves out src/scripts, the shared module \'scripts\', so the published package does not hold what the kit\'s consumer command copies; add "src/scripts" to "files"',
    ];
    // A warning per module, under a declared ownership too: the kit
    // builds, and works where it is used without being published.
    for (const add of [{ shared }, { shared, ownership: "full" }]) {
      writeConfiguration({ targets: ["react"], add });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(
        errors().filter((line) => line.includes('"files" leaves out')),
      ).toEqual(lines.map((line) => `package.json: warning: ${line}`));
      vi.mocked(console.error).mockClear();
    }
  });

  it("accepts a shared module a files entry, a directory above it or a glob publishes", async () => {
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "theme.css"),
      ":root {}\n",
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./theme.css"] = "./src/styles/theme.css";
    });
    writeConfiguration({
      targets: ["react"],
      add: { shared: [{ source: "src/styles/theme.css" }], ownership: "full" },
    });
    const listed = (
      JSON.parse(readFileSync(join(kitDirectory, "package.json"), "utf8")) as {
        files: string[];
      }
    ).files;
    for (const entry of ["src/styles/theme.css", "src", "src/**/*.css"]) {
      updatePackage((kitPackage) => {
        kitPackage.files = [...listed, entry];
      });
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(
        errors().filter((line) => line.includes('"files" leaves out')),
      ).toEqual([]);
    }
    // A package without "files" publishes everything.
    updatePackage((kitPackage) => {
      delete kitPackage.files;
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
  });

  it("keeps the last good manifest when a build fails", async () => {
    await buildCommand(kitDirectory);
    const written = readFileSync(manifestPath(), "utf8");
    writeTemplate("broken.ts", ['export default { type: "component" };']);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(readFileSync(manifestPath(), "utf8")).toBe(written);
  });
});

describe("the naming module", () => {
  const writeConfiguration = (configuration: Record<string, unknown>): void => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react", "vue", "svelte", "html"],
        ...configuration,
      }),
    );
  };
  const writeFile = (path: string, content: string): void => {
    mkdirSync(join(kitDirectory, path, ".."), { recursive: true });
    writeFileSync(join(kitDirectory, path), content);
  };
  const built = (...parts: string[]): string =>
    readFileSync(join(kitDirectory, "dist", ...parts), "utf8");
  const messages = (): string[] =>
    vi.mocked(console.error).mock.calls.map(([message]) => String(message));
  /**
   * The `naming` a built naming module exports, run against the package it
   * imports, as resolved from the extension that spells the build's classes.
   */
  const namingOf = (
    source: string,
  ): ((component: string) => (part?: string, ...rest: unknown[]) => string) => {
    const match = /^import \{ (\w+) \} from '([\w-]+)';$/m.exec(source)!;
    const extension =
      match[2] === "use-bem" ? "extension-bem" : "extension-suit";
    const library = createRequire(
      join(packageDirectory, "..", extension, "package.json"),
    )(match[2]);
    const body = source
      .replace(match[0], "")
      .replace("export const naming =", "return");
    return new Function(match[1], body)(library[match[1]]);
  };
  const driver =
    "import { naming } from './naming';\nimport { Button } from './Button';\n\nconst button = naming('Button');\n\nexport function Fancy() { return <Button label={button(undefined, { wide: true })} />; }\n";
  /** A helper module of each target's drivers that imports the module. */
  const importNamingIn = (...targets: string[]): void => {
    for (const target of targets) {
      writeFile(
        `src/drivers/${target}/classes.ts`,
        "import { naming } from './naming';\nexport const button = naming('Button');\n",
      );
    }
  };

  it("writes a BEM instance into each scripted target, spelling the classes the build gives", async () => {
    writeConfiguration({
      styling: ["bem"],
      naming: { namespace: "acme" },
      bem: { casing: { block: "pascal" }, state: "class" },
    });
    importNamingIn("react", "vue", "svelte");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    for (const target of ["react", "vue", "svelte"]) {
      expect(built(target, "naming.ts")).toBe(
        [
          "import { createBemNaming } from 'use-bem';",
          "",
          "/**",
          " * The kit's class names, spelled as its components spell them.",
          " * `naming(component)` returns the component's class name generator:",
          " * called with a part, modifiers and states, it returns their classes,",
          " * and its `selector(...)` returns the selector of the same node.",
          " *",
          " * @example",
          " * const scrollArea = naming('ScrollArea');",
          " * scrollArea(undefined, { scrolling: true }); // the root's classes",
          " * scrollArea('grip', undefined, { dragging: true }); // a part's classes",
          " * element.closest(scrollArea.selector('grip'));",
          " */",
          "export const naming = createBemNaming({",
          "  elementSeparator: '__',",
          "  modifierSeparator: '--',",
          "  state: 'class',",
          "  statePrefix: 'is-',",
          "  casing: {",
          "    block: 'pascal',",
          "    element: 'kebab',",
          "    modifier: 'kebab',",
          "    state: 'kebab',",
          "  },",
          "  namespace: 'acme',",
          "}).createBem;",
          "",
        ].join("\n"),
      );
    }
    expect(existsSync(join(kitDirectory, "dist", "html", "naming.ts"))).toBe(
      false,
    );
    // The barrel re-exports components, not the module.
    expect(built("react", "index.ts")).not.toContain("naming");
    const button = namingOf(built("react", "naming.ts"))("Button");
    expect(button()).toBe("AcmeButton");
    expect(built("html", "Button.html")).toContain(
      `class="button ${button()}"`,
    );
    expect(button(undefined, "primary")).toBe(
      `${button()} ${button()}--primary`,
    );
    expect(button("label", "wide", { open: true })).toBe(
      "AcmeButton__label AcmeButton__label--wide is-open",
    );
  });

  it("writes a SUIT CSS instance under suit", async () => {
    writeConfiguration({
      targets: ["react", "html"],
      styling: ["suit"],
      naming: { namespace: "acme" },
    });
    importNamingIn("react");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const source = built("react", "naming.ts");
    expect(source).toContain("import { createSuitNaming } from 'use-suit';");
    expect(source).toContain(
      [
        "export const naming = createSuitNaming({",
        "  casing: {",
        "    componentName: 'pascal',",
        "    descendantName: 'camel',",
        "    modifier: 'camel',",
        "    state: 'camel',",
        "  },",
        "  namespace: 'acme',",
        "}).createSuit;",
      ].join("\n"),
    );
    const button = namingOf(source)("Button");
    expect(built("html", "Button.html")).toContain(
      `class="button ${button()}"`,
    );
    expect(button(undefined, "primary")).toBe(
      `${button()} ${button()}--primary`,
    );
    expect(button("icon-label", undefined, { open: true })).toBe(
      "acme-Button-iconLabel is-open",
    );
  });

  it("copies a driver importing it, and the manifest has a copy take it as a helper", async () => {
    writeConfiguration({ targets: ["react"], styling: ["bem"] });
    writeFile("src/drivers/react/Fancy.tsx", driver);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(built("react", "Fancy.tsx")).toBe(driver);
    const manifest = JSON.parse(built("scaffold-ui-kit-manifest.json"));
    expect(manifest.components.Fancy.files.react.helpers).toEqual([
      { path: "dist/react/naming.ts", imports: ["use-bem"] },
    ]);
    expect(manifest.components.Button.files.react.helpers).toBeUndefined();
  });

  for (const [convention, packageName] of [
    ["bem", "use-bem"],
    ["suit", "use-suit"],
  ] as const) {
    it(`warns once when the kit's dependencies and peerDependencies lack ${packageName}, until either lists it`, async () => {
      writeConfiguration({ targets: ["react", "vue"], styling: [convention] });
      importNamingIn("react", "vue");
      const warning = `package.json: warning: lists no '${packageName}' in its dependencies or peerDependencies, and the naming.ts the build writes imports it; a consumer who copies a driver or component that imports naming.ts copies it too, so add '${packageName}' to dependencies or peerDependencies`;
      const packagePath = join(kitDirectory, "package.json");
      const kitPackage = JSON.parse(readFileSync(packagePath, "utf8"));
      kitPackage.devDependencies = {
        ...kitPackage.devDependencies,
        [packageName]: "^2.2.0",
      };
      writeFileSync(packagePath, JSON.stringify(kitPackage, null, 2));
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(messages().filter((message) => message === warning)).toHaveLength(
        1,
      );

      for (const field of ["peerDependencies", "dependencies"]) {
        vi.mocked(console.error).mockClear();
        writeFileSync(
          packagePath,
          JSON.stringify(
            {
              ...kitPackage,
              [field]: { ...kitPackage[field], [packageName]: "^2.2.0" },
            },
            null,
            2,
          ),
        );
        await buildCommand(kitDirectory);
        expect(process.exitCode).toBeUndefined();
        expect(messages().join("\n")).not.toContain(packageName);
      }
    });
  }

  /** A template whose react component imports the module. */
  const cardImportingNaming =
    "export default { type: 'component', name: 'Card', extensions: { react: { imports: [\"import { naming } from './naming';\"], script: \"const card = naming('Card');\" } }, children: [{ type: 'element', tag: 'div', children: [{ type: 'slot' }] }] };\n";

  for (const convention of ["bem", "suit"] as const) {
    it(`is written under ${convention} where only a generated component's template imports it, and the component takes it as a helper`, async () => {
      writeConfiguration({ targets: ["react"], styling: [convention] });
      writeFile("src/components/card.ts", cardImportingNaming);
      await buildCommand(kitDirectory);
      expect(process.exitCode).toBeUndefined();
      expect(built("react", "Card.tsx")).toContain(
        "import { naming } from './naming';",
      );
      expect(built("react", "naming.ts")).toContain(`from 'use-${convention}'`);
      const manifest = JSON.parse(built("scaffold-ui-kit-manifest.json"));
      expect(manifest.components.Card.files.react.helpers).toEqual([
        { path: "dist/react/naming.ts", imports: [`use-${convention}`] },
      ]);
    });
  }

  it("fails the build, naming the template and the styling, when a generated component imports it under no naming convention", async () => {
    writeConfiguration({ targets: ["react"], styling: ["tailwind"] });
    writeFile("src/components/card.ts", cardImportingNaming);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(kitDirectory, "dist", "react", "naming.ts"))).toBe(
      false,
    );
    expect(messages()).toContain(
      "src/components/card.ts: error: the component this template generates imports './naming', the naming module the build writes only under a naming convention (bem or suit), which the kit's styling (tailwind) does not apply; under this styling the component takes its classes some other way, such as from a prop or a constant of its own",
    );
  });

  it("fails the build when a generated component imports it under CSS Modules", async () => {
    writeConfiguration({
      targets: ["react"],
      styling: ["bem"],
      stylingClassScope: "module",
    });
    writeFile("src/components/card.ts", cardImportingNaming);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(messages()).toContain(
      "src/components/card.ts: error: the component this template generates imports './naming', the naming module the build does not write under the kit's styling (bem): its classes are scoped by CSS Modules (stylingClassScope: 'module'), so no naming convention spells them; read them from the stylesheet the component imports",
    );
  });

  it("is written under no styling without a naming convention, and a driver importing it fails the build", async () => {
    writeConfiguration({ targets: ["react", "vue"], styling: ["tailwind"] });
    writeFile("src/drivers/react/Fancy.tsx", driver);
    writeFile(
      "src/drivers/vue/fancy/classes.ts",
      "import { naming } from '../naming';\nexport const fancy = naming('Fancy');\n",
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(kitDirectory, "dist", "react", "naming.ts"))).toBe(
      false,
    );
    expect(existsSync(join(kitDirectory, "dist", "react", "Fancy.tsx"))).toBe(
      false,
    );
    expect(messages()).toContain(
      "drivers/react/Fancy.tsx: error: imports './naming', the naming module the build writes only under a naming convention (bem or suit), which the kit's styling (tailwind) does not apply; under this styling the driver takes its classes some other way, such as from a prop or a constant of its own",
    );
    expect(messages()).toContain(
      "drivers/vue/fancy/classes.ts: error: imports '../naming', the naming module the build writes only under a naming convention (bem or suit), which the kit's styling (tailwind) does not apply; under this styling the driver takes its classes some other way, such as from a prop or a constant of its own",
    );
  });

  it("is written under no CSS Modules styling, and a driver importing it fails the build", async () => {
    writeConfiguration({
      targets: ["react"],
      styling: ["bem"],
      stylingClassScope: "module",
    });
    writeFile("src/drivers/react/Fancy.tsx", driver);
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(kitDirectory, "dist", "react", "naming.ts"))).toBe(
      false,
    );
    expect(messages()).toContain(
      "drivers/react/Fancy.tsx: error: imports './naming', the naming module the build does not write under the kit's styling (bem): its classes are scoped by CSS Modules (stylingClassScope: 'module'), so no naming convention spells them; read them from the stylesheet the component imports",
    );
  });

  it("leads a driver's import to the kit's own naming module where the build writes none", async () => {
    writeConfiguration({ targets: ["react"], styling: ["tailwind"] });
    writeFile("src/drivers/react/Fancy.tsx", driver);
    writeFile(
      "src/drivers/react/naming.ts",
      "export const naming = (name: string) => () => name;\n",
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(built("react", "naming.ts")).toContain("export const naming = (");
  });

  it("is not written into a bem kit whose drivers do not import it, where a component named Naming builds", async () => {
    writeConfiguration({ targets: ["react"], styling: ["bem"] });
    writeFile(
      "src/drivers/react/Fancy.tsx",
      "import { Button } from './Button';\n\nexport function Fancy() { return <Button label=\"x\" />; }\n",
    );
    writeFile(
      "src/components/naming.ts",
      "export default { type: 'component', name: 'Naming', children: [{ type: 'element', tag: 'span' }] };\n",
    );
    await buildCommand(kitDirectory);
    expect(messages().filter((line) => line.includes("error"))).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(kitDirectory, "dist", "react", "naming.ts"))).toBe(
      false,
    );
    expect(built("react", "Naming.tsx")).toContain("export function Naming");
  });

  it("is written only into the targets whose drivers import it", async () => {
    writeConfiguration({ targets: ["react", "vue"], styling: ["bem"] });
    importNamingIn("vue");
    // No react driver imports it, so the kit's own module is copied there.
    writeFile("src/drivers/react/naming.ts", "export const naming = 1;\n");
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(built("react", "naming.ts")).toBe("export const naming = 1;\n");
    expect(built("vue", "naming.ts")).toContain("from 'use-bem'");
  });

  it("fails on a driver or a component sharing its name", async () => {
    writeConfiguration({ targets: ["react", "vue"], styling: ["bem"] });
    importNamingIn("react", "vue");
    writeFile("src/drivers/react/naming.ts", "export const naming = 1;\n");
    writeFile("src/drivers/vue/Naming.vue", "<template><span /></template>\n");
    writeFile(
      "src/components/naming.ts",
      "export default { type: 'component', name: 'naming', children: [{ type: 'element', tag: 'span' }] };\n",
    );
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    expect(messages()).toContain(
      "drivers/react/naming.ts: error: shares its name with the naming module the build writes at dist/react/naming.ts, which drivers import as './naming'; rename the driver",
    );
    expect(messages()).toContain(
      "drivers/vue/Naming.vue: error: shares its name with the naming module the build writes at dist/vue/naming.ts, which drivers import as './naming'; rename the driver",
    );
    expect(messages()).toContain(
      "dist/react/naming.tsx: error: shares its name with the naming module the build writes at dist/react/naming.ts, which drivers import as './naming'; rename the component",
    );
  });

  it("is removed once no driver imports it", async () => {
    writeConfiguration({ targets: ["react"], styling: ["bem"] });
    importNamingIn("react");
    await buildCommand(kitDirectory);
    expect(existsSync(join(kitDirectory, "dist", "react", "naming.ts"))).toBe(
      true,
    );
    rmSync(join(kitDirectory, "src", "drivers", "react", "classes.ts"));
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(kitDirectory, "dist", "react", "naming.ts"))).toBe(
      false,
    );
  });
});

describe("a kit's own pkg: URLs", () => {
  const writeKit = (configuration: Record<string, unknown>): void => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({
        name: "built-kit",
        targets: ["react"],
        styling: [],
        stylesheetPlacement: "separate-file",
        ...configuration,
      }),
    );
    const packagePath = join(kitDirectory, "package.json");
    const kitPackage = JSON.parse(readFileSync(packagePath, "utf8"));
    kitPackage.exports["./styles/*"] = "./src/styles/*.scss";
    writeFileSync(packagePath, JSON.stringify(kitPackage));
    mkdirSync(join(kitDirectory, "src", "styles"), { recursive: true });
    writeFileSync(
      join(kitDirectory, "src", "styles", "_tokens.scss"),
      "$chip-gap: 4px;\n",
    );
    // Another package's styles, which Sass's own package importer resolves.
    const otherPackage = join(kitDirectory, "node_modules", "other-styles");
    mkdirSync(otherPackage, { recursive: true });
    writeFileSync(
      join(otherPackage, "package.json"),
      JSON.stringify({
        name: "other-styles",
        exports: { "./colors": "./colors.scss" },
      }),
    );
    writeFileSync(join(otherPackage, "colors.scss"), "$chip-color: red;\n");
    writeFileSync(
      join(kitDirectory, "src", "components", "chip.ts"),
      [
        "export default {",
        "  type: 'component',",
        "  name: 'Chip',",
        `  style: '@use "pkg:built-kit/styles/tokens" as *;\\n@use "pkg:other-styles/colors" as *;',`,
        "  children: [",
        "    { type: 'element', tag: 'span', attributes: { class: ['chip'], style: { gap: '$chip-gap', color: '$chip-color' } } },",
        "  ],",
        "};",
        "",
      ].join("\n"),
    );
  };

  it("resolves through the kit exports when the engine compiles the Sass itself", async () => {
    writeKit({});
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const css = readFileSync(
      join(kitDirectory, "dist", "react", "Chip.css"),
      "utf8",
    );
    expect(css).toContain("gap: 4px");
    expect(css).toContain("color: red");
  });

  it("keeps the pkg: URL in an emitted SCSS sheet and compiles it for consumers", async () => {
    writeKit({ stylingLanguage: "scss", add: { ownership: "partial" } });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "Chip.scss"), "utf8"),
    ).toContain('@use "pkg:built-kit/styles/tokens" as *;');
    expect(
      readFileSync(
        join(kitDirectory, "dist", "stylesheets", "Chip.css"),
        "utf8",
      ),
    ).toBe(".chip{gap:4px;color:red}\n");
  });
});

describe("the kit manifest: ownership, shared modules and recorded settings", () => {
  const manifestPath = (): string =>
    join(kitDirectory, "dist", "scaffold-ui-kit-manifest.json");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the manifest is read as the JSON the build wrote
  const readManifest = (): any =>
    JSON.parse(readFileSync(manifestPath(), "utf8"));
  const writeConfiguration = (configuration: Record<string, unknown>): void => {
    writeFileSync(
      join(kitDirectory, "scaffold-ui-kit.json"),
      JSON.stringify({ name: "built-kit", styling: [], ...configuration }),
    );
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the kit's package.json, edited in place as parsed JSON
  const updatePackage = (update: (kitPackage: any) => void): void => {
    const packagePath = join(kitDirectory, "package.json");
    const kitPackage = JSON.parse(readFileSync(packagePath, "utf8"));
    update(kitPackage);
    writeFileSync(packagePath, JSON.stringify(kitPackage));
  };
  const messages = (): string[] =>
    vi.mocked(console.error).mock.calls.map(([message]) => String(message));
  const writeFile = (path: string, content: string | Buffer): void => {
    mkdirSync(join(kitDirectory, path, ".."), { recursive: true });
    writeFileSync(join(kitDirectory, path), content);
  };

  it("infers partial ownership when every leavable piece has an export", async () => {
    writeConfiguration({ targets: ["react", "vue"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(readManifest().ownership).toBe("partial");
    expect(
      messages().filter((line) => line.includes("no export reaches")),
    ).toEqual([]);
  });

  it("never compiles sheets under inferred ownership, and records full for them", async () => {
    // Every component file is exported, but an scss kit's sheets are
    // compiled for consumers only when the kit declares partial ownership.
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "scss",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(kitDirectory, "dist", "stylesheets"))).toBe(false);
    expect(readManifest().ownership).toBe("full");
    expect(
      messages().filter((line) =>
        line.includes(
          "component stylesheets are not compiled to CSS for consumers",
        ),
      ),
    ).toHaveLength(1);
  });

  it("requires nothing of a declared full kit, its shared modules included", async () => {
    writeFile("src/scripts/ids.ts", "export const nextId = () => 1;\n");
    updatePackage((kitPackage) => {
      kitPackage.exports = { "./react": "./dist/react/index.ts" };
    });
    writeConfiguration({
      targets: ["react"],
      add: { ownership: "full", shared: [{ source: "src/scripts" }] },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      messages().filter((line) => line.includes("no export reaches")),
    ).toEqual([]);
    expect(readManifest().shared[0]).toEqual({
      name: "scripts",
      source: "src/scripts",
      copy: "all",
      files: [{ path: "src/scripts/ids.ts", imports: [] }],
    });
  });

  it("records the build settings, the load paths and the generator", async () => {
    writeFile("src/styles/_tokens.scss", "$gap: 4px;\n");
    writeConfiguration({
      targets: ["react"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "scss",
      loadPaths: ["./src/"],
      add: { ownership: "partial" },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const manifest = readManifest();
    expect(manifest.generator).toEqual({
      name: "scaffold-ui-kit",
      version: JSON.parse(
        readFileSync(join(packageDirectory, "package.json"), "utf8"),
      ).version,
    });
    expect(manifest).toMatchObject({
      stylesheetLink: "component",
      stylingLanguage: "scss",
      stylesheetPlacement: "separate-file",
      loadPaths: ["src"],
    });
    expect(manifest.stylingStrategy).toBeUndefined();
  });

  it("records each styling with its class kind and the extension blocks, defaults filled, for the extensions in use", async () => {
    writeConfiguration({
      targets: ["react", "svelte"],
      styling: ["bem", "tailwind"],
      bem: { mode: "runtime" },
      tailwind: { output: "styles", darkSelector: '[data-mode="dark"]' },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const manifest = readManifest();
    expect(manifest.styling).toEqual([
      { name: "bem", classKind: "semantic" },
      { name: "tailwind", classKind: "utility" },
    ]);
    expect(manifest.bem).toEqual({
      elementSeparator: "__",
      modifierSeparator: "--",
      state: "modifier",
      casing: {
        block: "kebab",
        element: "kebab",
        modifier: "kebab",
        state: "kebab",
      },
      mode: "runtime",
      importSource: "use-bem",
    });
    expect(manifest.tailwind).toEqual({
      output: "styles",
      darkSelector: '[data-mode="dark"]',
      convertStyles: false,
    });
    expect(manifest.svelte).toEqual({ mode: "legacy" });

    writeConfiguration({ targets: ["react"], styling: ["tailwind"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const plain = readManifest();
    expect(plain.styling).toEqual([{ name: "tailwind", classKind: "utility" }]);
    expect(plain.tailwind).toEqual({ output: "classes", convertStyles: false });
    expect(plain.bem).toBeUndefined();
    expect(plain.svelte).toBeUndefined();
  });

  it("reads the deprecated flat keys into the blocks and stylesheetPlacement, warning once per key, and records the blocks", async () => {
    writeConfiguration({
      targets: ["react", "svelte"],
      styling: ["bem"],
      stylingStrategy: "separate-file",
      bemMode: "runtime",
      svelteMode: "runes",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(messages()).toEqual(
      expect.arrayContaining([
        "scaffold-ui-kit.json: warning: 'stylingStrategy' is deprecated, is read as 'stylesheetPlacement' and will be removed in 3.0.0; rename the key",
        "scaffold-ui-kit.json: warning: 'bemMode' is deprecated, is read as 'bem.mode' and will be removed in 3.0.0; move it into the 'bem' block",
        "scaffold-ui-kit.json: warning: 'svelteMode' is deprecated, is read as 'svelte.mode' and will be removed in 3.0.0; move it into the 'svelte' block",
      ]),
    );
    // Core is handed the placement, so it warns of no deprecated option.
    expect(messages().filter((line) => /outputStrategy/.test(line))).toEqual(
      [],
    );
    expect(existsSync(join(kitDirectory, "dist", "react", "Button.css"))).toBe(
      true,
    );
    expect(
      readFileSync(
        join(kitDirectory, "dist", "svelte", "Button.svelte"),
        "utf8",
      ),
    ).toMatch(/\$props\(\)|svelte:options/);
    const manifest = readManifest();
    expect(manifest.stylesheetPlacement).toBe("separate-file");
    expect(manifest.bem.mode).toBe("runtime");
    expect(manifest.svelte).toEqual({ mode: "runes" });
  });

  it("builds a less kit, its sheets beside the components, and records the language and nesting", async () => {
    writeConfiguration({
      targets: ["react", "vue"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "less",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(kitDirectory, "dist", "react", "Button.less"))).toBe(
      true,
    );
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "Button.tsx"), "utf8"),
    ).toContain("import './Button.less';");
    const manifest = readManifest();
    expect(manifest.stylingLanguage).toBe("less");
    expect(manifest.stylingNesting).toBe("flat");
    expect(manifest.components.Button.files.react.stylesheet.path).toBe(
      "dist/react/Button.less",
    );
  });

  it("builds a kit of CSS Modules, each sheet beside the component that reads its classes from it", async () => {
    writeConfiguration({
      targets: ["react", "vue", "svelte"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "scss",
      stylingClassScope: "module",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    for (const target of ["react", "vue", "svelte"]) {
      expect(
        readdirSync(join(kitDirectory, "dist", target)).filter((name) =>
          /\.s?css$/.test(name),
        ),
      ).toEqual(["Button.module.scss", "Card.module.scss"]);
    }
    expect(
      readFileSync(join(kitDirectory, "dist", "react", "Button.tsx"), "utf8"),
    ).toMatch(/import (styles from )?'\.\/Button\.module\.scss';/);
    expect(
      readFileSync(join(kitDirectory, "dist", "vue", "Button.vue"), "utf8"),
    ).toContain('<style module src="./Button.module.scss"></style>');
    const manifest = readManifest();
    expect(manifest.stylingClassScope).toBe("module");
    // The link's form, as the class scope describes it, for `add`.
    expect(manifest.classScopeLink).toEqual({
      binding: { form: "default", name: "styles" },
      styleBlockAttribute: "module",
    });
    // A component and the stylesheet it reads its classes from are copied
    // together.
    expect(manifest.ownership).toBe("full");
    expect(messages()).toEqual([]);
    expect(manifest.components.Button.files.react.stylesheet.path).toBe(
      "dist/react/Button.module.scss",
    );
  });

  it("builds a kit of vanilla-extract stylesheets, each module beside the component that reads its classes from it", async () => {
    writeConfiguration({
      targets: ["react", "vue", "svelte"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "vanilla-extract",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    for (const target of ["react", "vue", "svelte"]) {
      expect(
        readdirSync(join(kitDirectory, "dist", target)).filter((name) =>
          /\.(?:s?css|less|css\.ts)$/.test(name),
        ),
      ).toEqual(["Button.css.ts", "Card.css.ts"]);
    }
    expect(
      readFileSync(
        join(kitDirectory, "dist", "react", "Button.css.ts"),
        "utf8",
      ),
    ).toContain("from '@vanilla-extract/css';");
    for (const [target, file] of [
      ["react", "Button.tsx"],
      ["vue", "Button.vue"],
      ["svelte", "Button.svelte"],
    ]) {
      expect(
        readFileSync(join(kitDirectory, "dist", target, file), "utf8"),
      ).toMatch(/import (\* as styles from )?'\.\/Button\.css';/);
    }
    // No index gathers the modules: each is read by its own component.
    expect(existsSync(join(kitDirectory, "dist", "react", "index.css"))).toBe(
      false,
    );
    const manifest = readManifest();
    expect(manifest.stylingLanguage).toBe("vanilla-extract");
    expect(manifest.stylingClassScope).toBe("global");
    // The link's form, as the language's class scope describes it, for `add`.
    expect(manifest.classScopeLink).toEqual({
      binding: { form: "namespace", name: "styles" },
    });
    expect(manifest.ownership).toBe("full");
    expect(manifest.components.Button.files.react.stylesheet.path).toBe(
      "dist/react/Button.css.ts",
    );
    expect(manifest.components.Button.files.react.helpers).toBeUndefined();
    expect(messages()).toEqual([
      "scaffold-ui-kit.json: note: each stylesheet is written as a vanilla-extract module, '<Name>.css.ts', which this build does not compile: a consumer of the kit installs '@vanilla-extract/css' and builds with a vanilla-extract bundler integration, and a package that publishes the modules lists '**/*.css.ts' in its 'sideEffects'",
    ]);
  });

  it("builds the html target of a vanilla-extract kit in css, with a note", async () => {
    writeConfiguration({
      targets: ["react", "html"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "vanilla-extract",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      existsSync(join(kitDirectory, "dist", "react", "Button.css.ts")),
    ).toBe(true);
    expect(existsSync(join(kitDirectory, "dist", "html", "Button.css"))).toBe(
      true,
    );
    expect(
      existsSync(join(kitDirectory, "dist", "html", "Button.css.ts")),
    ).toBe(false);
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Button.html"), "utf8"),
    ).toContain('<link rel="stylesheet" href="Button.css">');
    expect(messages()).toEqual([
      expect.stringContaining(
        "in its 'sideEffects'; the html target, which has no build step to resolve a module, is built in css",
      ),
    ]);
  });

  it("records the global class scope by default", async () => {
    writeConfiguration({ targets: ["react"] });
    await buildCommand(kitDirectory);
    expect(readManifest().stylingClassScope).toBe("global");
    expect(readManifest().classScopeLink).toBeUndefined();
  });

  it("builds the html target of a CSS Modules kit under the global scope, with a note", async () => {
    writeConfiguration({
      targets: ["react", "html"],
      stylesheetPlacement: "separate-file",
      stylingClassScope: "module",
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      existsSync(join(kitDirectory, "dist", "react", "Button.module.css")),
    ).toBe(true);
    // The page and its stylesheet carry the class names as written.
    expect(existsSync(join(kitDirectory, "dist", "html", "Button.css"))).toBe(
      true,
    );
    expect(
      existsSync(join(kitDirectory, "dist", "html", "Button.module.css")),
    ).toBe(false);
    expect(
      readFileSync(join(kitDirectory, "dist", "html", "Button.html"), "utf8"),
    ).toContain('<link rel="stylesheet" href="Button.css">');
    expect(messages()).toEqual([
      "scaffold-ui-kit.json: note: the html target has no build step to resolve CSS Modules, so it is built under the global class scope: its pages and stylesheets carry the class names as written",
    ]);
  });

  it("builds a css kit in native nesting and records it", async () => {
    writeConfiguration({ targets: ["react"], stylingNesting: "native" });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(readManifest().stylingNesting).toBe("native");
  });

  it("records each component's linked module under both, and suggests the unlinked module under /unlinked/", async () => {
    writeConfiguration({
      targets: ["react", "vue"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "scss",
      stylesheetLink: "both",
    });
    updatePackage((kitPackage) => {
      kitPackage.exports = {
        "./react": "./dist/react/index.ts",
        "./vue": "./dist/vue/index.ts",
      };
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const lines = messages();
    expect(lines).toContain(
      'package.json: warning: no export reaches dist/react/Button.tsx, dist/react/Card.tsx; for example, add "./react/unlinked/*": "./dist/react/*.tsx" to "exports"',
    );
    // A sheet every target shares is one piece, listed once.
    expect(lines).toContain(
      'package.json: warning: no export reaches dist/stylesheets/Button.css, dist/stylesheets/Card.css; for example, add "./stylesheets/*.css": "./dist/stylesheets/*.css" to "exports"',
    );
    const manifest = readManifest();
    expect(manifest.ownership).toBe("full");
    expect(manifest.components.Button.files.react.linked).toEqual({
      path: "dist/react/linked/Button.ts",
      imports: ["../../stylesheets/Button.css", "../Button"],
    });
    expect(manifest.components.Button.files.vue.linked.path).toBe(
      "dist/vue/linked/Button.ts",
    );
  });

  it("records a driver's helper modules, its relative import closure", async () => {
    writeFile(
      "src/drivers/react/Toast.tsx",
      "import { Button } from './Button';\nimport { queue } from './toast/queue';\nexport function Toast() { queue(); return <Button label=\"x\" />; }\n",
    );
    writeFile(
      "src/drivers/react/toast/queue.ts",
      "import { timer } from './timer';\nexport const queue = () => timer();\n",
    );
    writeFile(
      "src/drivers/react/toast/timer.ts",
      "export const timer = () => 0;\n",
    );
    writeConfiguration({ targets: ["react"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const toast = readManifest().components.Toast.files.react;
    expect(toast.helpers.map((file: { path: string }) => file.path)).toEqual([
      "dist/react/toast/queue.ts",
      "dist/react/toast/timer.ts",
    ]);
    expect(toast.helpers[0].imports).toEqual(["./timer"]);
    expect(
      readManifest().components.Button.files.react.helpers,
    ).toBeUndefined();
  });

  it("records a CSS file a driver's stylesheet imports by a bare name as a helper when it lies beside it, never a package's", async () => {
    writeFile(
      "src/drivers/react/Toast.tsx",
      "import './Toast.css';\nexport function Toast() { return null; }\n",
    );
    writeFile(
      "src/drivers/react/Toast.css",
      '@import "tokens.css";\n@import "tw-animate-css";\n@import "missing.css";\n.toast { color: var(--accent); }\n',
    );
    writeFile("src/drivers/react/tokens.css", ":root { --accent: red; }\n");
    writeConfiguration({ targets: ["react"] });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    const toast = readManifest().components.Toast.files.react;
    expect(toast.helpers.map((file: { path: string }) => file.path)).toEqual([
      "dist/react/Toast.css",
      "dist/react/tokens.css",
    ]);
  });

  it("counts a directory layer exported file by file as reached, an scss index as its index", async () => {
    writeFile("src/styles/index.scss", '@forward "base";\n');
    writeFile("src/styles/_base.scss", "$gap: 4px;\n");
    writeFile(
      "src/styles/fonts/mono.woff2",
      Buffer.from([0x77, 0x4f, 0x46, 0x32, 0xff, 0xfe]),
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./styles"] = "./src/styles/index.scss";
      kitPackage.exports["./styles/base"] = "./src/styles/_base.scss";
    });
    writeConfiguration({
      targets: ["react"],
      add: {
        ownership: "partial",
        shared: [{ source: "src/styles", exclude: ["fonts"] }],
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(readManifest().shared[0]).toEqual({
      name: "styles",
      source: "src/styles",
      import: "built-kit/styles",
      copy: "all",
      files: [
        {
          path: "src/styles/_base.scss",
          import: "built-kit/styles/base",
          imports: [],
        },
        {
          path: "src/styles/index.scss",
          import: "built-kit/styles",
          imports: ["base"],
        },
      ],
    });
  });

  it("reports only the files of a layer that lack an export, and reads no font as text", async () => {
    writeFile("src/styles/index.scss", '@forward "base";\n');
    writeFile("src/styles/_base.scss", "$gap: 4px;\n");
    writeFile(
      "src/styles/fonts/mono.woff2",
      Buffer.from([0x77, 0x4f, 0x46, 0x32, 0xff, 0xfe]),
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./styles"] = "./src/styles/index.scss";
    });
    writeConfiguration({
      targets: ["react"],
      add: { ownership: "partial", shared: [{ source: "src/styles" }] },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBe(1);
    const gap = messages().find((line) =>
      line.includes("no export reaches src/"),
    );
    // A font is never imported on its own, so it needs no export.
    expect(gap).toContain("no export reaches src/styles/_base.scss;");
    expect(gap).not.toContain("index.scss");
    expect(gap).not.toContain("mono.woff2");
  });

  it("records a stylesheet's url() references to files in the kit, and exempts assets from the reach check", async () => {
    writeFile("src/styles/index.scss", '@forward "fonts";\n');
    writeFile(
      "src/styles/_fonts.scss",
      [
        "@font-face {",
        "  font-family: Mono;",
        '  src: url("./fonts/mono.woff2?v=2") format("woff2"), url(fonts/mono-bold.woff2);',
        "}",
        ".a { background: url(data:image/png;base64,AAAA); }",
        '.b { background: url("https://example.com/x.png"); }',
        ".c { background: url(/root.png); }",
        ".d { background: url(./missing.png); }",
        "",
      ].join("\n"),
    );
    writeFile(
      "src/styles/fonts/mono.woff2",
      Buffer.from([0x77, 0x4f, 0x46, 0x32]),
    );
    writeFile(
      "src/styles/fonts/mono-bold.woff2",
      Buffer.from([0x77, 0x4f, 0x46, 0x32]),
    );
    updatePackage((kitPackage) => {
      kitPackage.exports["./styles"] = "./src/styles/index.scss";
      kitPackage.exports["./styles/fonts"] = "./src/styles/_fonts.scss";
    });
    writeConfiguration({
      targets: ["react"],
      add: { ownership: "partial", shared: [{ source: "src/styles" }] },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      messages().filter((line) => line.includes("no export reaches")),
    ).toEqual([]);
    const files = readManifest().shared[0].files;
    expect(files).toContainEqual({
      path: "src/styles/_fonts.scss",
      import: "built-kit/styles/fonts",
      imports: ["./fonts/mono.woff2", "fonts/mono-bold.woff2"],
    });
    expect(files).toContainEqual({
      path: "src/styles/fonts/mono.woff2",
      imports: [],
    });
  });

  it("derives the name of a shared module whose default name another takes, with a warning", async () => {
    writeFile("src/lib/index.ts", "export const a = 1;\n");
    writeFile("vendor/lib/index.ts", "export const b = 2;\n");
    writeConfiguration({
      targets: ["react"],
      add: {
        ownership: "full",
        shared: [{ source: "src/lib" }, { source: "vendor/lib" }],
      },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(
      readManifest().shared.map((entry: { name: string }) => entry.name),
    ).toEqual(["lib", "vendor-lib"]);
    expect(messages()).toContain(
      "scaffold-ui-kit.json: warning: add.shared[1] takes the name 'vendor-lib', since another shared module is named 'lib'; give it a 'name' of its own",
    );
  });

  it("warns of a shared source that does not exist and leaves it out", async () => {
    writeConfiguration({
      targets: ["react"],
      add: { shared: [{ source: "src/missing" }] },
    });
    await buildCommand(kitDirectory);
    expect(process.exitCode).toBeUndefined();
    expect(messages()).toContain(
      "scaffold-ui-kit.json: warning: add.shared[0] names 'src/missing', which does not exist in the kit; it is left out of the manifest",
    );
    expect(readManifest().shared).toEqual([]);
  });
});
