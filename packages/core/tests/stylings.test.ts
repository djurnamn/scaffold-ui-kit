import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { joinStylingManifests } from "../src/commands/build-stylings";
import {
  defineKit,
  resolveKitConfiguration,
  validateConfiguration,
} from "../src/configuration";
import type { KitManifest } from "../src/kit-manifest";
import {
  defaultStylingOf,
  stylingConfigurationOf,
  stylingDeliveriesOf,
  stylingNamesOf,
} from "../src/stylings";

const twoStylings = {
  name: "my-ui-kit",
  targets: ["react", "vue"],
  stylesheetPlacement: "separate-file",
  stylings: {
    semantic: { styling: ["bem"], bem: { modifierSeparator: "-" } },
    utility: {
      styling: ["tailwind"],
      stylesheetPlacement: "in-file",
      exclude: ["DataGrid"],
      notes: ["Scan the copies with Tailwind."],
    },
  },
  add: { notes: ["Read the guide."], ownership: "full" },
};

describe("validateConfiguration with stylings", () => {
  it("accepts a kit delivered in two stylings", () => {
    expect(validateConfiguration(twoStylings)).toEqual([]);
  });

  it("accepts one styling under stylings", () => {
    expect(
      validateConfiguration({
        name: "my-ui-kit",
        targets: ["react"],
        stylings: { semantic: { styling: ["bem"] } },
      }),
    ).toEqual([]);
  });

  it("rejects a stylings block that is no object of stylings", () => {
    for (const stylings of [[], {}, "semantic"]) {
      expect(validateConfiguration({ ...twoStylings, stylings })).toEqual([
        "'stylings' must be an object of styling names to their settings, such as { semantic: { styling: ['bem'] }, utility: { styling: ['tailwind'] } }",
      ]);
    }
  });

  it("rejects the top-level styling keys beside stylings", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        styling: ["bem"],
        tailwind: { output: "styles" },
        bemMode: "runtime",
      }),
    ).toEqual([
      "'styling' is set beside 'stylings'; move it into each styling that takes it, as stylings.<name>.styling",
      "'tailwind' is set beside 'stylings'; move it into each styling that takes it, as stylings.<name>.tailwind",
      "'bemMode' is set beside 'stylings'; a styling takes the current key names, inside its own entry of 'stylings'",
    ]);
  });

  it("rejects stylings combined with packages", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        packages: {
          react: { name: "@acme/react", directory: "../react" },
          vue: { name: "@acme/vue", directory: "../vue" },
          styles: { name: "@acme/styles", directory: "../styles" },
        },
      }),
    ).toEqual([
      "'stylings' and 'packages' are both set; a kit built into a package per target is delivered in one styling, so keep one of the two",
    ]);
  });

  it("rejects a name that is no styling name, or one the build writes under", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        stylings: {
          Semantic: { styling: ["bem"] },
          react: { styling: ["tailwind"] },
          unlinked: { styling: [] },
        },
      }),
    ).toEqual([
      "'stylings.Semantic' is not a styling name; a name starts with a lower-case letter and holds lower-case letters, digits and hyphens, such as 'semantic'",
      "'stylings.react' takes a name the build already writes a directory under; a styling is not named html, react, vue, svelte, linked, unlinked, stylesheets",
      "'stylings.unlinked' takes a name the build already writes a directory under; a styling is not named html, react, vue, svelte, linked, unlinked, stylesheets",
    ]);
  });

  it("rejects a styling's unknown key, missing styling and malformed lists", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        stylings: {
          semantic: { targets: ["react"] },
          utility: {
            styling: ["tailwind"],
            exclude: ["Card", "Card"],
            notes: "Scan the copies.",
          },
        },
      }),
    ).toEqual([
      "unknown key 'stylings.semantic.targets'; a styling takes styling, bem, suit, naming, tailwind, stylesheetPlacement, stylesheetLink, compiledStylesheetDirectory, stylingLayer, baseStylesheet, stylingLanguage, stylingNesting, stylingClassScope, exclude, notes, shared, preview",
      "'stylings.semantic.styling' is required: the styling extensions the styling applies, such as ['bem']",
      "'stylings.utility.exclude' lists 'Card' twice",
      "'stylings.utility.notes' must be a list of strings",
    ]);
  });

  it("reports a styling's misspelled styling key once, with its nearest spelling", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        stylings: {
          semantic: { stylng: ["bem"] },
          utility: { styling: ["tailwind"] },
        },
      }),
    ).toEqual([
      expect.stringMatching(
        /^unknown key 'stylings\.semantic\.stylng' \(did you mean 'styling'\?\); a styling takes /,
      ),
    ]);
  });

  it("names the styling a problem belongs to, and reports a shared one once", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        targets: [],
        stylings: {
          semantic: { styling: ["bem"], tailwind: { output: "styles" } },
          utility: { styling: ["tailwind"], stylingLanguage: "sass" },
        },
      }),
    ).toEqual([
      "'targets' must name at least one of html, react, vue, svelte",
      "stylings.semantic: 'tailwind' is set, but 'styling' does not list tailwind; add the extension or remove the block",
      "stylings.utility: 'stylingLanguage' must be one of css, scss, less, vanilla-extract",
    ]);
  });

  it("checks a top-level styling key against each styling that inherits it", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        stylesheetLink: "both",
      }),
    ).toEqual([
      "stylings.utility: 'stylesheetLink' of 'both' requires 'stylesheetPlacement' of 'separate-file'",
    ]);
  });

  it("takes a target entry beside stylings, placing that target in every styling", () => {
    // The utility styling places every target in-file, which an unlinked
    // kit cannot take.
    expect(
      validateConfiguration({ ...twoStylings, stylesheetLink: "none" }),
    ).toEqual([
      "stylings.utility: 'stylesheetLink' of 'none' requires 'stylesheetPlacement' of 'separate-file'",
    ]);
    // A target's entry places it ahead of a styling's key.
    expect(
      validateConfiguration({
        ...twoStylings,
        targets: [
          "react",
          { target: "vue", stylesheetPlacement: "separate-file" },
        ],
        stylesheetLink: "none",
      }),
    ).toEqual([]);
    // A styling takes no targets of its own.
    expect(
      validateConfiguration({
        ...twoStylings,
        stylings: {
          ...twoStylings.stylings,
          utility: { ...twoStylings.stylings.utility, targets: ["vue"] },
        },
      }),
    ).toEqual([
      expect.stringContaining("unknown key 'stylings.utility.targets'"),
    ]);
  });

  it("takes a default styling by name, among the stylings alone", () => {
    expect(
      validateConfiguration({ ...twoStylings, defaultStyling: "utility" }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...twoStylings, defaultStyling: "flat" }),
    ).toEqual([
      "'defaultStyling' must name one of the stylings: semantic, utility",
    ]);
    expect(
      validateConfiguration({
        name: "my-ui-kit",
        targets: ["react"],
        styling: ["bem"],
        defaultStyling: "semantic",
      }),
    ).toEqual([
      "'defaultStyling' names one of 'stylings', which the configuration does not set",
    ]);
  });

  it("takes the styling the stylesheets are written for by name, among the stylings alone", () => {
    expect(
      validateConfiguration({ ...twoStylings, stylesheetStyling: "utility" }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...twoStylings, stylesheetStyling: "flat" }),
    ).toEqual([
      "'stylesheetStyling' must name one of the stylings, the one the kit's stylesheets are written for: semantic, utility",
    ]);
    expect(
      validateConfiguration({
        name: "my-ui-kit",
        targets: ["react"],
        styling: ["bem"],
        stylesheetStyling: "semantic",
      }),
    ).toEqual([
      "'stylesheetStyling' names one of 'stylings', which the configuration does not set",
    ]);
  });

  it("rejects a compiled directory that is another styling's own", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        stylingLanguage: "scss",
        stylings: {
          semantic: { styling: ["bem"] },
          plain: {
            styling: [],
            compiledStylesheetDirectory: "dist/semantic/stylesheets/",
          },
        },
      }),
    ).toEqual([
      "'stylings.plain.compiledStylesheetDirectory' is 'dist/semantic/stylesheets/', where stylings.semantic compiles when it names no directory; each styling compiles into a directory of its own",
    ]);
  });

  it("takes a class scope per styling, checked against that styling alone", () => {
    expect(
      validateConfiguration({
        name: "my-ui-kit",
        targets: ["react"],
        stylesheetPlacement: "separate-file",
        stylings: {
          modules: { styling: ["bem"], stylingClassScope: "module" },
          plain: { styling: ["bem"], stylesheetLink: "both" },
        },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        name: "my-ui-kit",
        targets: ["react"],
        stylesheetPlacement: "separate-file",
        stylesheetLink: "both",
        stylings: {
          modules: { styling: ["bem"], stylingClassScope: "module" },
          plain: { styling: ["bem"] },
        },
      }),
    ).toEqual([
      expect.stringContaining(
        "stylings.modules: 'stylingClassScope' of 'module' requires 'stylesheetLink' of 'component'",
      ),
    ]);
  });

  it("rejects two stylings compiling into one directory", () => {
    expect(
      validateConfiguration({
        ...twoStylings,
        stylingLanguage: "scss",
        stylings: {
          semantic: {
            styling: ["bem"],
            compiledStylesheetDirectory: "dist/css",
          },
          plain: { styling: [], compiledStylesheetDirectory: "dist/css" },
        },
      }),
    ).toEqual([
      "'stylings.plain.compiledStylesheetDirectory' is 'dist/css', as stylings.semantic's is; each styling compiles into a directory of its own",
    ]);
  });
});

describe("a resolved configuration with stylings", () => {
  let directory: string;

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const resolveTwo = (styling?: string) => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-stylings-"));
    writeFileSync(
      join(directory, "scaffold-ui-kit.json"),
      JSON.stringify(twoStylings),
    );
    return resolveKitConfiguration(
      directory,
      styling === undefined ? {} : { styling },
    );
  };

  it("holds the default styling at the top level, each styling complete beside it", () => {
    const { configuration, styling } = resolveTwo();
    expect(styling).toBe("semantic");
    expect(stylingNamesOf(configuration)).toEqual(["semantic", "utility"]);
    expect(configuration.styling).toEqual(["bem"]);
    expect(configuration.bem).toEqual({ modifierSeparator: "-" });
    expect(configuration.tailwind).toBeUndefined();
    expect(configuration.stylesheetPlacement).toBe("separate-file");
    expect(configuration.add).toEqual({
      notes: ["Read the guide."],
      ownership: "full",
    });
    expect(configuration.stylings?.utility).toEqual({
      styling: ["tailwind"],
      stylesheetPlacement: "in-file",
      exclude: ["DataGrid"],
      notes: ["Read the guide.", "Scan the copies with Tailwind."],
    });
    expect(configuration.stylings?.semantic.stylesheetPlacement).toBe(
      "separate-file",
    );
  });

  it("gives each styling the kit's naming block unless it sets its own", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-stylings-"));
    writeFileSync(
      join(directory, "scaffold-ui-kit.json"),
      JSON.stringify({
        ...twoStylings,
        naming: { namespace: "djui" },
        stylings: {
          semantic: { styling: ["bem"] },
          suit: {
            styling: ["suit"],
            naming: { namespace: "ui", root: "always" },
            suit: { casing: { descendantName: "kebab" } },
          },
        },
      }),
    );
    const { configuration } = resolveKitConfiguration(directory);
    expect(stylingConfigurationOf(configuration, "semantic").naming).toEqual({
      namespace: "djui",
    });
    const suit = stylingConfigurationOf(configuration, "suit");
    expect(suit.naming).toEqual({ namespace: "ui", root: "always" });
    expect(suit.suit).toEqual({ casing: { descendantName: "kebab" } });
  });

  it("gives each styling the configuration a kit with it alone would write", () => {
    const { configuration } = resolveTwo();
    const utility = stylingConfigurationOf(configuration, "utility");
    expect(utility).toEqual({
      name: "my-ui-kit",
      targets: ["react", "vue"],
      styling: ["tailwind"],
      stylesheetPlacement: "in-file",
      add: {
        notes: ["Read the guide.", "Scan the copies with Tailwind."],
        ownership: "full",
      },
    });
    expect(stylingConfigurationOf(configuration).styling).toEqual(["bem"]);
    expect(() => stylingConfigurationOf(configuration, "flat")).toThrow(
      "my-ui-kit has no styling 'flat'; it is delivered in semantic, utility",
    );
  });

  it("holds the styling asked for at the top level, and still delivers both", () => {
    const { configuration, styling } = resolveTwo("utility");
    expect(styling).toBe("utility");
    expect(configuration.styling).toEqual(["tailwind"]);
    expect(configuration.bem).toBeUndefined();
    expect(configuration.stylesheetPlacement).toBe("in-file");
    const deliveries = stylingDeliveriesOf(configuration);
    expect(
      deliveries.map(({ name, isDefault, distDirectory, exclude }) => ({
        name,
        isDefault,
        distDirectory,
        exclude,
      })),
    ).toEqual([
      {
        name: "semantic",
        isDefault: true,
        distDirectory: "dist/semantic",
        exclude: [],
      },
      {
        name: "utility",
        isDefault: false,
        distDirectory: "dist/utility",
        exclude: ["DataGrid"],
      },
    ]);
    expect(deliveries[0].configuration).toMatchObject({
      styling: ["bem"],
      bem: { modifierSeparator: "-" },
      compiledStylesheetDirectory: "dist/semantic/stylesheets",
      add: { notes: ["Read the guide."], ownership: "full" },
    });
    expect(deliveries[0].configuration.stylings).toBeUndefined();
  });

  it("takes the styling the kit names as its default", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-stylings-"));
    writeFileSync(
      join(directory, "scaffold-ui-kit.json"),
      JSON.stringify({ ...twoStylings, defaultStyling: "utility" }),
    );
    const { configuration, styling } = resolveKitConfiguration(directory);
    expect(styling).toBe("utility");
    expect(configuration.styling).toEqual(["tailwind"]);
    expect(defaultStylingOf(configuration)).toBe("utility");
    expect(
      stylingDeliveriesOf(configuration).map(({ name, isDefault }) => [
        name,
        isDefault,
      ]),
    ).toEqual([
      ["semantic", false],
      ["utility", true],
    ]);
    expect(
      stylingConfigurationOf(configuration, "semantic").defaultStyling,
    ).toBeUndefined();
  });

  it("reads the stylesheets in the default styling unless the kit names another", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-stylings-"));
    const configurationPath = join(directory, "scaffold-ui-kit.json");
    writeFileSync(
      configurationPath,
      JSON.stringify({ ...twoStylings, defaultStyling: "utility" }),
    );
    let { configuration } = resolveKitConfiguration(directory);
    expect(configuration.stylesheetStyling).toBe("utility");
    expect(
      stylingDeliveriesOf(configuration).map(({ name, stylesheetStyling }) => [
        name,
        stylesheetStyling.name,
        stylesheetStyling.configuration.styling,
      ]),
    ).toEqual([
      ["semantic", "utility", ["tailwind"]],
      ["utility", "utility", ["tailwind"]],
    ]);
    writeFileSync(
      configurationPath,
      JSON.stringify({ ...twoStylings, stylesheetStyling: "semantic" }),
    );
    ({ configuration } = resolveKitConfiguration(directory));
    expect(
      stylingDeliveriesOf(configuration).map(
        ({ stylesheetStyling }) => stylesheetStyling.name,
      ),
    ).toEqual(["semantic", "semantic"]);
    // One styling's configuration is a kit with that styling alone.
    expect(
      stylingConfigurationOf(configuration, "utility").stylesheetStyling,
    ).toBeUndefined();
  });

  it("refuses a styling the kit does not have, and one for a kit with one styling", () => {
    expect(() => resolveTwo("flat")).toThrow(
      "my-ui-kit has no styling 'flat'; it is delivered in semantic, utility",
    );
    rmSync(directory, { recursive: true, force: true });
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-stylings-"));
    writeFileSync(
      join(directory, "scaffold-ui-kit.json"),
      JSON.stringify({ name: "my-ui-kit", targets: ["react"], styling: [] }),
    );
    expect(() =>
      resolveKitConfiguration(directory, { styling: "utility" }),
    ).toThrow(
      "scaffold-ui-kit.json delivers the kit in one styling, so there is no styling 'utility' to read",
    );
    expect(
      stylingDeliveriesOf(resolveKitConfiguration(directory).configuration),
    ).toEqual([]);
  });

  describe("shared modules and preview keys of a styling", () => {
    const resolveWith = (
      change: (configuration: typeof twoStylings) => object,
      styling?: string,
    ) => {
      directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-stylings-"));
      writeFileSync(
        join(directory, "scaffold-ui-kit.json"),
        JSON.stringify(change(structuredClone(twoStylings))),
      );
      return resolveKitConfiguration(
        directory,
        styling === undefined ? {} : { styling },
      ).configuration;
    };
    const tokens = { source: "src/tokens.css" };
    const utilities = { source: "src/lib/utilities.ts" };
    const preview = {
      shell: "preview/shell.ts",
      sources: [{ id: "kit", label: "Kit", order: 0, moduleBase: "kit" }],
      themes: [{ id: "default", label: "Default", css: "dist/tailwind.css" }],
    };
    const semanticThemes = [
      {
        id: "default",
        label: "Default",
        css: "dist/semantic/stylesheets/tailwind-theme.css",
      },
    ];

    it("gives a styling its own shared modules in place of the kit's", () => {
      const change = (configuration: typeof twoStylings) => ({
        ...configuration,
        add: { ...configuration.add, shared: [tokens, utilities] },
        stylings: {
          semantic: { ...configuration.stylings.semantic, shared: [utilities] },
          utility: configuration.stylings.utility,
        },
      });
      // Whichever styling the top level holds, each reads its own.
      for (const shown of [undefined, "utility"]) {
        const configuration = resolveWith(change, shown);
        expect(
          stylingConfigurationOf(configuration, "semantic").add?.shared,
        ).toEqual([utilities]);
        expect(
          stylingConfigurationOf(configuration, "utility").add?.shared,
        ).toEqual([tokens, utilities]);
        expect(
          stylingDeliveriesOf(configuration).map(
            (delivery) => delivery.configuration.add?.shared,
          ),
        ).toEqual([[utilities], [tokens, utilities]]);
      }
      expect(resolveWith(change).add?.shared).toEqual([utilities]);
    });

    it("gives a styling no shared module with an empty list", () => {
      const configuration = resolveWith((configuration) => ({
        ...configuration,
        add: { shared: [tokens] },
        stylings: {
          semantic: { ...configuration.stylings.semantic, shared: [] },
          utility: configuration.stylings.utility,
        },
      }));
      expect(stylingConfigurationOf(configuration, "semantic").add).toEqual(
        undefined,
      );
      expect(
        stylingConfigurationOf(configuration, "utility").add?.shared,
      ).toEqual([tokens]);
    });

    it("checks a styling's shared modules as the kit's own are checked", () => {
      expect(
        validateConfiguration({
          ...twoStylings,
          stylings: {
            ...twoStylings.stylings,
            semantic: {
              styling: ["bem"],
              shared: [{ source: "../outside.css" }, { name: "tokens" }],
            },
          },
        }),
      ).toEqual(
        validateConfiguration({
          name: "my-ui-kit",
          targets: ["react"],
          styling: ["bem"],
          add: { shared: [{ source: "../outside.css" }, { name: "tokens" }] },
        }).map(
          (problem) =>
            `stylings.semantic: ${problem.split("add.shared").join("shared")}`,
        ),
      );
      expect(
        validateConfiguration({
          ...twoStylings,
          stylings: {
            ...twoStylings.stylings,
            semantic: { styling: ["bem"], shared: "src/tokens.css" },
          },
        }),
      ).toEqual(["stylings.semantic: 'shared' must be an array"]);
    });

    it("gives a styling its own preview themes in place of the kit's", () => {
      const change = (configuration: typeof twoStylings) => ({
        ...configuration,
        preview,
        stylings: {
          semantic: {
            ...configuration.stylings.semantic,
            preview: { themes: semanticThemes },
          },
          utility: configuration.stylings.utility,
        },
      });
      for (const shown of [undefined, "utility"]) {
        const configuration = resolveWith(change, shown);
        expect(
          stylingConfigurationOf(configuration, "semantic").preview,
        ).toEqual({ ...preview, themes: semanticThemes });
        expect(
          stylingConfigurationOf(configuration, "utility").preview,
        ).toEqual(preview);
      }
      expect(resolveWith(change, "utility").preview).toEqual(preview);
    });

    it("rejects a styling's preview block that is no block, has no kit block to set keys of, or sets another key", () => {
      const withPreview = (block: unknown, kitPreview?: object) => ({
        ...twoStylings,
        ...(kitPreview === undefined ? {} : { preview: kitPreview }),
        stylings: {
          ...twoStylings.stylings,
          semantic: { styling: ["bem"], preview: block },
        },
      });
      expect(validateConfiguration(withPreview([], preview))).toEqual([
        "'stylings.semantic.preview' must be an object of the keys of the 'preview' block the styling sets for itself, such as { themes: [...] }",
      ]);
      expect(validateConfiguration(withPreview({ themes: [] }))).toEqual([
        "'stylings.semantic.preview' sets keys of the kit's 'preview' block, which the configuration does not have",
      ]);
      expect(
        validateConfiguration(withPreview({ shell: "other.ts" }, preview)),
      ).toEqual([
        "unknown key 'stylings.semantic.preview.shell'; a styling's preview block takes themes, and the kit's 'preview' block the rest",
      ]);
    });
  });

  it("types a kit delivered in several stylings through defineKit", () => {
    const configuration = defineKit({
      name: "my-ui-kit",
      targets: ["react"],
      stylings: {
        semantic: { styling: ["bem"] },
        utility: { styling: ["tailwind"], tailwind: { output: "classes" } },
      },
    });
    expect(validateConfiguration(configuration)).toEqual([]);
  });
});

describe("joinStylingManifests", () => {
  const manifestOf = (
    styling: KitManifest["styling"],
    notes: string[],
  ): KitManifest => ({
    format: 1,
    generator: { name: "scaffold-ui-kit", version: "0.0.0" },
    kit: { name: "my-ui-kit", version: "1.0.0" },
    targets: ["react"],
    styling,
    stylesheetLink: "component",
    stylingLanguage: "css",
    stylingNesting: "flat",
    stylingClassScope: "global",
    stylesheetPlacement: "in-file",
    loadPaths: [],
    consumerConfiguration: "my-ui-kit.json",
    ownership: "full",
    notes,
    components: {},
    shared: [],
  });

  it("keeps the default styling's manifest and adds every other styling's own keys", () => {
    const semantic = manifestOf([{ name: "bem", classKind: "semantic" }], []);
    const utility = {
      ...manifestOf([{ name: "tailwind", classKind: "utility" }], ["Scan."]),
      tailwind: { output: "classes" as const, convertStyles: false },
    };
    const joined = joinStylingManifests([
      { name: "semantic", manifest: semantic },
      { name: "utility", manifest: utility },
    ]);
    expect(joined).toEqual({
      ...semantic,
      defaultStyling: "semantic",
      stylings: {
        semantic: {},
        utility: {
          styling: [{ name: "tailwind", classKind: "utility" }],
          tailwind: { output: "classes", convertStyles: false },
          stylesheetLink: "component",
          stylingLanguage: "css",
          stylingNesting: "flat",
          stylingClassScope: "global",
          stylesheetPlacement: "in-file",
          loadPaths: [],
          ownership: "full",
          notes: ["Scan."],
          components: {},
          shared: [],
        },
      },
      // Every key that is one styling's, so a reader needs no list.
      stylingKeys: [
        "styling",
        "stylesheetLink",
        "stylingLanguage",
        "stylingNesting",
        "stylingClassScope",
        "stylesheetPlacement",
        "loadPaths",
        "ownership",
        "notes",
        "components",
        "shared",
        "tailwind",
      ],
    });
  });

  it("puts the styling named as the default at the top, in the kit order", () => {
    const semantic = manifestOf([{ name: "bem", classKind: "semantic" }], []);
    const utility = manifestOf(
      [{ name: "tailwind", classKind: "utility" }],
      ["Scan."],
    );
    const joined = joinStylingManifests(
      [
        { name: "semantic", manifest: semantic },
        { name: "utility", manifest: utility },
      ],
      "utility",
    );
    expect(joined.defaultStyling).toBe("utility");
    expect(joined.notes).toEqual(["Scan."]);
    expect(Object.keys(joined.stylings ?? {})).toEqual(["semantic", "utility"]);
    expect(joined.stylings?.utility).toEqual({});
    expect(joined.stylings?.semantic?.notes).toEqual([]);
  });
});
