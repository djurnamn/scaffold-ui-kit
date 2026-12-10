import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  defineKit,
  findConfigurationFile,
  loadConfiguration,
  resolveKitConfiguration,
  stylesheetPlacementOf,
  targetNames,
  validateConfiguration,
} from "../src/configuration";

const configurationFileName = "scaffold-ui-kit.json";

const validConfiguration = {
  name: "my-ui-kit",
  targets: ["react", "html"],
  styling: ["bem"],
};

describe("validateConfiguration", () => {
  it("accepts a minimal configuration", () => {
    expect(validateConfiguration(validConfiguration)).toEqual([]);
  });

  it("accepts an add block with shared modules and notes", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: {
          shared: [
            { source: "src/scripts", specifier: "my-ui-kit/scripts" },
            {
              source: "src/styles",
              destination: "theme/styles",
              exclude: ["index.scss", "generated/bundle.css"],
            },
            { source: "src/kit-config.scss" },
          ],
          notes: ["Add the output directory to your sass loadPaths."],
        },
      }),
    ).toEqual([]);
    expect(validateConfiguration({ ...validConfiguration, add: {} })).toEqual(
      [],
    );
  });

  it("rejects a malformed add block", () => {
    expect(validateConfiguration({ ...validConfiguration, add: [] })).toEqual([
      "'add' must be an object with optional 'shared', 'notes', 'consumerConfiguration' and 'ownership'",
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: { shared: "src/scripts", notes: "one" },
      }),
    ).toEqual([
      "'add.shared' must be an array",
      "'add.notes' must be an array of strings",
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: {
          shared: [
            {},
            { source: "../outside" },
            { source: "/absolute" },
            { source: "src/scripts", destination: "", specifier: 3 },
            { source: "src/styles", exclude: ["../escape"] },
          ],
        },
      }),
    ).toEqual([
      "'add.shared[0]'.source is required",
      "'add.shared[1]'.source must be a relative path that stays inside its directory",
      "'add.shared[2]'.source must be a relative path that stays inside its directory",
      "'add.shared[3]'.destination must be a non-empty string",
      "'add.shared[3]'.specifier must be a non-empty string",
      "'add.shared[4]'.exclude must be an array of relative paths inside the source",
    ]);
  });

  it("takes how a state is written in the bem block, and a prefix under state: 'class'", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        bem: { state: "class", statePrefix: "has-" },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, bem: { state: "data" } }),
    ).toEqual(["'bem.state' must be one of modifier, class"]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        bem: { state: "class", statePrefix: true },
      }),
    ).toEqual(["'bem.statePrefix' must be a string"]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        bem: { statePrefix: "has-" },
      }),
    ).toEqual([
      "'bem.statePrefix' applies under bem.state: 'class', and a state is written as a modifier; set bem.state to 'class', or remove the prefix",
    ]);
  });

  it("takes a casing per part in the bem and suit blocks", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        bem: {
          casing: {
            block: "pascal",
            element: { case: "pascal", acronyms: "upper" },
            modifier: { case: "snake", letters: "upper" },
          },
        },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        styling: ["suit"],
        suit: { casing: { descendantName: "kebab" } },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        bem: { casing: { component: "pascal" } },
      }),
    ).toEqual([
      "'bem.casing' has no 'component' part; it takes 'block', 'element', 'modifier', 'state'",
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        bem: { casing: { block: { case: "kebab", acronyms: "upper" } } },
      }),
    ).toEqual([
      "'bem.casing.block.acronyms' applies to the cases 'camel' and 'pascal', and the case is 'kebab'; remove the option, or use 'letters' for a kebab or snake case in capitals",
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        suit: { casing: { state: "camel" } },
      }),
    ).toEqual([
      "'suit' is set, but 'styling' does not list suit; add the extension or remove the block",
    ]);
  });

  it("takes a naming block of a namespace and a root", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        naming: { namespace: "djui", root: "always" },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        naming: { namespace: "", root: "never", prefix: "x" },
      }),
    ).toEqual([
      "unknown key 'naming.prefix'; the 'naming' block takes namespace, root",
      "'naming.namespace' must be a non-empty string, such as 'djui'",
      "'naming.root' must be one of named-components, always",
    ]);
    expect(
      validateConfiguration({ ...validConfiguration, naming: "djui" }),
    ).toEqual([
      "'naming' must be an object of what every naming convention of the kit receives: namespace, root",
    ]);
  });

  it("accepts the placement and the per-extension blocks", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        targets: ["react", "svelte"],
        styling: ["bem", "tailwind"],
        stylesheetPlacement: "separate-file",
        bem: {
          elementSeparator: "-",
          modifierSeparator: "_",
          mode: "runtime",
          importSource: "@scope/bem",
          state: "class",
          statePrefix: "has-",
        },
        tailwind: {
          output: "styles",
          darkSelector: '[data-mode="dark"]',
          convertStyles: true,
        },
        svelte: { mode: "runes" },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, bem: {}, tailwind: {} }),
    ).toEqual([
      "'tailwind' is set, but 'styling' does not list tailwind; add the extension or remove the block",
    ]);
  });

  it("still accepts the deprecated flat keys and stylingStrategy", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingStrategy: "separate-file",
        scriptingStrategy: "in-file",
        bemElementSeparator: "-",
        bemModifierSeparator: "_",
      }),
    ).toEqual([]);
  });

  it("refuses an option set under both spellings, naming the one to keep", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        targets: ["svelte"],
        styling: ["bem", "tailwind"],
        stylingStrategy: "separate-file",
        stylesheetPlacement: "separate-file",
        bemMode: "runtime",
        bem: { mode: "runtime" },
        tailwindOutput: "styles",
        tailwind: { output: "classes" },
        svelteMode: "runes",
        svelte: { mode: "runes" },
      }),
    ).toEqual([
      "'bemMode' and 'bem.mode' are both set; keep bem.mode",
      "'tailwindOutput' and 'tailwind.output' are both set; keep tailwind.output",
      "'svelteMode' and 'svelte.mode' are both set; keep svelte.mode",
      "'stylingStrategy' and 'stylesheetPlacement' are both set; keep stylesheetPlacement",
    ]);
  });

  it("refuses a block for an extension the kit does not apply, and a svelte block without the target", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        bem: { mode: "runtime" },
        svelte: { mode: "runes" },
      }),
    ).toEqual([
      "'bem' is set, but 'styling' does not list bem; add the extension or remove the block",
      "'svelte' is set, but 'targets' does not list svelte; add the target or remove the block",
    ]);
    const { styling, ...withoutStyling } = validConfiguration;
    expect(
      validateConfiguration({
        ...withoutStyling,
        tailwind: { output: "styles" },
      }),
    ).toEqual([
      "'tailwind' is set, but 'styling' does not list tailwind; add the extension or remove the block",
    ]);
  });

  it("reports an unknown key in a block, a block that is not an object, and a bad value under either spelling", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        targets: ["svelte"],
        styling: ["bem", "tailwind"],
        bem: { modes: "runtime", mode: "calls" },
        tailwind: "styles",
        svelte: { mode: "classic" },
      }),
    ).toEqual([
      "unknown key 'bem.modes' (did you mean 'mode'?); the 'bem' block takes elementSeparator, modifierSeparator, mode, importSource, state, statePrefix, casing",
      "'tailwind' must be an object of the tailwind extension's options: output, darkSelector, convertStyles, compiler, reference, unconvertible, unconvertedStyles, classMerge, plainComposition, classSource",
      "'bem.mode' must be one of literal, runtime",
      "'svelte.mode' must be one of legacy, runes",
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        tailwind: { darkSelector: "", convertStyles: "yes" },
        bemImportSource: 9,
      }),
    ).toEqual([
      "'bemImportSource' must be a string",
      "'tailwind.darkSelector' must be a selector, such as '[data-mode=\"dark\"]', with & in every member of a list or in none",
      "'tailwind.convertStyles' must be a boolean",
    ]);
  });

  it("takes the @apply output with a reference, and the two fallbacks, by name", () => {
    const withTailwind = (
      tailwind: Record<string, unknown>,
      rest: Record<string, unknown> = {},
    ): string[] =>
      validateConfiguration({
        ...validConfiguration,
        targets: ["react", "vue"],
        styling: ["bem", "tailwind"],
        stylesheetPlacement: "separate-file",
        tailwind,
        ...rest,
      });
    expect(withTailwind({ output: "apply" })).toEqual([]);
    expect(
      withTailwind({ output: "apply", reference: "../styles/app.css" }),
    ).toEqual([]);
    expect(withTailwind({ output: "apply", reference: false })).toEqual([]);
    expect(
      withTailwind({ output: "styles", unconvertible: "keep-class" }),
    ).toEqual([]);
    expect(withTailwind({ output: "styles", unconvertible: "apply" })).toEqual(
      [],
    );
    expect(
      withTailwind({ convertStyles: true, unconvertedStyles: "keep-style" }),
    ).toEqual([]);
    expect(
      withTailwind({
        output: "inline",
        reference: "",
        unconvertible: "drop",
        unconvertedStyles: "keep",
      }),
    ).toEqual([
      "'tailwind.output' must be one of classes, styles, apply",
      "'tailwind.reference' must be the stylesheet @apply statements resolve against, as a package name or a path such as '../styles/app.css', or false",
      "'tailwind.unconvertible' must be one of error, keep-class, apply",
      "'tailwind.unconvertedStyles' must be one of error, keep-style",
    ]);
    expect(withTailwind({ output: "apply", reference: true })).toHaveLength(1);
  });

  it("takes tailwind.classMerge as a module and a name, under the classes output only", () => {
    const withTailwind = (tailwind: Record<string, unknown>): string[] =>
      validateConfiguration({
        ...validConfiguration,
        targets: ["react", "vue"],
        styling: ["bem", "tailwind"],
        stylesheetPlacement: "separate-file",
        tailwind,
      });
    const classMerge = { importSource: "tailwind-merge", name: "twMerge" };
    expect(withTailwind({ classMerge })).toEqual([]);
    expect(withTailwind({ output: "classes", classMerge })).toEqual([]);
    expect(
      withTailwind({
        classMerge: { importSource: "@/lib/class-names", name: "cn" },
      }),
    ).toEqual([]);
    const shape =
      "'tailwind.classMerge' must be an object of the module a function is imported from and the name it is exported under, an identifier that is no reserved word, such as { importSource: 'tailwind-merge', name: 'twMerge' }";
    expect(withTailwind({ classMerge: "tailwind-merge" })).toEqual([shape]);
    expect(
      withTailwind({ classMerge: { importSource: "tailwind-merge" } }),
    ).toEqual([shape]);
    expect(
      withTailwind({ classMerge: { ...classMerge, name: "tw-merge" } }),
    ).toEqual([shape]);
    expect(
      withTailwind({ classMerge: { ...classMerge, extra: true } }),
    ).toEqual([shape]);
    expect(
      withTailwind({ classMerge: { ...classMerge, name: "default" } }),
    ).toEqual([shape]);
    expect(withTailwind({ output: "styles", classMerge })).toEqual([
      "'tailwind.classMerge' requires 'tailwind.output' of 'classes': under 'styles' the utilities are rules of the components' stylesheets, so the class list holds none for the function to merge. Set it on the styling that keeps utility classes",
    ]);
    expect(withTailwind({ output: "apply", classMerge })).toHaveLength(1);
  });

  it("requires a Tailwind build to read what tailwind.output apply writes", () => {
    const apply = (rest: Record<string, unknown>): string[] =>
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        tailwind: { output: "apply" },
        ...rest,
      });
    expect(
      apply({
        targets: ["react", "html"],
        stylesheetPlacement: "separate-file",
      }),
    ).toEqual([
      "'tailwind.output' of 'apply' requires scripted targets: an @apply statement is resolved by a Tailwind build of the component's stylesheet, and the html target's output passes through none. Remove 'html' from 'targets'",
    ]);
    // Each target's default placement writes a stylesheet its build reads.
    expect(apply({ targets: ["react", "vue", "svelte"] })).toEqual([]);
    expect(
      apply({
        targets: ["react", "vue", "svelte"],
        stylesheetPlacement: "in-file",
      }),
    ).toEqual([
      "'tailwind.output' of 'apply' requires a stylesheet a Tailwind build reads: under 'stylesheetPlacement' of 'in-file' the react target writes none. Set 'stylesheetPlacement' to 'separate-file'",
    ]);
    expect(apply({ targets: ["vue", "svelte"] })).toEqual([]);
    expect(
      apply({ targets: ["vue", "svelte"], stylesheetPlacement: "inline" }),
    ).toEqual([
      "'tailwind.output' of 'apply' requires a stylesheet a Tailwind build reads: under 'stylesheetPlacement' of 'inline' the vue, svelte targets write none. Set 'stylesheetPlacement' to 'separate-file'",
    ]);
    expect(
      apply({
        targets: ["react"],
        stylesheetPlacement: "separate-file",
        stylingClassScope: "module",
      }),
    ).toEqual([
      expect.stringMatching(
        /^'tailwind.output' of 'apply' requires 'stylingClassScope' of 'global': .* under 'module' the stylesheet's classes are renamed/,
      ),
    ]);
    expect(
      apply({
        targets: ["react"],
        stylesheetPlacement: "separate-file",
        stylingLanguage: "vanilla-extract",
      }),
    ).toContainEqual(
      expect.stringMatching(
        /^'tailwind.output' of 'apply' requires 'stylingLanguage' of 'css', 'scss' or 'less'/,
      ),
    );
    // Per styling: only the styling that asks for both is refused.
    expect(
      validateConfiguration({
        ...validConfiguration,
        targets: ["react"],
        styling: undefined,
        stylings: {
          applied: {
            styling: ["bem", "tailwind"],
            stylesheetPlacement: "separate-file",
            tailwind: { output: "apply" },
          },
          scoped: {
            styling: ["bem", "tailwind"],
            stylesheetPlacement: "separate-file",
            stylingClassScope: "module",
            tailwind: { output: "apply" },
          },
        },
      }),
    ).toEqual([
      expect.stringMatching(
        /^stylings\.scoped: 'tailwind.output' of 'apply' requires 'stylingClassScope' of 'global'/,
      ),
    ]);
    expect(
      apply({
        targets: ["react"],
        stylesheetPlacement: "separate-file",
        tailwind: { output: "apply", convertStyles: true },
      }),
    ).toEqual([
      "'tailwind.output' of 'apply' requires 'tailwind.convertStyles' to be off: one turns styles into utility classes and the other writes utilities into the styles' rules",
    ]);
  });

  it("takes tailwind.compiler as a boolean or a theme path inside the kit", () => {
    const withCompiler = (compiler: unknown): string[] =>
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        tailwind: { output: "styles", compiler },
      });
    expect(withCompiler(true)).toEqual([]);
    expect(withCompiler(false)).toEqual([]);
    expect(withCompiler({})).toEqual([]);
    expect(withCompiler({ theme: "src/styles/tokens.css" })).toEqual([]);
    expect(withCompiler("src/styles/tokens.css")).toEqual([
      "'tailwind.compiler' must be true, false or an object with an optional 'theme' and 'preflightReset'",
    ]);
    expect(withCompiler({ themes: "tokens.css" })).toEqual([
      "unknown key 'tailwind.compiler.themes'; 'tailwind.compiler' takes theme, preflightReset",
    ]);
    expect(withCompiler({ theme: "../tokens.css" })).toEqual([
      "'tailwind.compiler.theme' must be a path relative to the kit root, such as 'src/styles/tokens.css'",
    ]);
    expect(withCompiler({ theme: 7 })).toEqual([
      "'tailwind.compiler.theme' must be a path relative to the kit root, such as 'src/styles/tokens.css'",
    ]);
  });

  it("takes tailwind.compiler.preflightReset as a boolean", () => {
    const withCompiler = (compiler: unknown): string[] =>
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        tailwind: { output: "styles", compiler },
      });
    expect(withCompiler({ preflightReset: true })).toEqual([]);
    expect(
      withCompiler({ theme: "src/styles/tokens.css", preflightReset: false }),
    ).toEqual([]);
    expect(withCompiler({ preflightReset: "yes" })).toEqual([
      "'tailwind.compiler.preflightReset' must be a boolean",
    ]);
    // It resets the elements of converted utilities, and nothing else.
    expect(
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        tailwind: {
          compiler: { preflightReset: true },
          classSource: true,
        },
      }),
    ).toEqual([
      "'tailwind.compiler.preflightReset' requires 'tailwind.output' of 'styles': it resets the elements of utilities converted to CSS, and under 'classes' the project's own Tailwind build brings preflight. Set it on the styling that converts its utilities",
    ]);
  });

  it("takes tailwind.plainComposition and tailwind.classSource as booleans that need tailwind.compiler", () => {
    const withTailwind = (tailwind: unknown): string[] =>
      validateConfiguration({
        ...validConfiguration,
        styling: ["tailwind"],
        tailwind,
      });
    expect(
      withTailwind({
        output: "styles",
        compiler: true,
        plainComposition: true,
        classSource: true,
      }),
    ).toEqual([]);
    // classSource asks the compiler which classes are utilities, under
    // every output.
    expect(withTailwind({ compiler: {}, classSource: true })).toEqual([]);
    expect(withTailwind({ classSource: true })).toEqual([
      "'tailwind.classSource' requires 'tailwind.compiler': only the installed tailwindcss tells a utility written in class from a class of the same shape. Set 'tailwind.compiler' to true, or to the kit's theme stylesheet",
    ]);
    expect(
      withTailwind({
        output: "styles",
        compiler: false,
        plainComposition: true,
      }),
    ).toEqual([
      "'tailwind.plainComposition' requires 'tailwind.compiler': it resolves the custom properties the installed tailwindcss composes utilities through. Set 'tailwind.compiler' to true, or to the kit's theme stylesheet",
    ]);
    // Under the other outputs plainComposition is ignored, as the factory
    // ignores it.
    expect(withTailwind({ plainComposition: true })).toEqual([]);
    expect(withTailwind({ plainComposition: 1 })).toEqual([
      "'tailwind.plainComposition' must be a boolean",
    ]);
    expect(withTailwind({ compiler: true, classSource: "all" })).toEqual([
      "'tailwind.classSource' must be true, false or an object with a list of the classes that stay the kit's own, such as { except: ['container'] }",
    ]);
    expect(
      withTailwind({ compiler: true, classSource: { except: ["container"] } }),
    ).toEqual([]);
    expect(
      withTailwind({ compiler: true, classSource: { except: "container" } }),
    ).toHaveLength(1);
    expect(withTailwind({ classSource: { except: ["container"] } })).toEqual([
      "'tailwind.classSource' requires 'tailwind.compiler': only the installed tailwindcss tells a utility written in class from a class of the same shape. Set 'tailwind.compiler' to true, or to the kit's theme stylesheet",
    ]);
  });

  it("accepts stylesheetLink alongside the separate-file placement", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylesheetPlacement: "separate-file",
        stylesheetLink: "none",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingStrategy: "separate-file",
        stylingLanguage: "scss",
        stylesheetLink: "both",
        compiledStylesheetDirectory: "dist/components",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylesheetLink: "component",
      }),
    ).toEqual([]);
  });

  it("refuses an extensions key, pointing to the preview block", () => {
    for (const extensions of [{ other: 1 }, { preview: { shell: "x" } }]) {
      expect(
        validateConfiguration({ ...validConfiguration, extensions }),
      ).toEqual([
        "unknown key 'extensions'; the preview's settings go in a top-level 'preview' block",
      ]);
    }
  });

  it("takes $schema, which an editor reads", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        $schema: "./schema.json",
      }),
    ).toEqual([]);
  });

  it("leaves unknown top-level keys to the reader under unknownTopLevelKeys: warning, but not unknown keys inside a block", () => {
    expect(
      validateConfiguration(
        { ...validConfiguration, svelteModes: [], add: { notess: [] } },
        { unknownTopLevelKeys: "warning" },
      ),
    ).toEqual([expect.stringMatching(/^unknown key 'add.notess'/)]);
  });

  it("accepts a preview block and leaves its keys to the preview", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        preview: { anything: true },
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, preview: "yes" }),
    ).toEqual(["'preview' must be an object of the preview's settings"]);
  });

  it("accepts parts as component names to lists of part names", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        parts: { DashboardShell: ["DashboardShellHeader"], Empty: [] },
      }),
    ).toEqual([]);
  });

  it("refuses parts that are not component names to lists of part names", () => {
    const problem =
      "'parts' must be an object of component names to lists of part names";
    for (const parts of [
      ["DashboardShellHeader"],
      "DashboardShell",
      null,
      { DashboardShell: "DashboardShellHeader" },
      { DashboardShell: [""] },
      { DashboardShell: [3] },
      { DashboardShell: [" "] },
    ]) {
      expect(validateConfiguration({ ...validConfiguration, parts })).toEqual([
        problem,
      ]);
    }
  });

  it("refuses a root listed as its own part and a part listed twice", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        parts: { Shell: ["Shell"], Panel: ["PanelHeader", "PanelHeader"] },
      }),
    ).toEqual([
      "'parts.Shell' lists 'Shell' as its own part",
      "'parts.Panel' lists 'PanelHeader' twice",
    ]);
  });

  it("reports each unknown top-level key with the keys the configuration takes", () => {
    const problems = validateConfiguration({
      ...validConfiguration,
      svelteModes: ["legacy", "runes"],
      extensionsX: { preview: {} },
    });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(
      /^unknown key 'svelteModes'; the configuration takes name, targets, packages, styling, bem, suit, naming, tailwind, svelte, stylesheetPlacement, .*loadPaths, add, parts, preview$/,
    );
    expect(problems[1]).toMatch(/^unknown key 'extensionsX'; /);
    expect(problems[0].split("takes ")[1]).not.toMatch(
      /scripting|svelteMode|bemMode|tailwindOutput|stylingStrategy/,
    );
  });

  it("reports unknown keys in the add block, a shared module and a stylingLayer object", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: {
          shared: [{ source: "src/scripts", specifer: "my-ui-kit/scripts" }],
          note: ["Import the theme once."],
        },
        stylingLayer: { name: "kit", orders: ["kit"] },
      }),
    ).toEqual([
      "unknown key 'stylingLayer.orders' (did you mean 'order'?); the object form of 'stylingLayer' takes name, order, owned",
      "unknown key 'add.note' (did you mean 'notes'?); the 'add' block takes shared, notes, consumerConfiguration, ownership",
      "unknown key 'add.shared[0].specifer'; a shared module takes name, source, copy, exclude",
    ]);
  });

  it("reports a misspelled required key once, with its nearest spelling", () => {
    const { name, targets, ...rest } = validConfiguration;
    expect(validateConfiguration({ ...rest, nmae: name, targets })).toEqual([
      expect.stringMatching(
        /^unknown key 'nmae' \(did you mean 'name'\?\); the configuration takes name, targets, /,
      ),
    ]);
    expect(validateConfiguration({ ...rest, name, Targets: targets })).toEqual([
      expect.stringMatching(
        /^unknown key 'Targets' \(did you mean 'targets'\?\); /,
      ),
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingLayer: { nam: "kit" },
        add: { shared: [{ sorce: "src/scripts" }] },
      }),
    ).toEqual([
      "unknown key 'stylingLayer.nam' (did you mean 'name'?); the object form of 'stylingLayer' takes name, order, owned",
      "unknown key 'add.shared[0].sorce' (did you mean 'source'?); a shared module takes name, source, copy, exclude",
    ]);
  });

  it("still reports a missing required key when no unknown key is near it", () => {
    const { name: _name, ...rest } = validConfiguration;
    expect(validateConfiguration({ ...rest, title: "my-ui-kit" })).toEqual([
      expect.stringMatching(/^unknown key 'title'; /),
      "'name' must be a non-empty string",
    ]);
  });

  it("reports a misspelled required key in place of the missing key where unknown top-level keys are only warned of", () => {
    const { name, ...rest } = validConfiguration;
    expect(
      validateConfiguration(
        { ...rest, nmae: name },
        { unknownTopLevelKeys: "warning" },
      ),
    ).toEqual([
      expect.stringMatching(/^unknown key 'nmae' \(did you mean 'name'\?\); /),
    ]);
  });

  it("accepts the add block with named modules, ownership and a consumer configuration name", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: {
          shared: [
            { name: "scripts", source: "src/scripts", copy: "reached" },
            { source: "src/styles", copy: "all", exclude: ["index.scss"] },
          ],
          notes: ["Import the theme once."],
          consumerConfiguration: "my-kit.json",
          ownership: "full",
        },
      }),
    ).toEqual([]);
  });

  it("accepts two shared modules whose default names collide, which the build names apart", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: { shared: [{ source: "src/lib" }, { source: "other/lib" }] },
      }),
    ).toEqual([]);
  });

  it("still accepts the deprecated destination and specifier of a shared module", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        add: {
          shared: [
            {
              source: "src/scripts",
              destination: "scripts",
              specifier: "my-ui-kit/scripts",
            },
          ],
        },
      }),
    ).toEqual([]);
  });

  it("accepts an owned layer after the components layer", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingLayer: {
          name: "kit.components",
          order: ["kit.reset", "kit.components", "kit.owned"],
          owned: "kit.owned",
        },
      }),
    ).toEqual([]);
  });

  it("accepts a stylingLayer name or object", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingLayer: "kit.components",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingLayer: {
          name: "kit.components",
          order: ["kit.reset", "kit.components"],
        },
      }),
    ).toEqual([]);
  });

  it("accepts both tailwindOutput values under the deprecated key", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        tailwindOutput: "classes",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        tailwindOutput: "styles",
      }),
    ).toEqual([]);
  });

  it("accepts a selector for tailwindDarkSelector", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        tailwindDarkSelector: '[data-mode="dark"]',
      }),
    ).toEqual([]);
  });

  it("accepts a boolean tailwindConvertStyles", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        tailwindConvertStyles: true,
      }),
    ).toEqual([]);
  });

  it("accepts each stylingLanguage value and rejects others", () => {
    expect(
      validateConfiguration({ ...validConfiguration, stylingLanguage: "css" }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, stylingLanguage: "scss" }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, stylingLanguage: "less" }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingLanguage: "stylus",
      }),
    ).toEqual([
      "'stylingLanguage' must be one of css, scss, less, vanilla-extract",
    ]);
  });

  it("rejects the compile steps the build runs with Sass alone in a less kit", () => {
    const less = {
      ...validConfiguration,
      stylingLanguage: "less",
      stylesheetPlacement: "separate-file",
    };
    expect(
      validateConfiguration({
        ...less,
        compiledStylesheetDirectory: "dist/stylesheets",
      }),
    ).toEqual([
      "'compiledStylesheetDirectory' requires 'stylingLanguage' of 'scss': the build compiles no Less, so a less kit's sheets are compiled by its consumers' own Less build",
    ]);
    expect(validateConfiguration({ ...less, stylesheetLink: "both" })).toEqual([
      "'stylesheetLink' of 'both' requires a 'stylingLanguage' of css or scss: the linked modules import compiled CSS, and the build compiles no Less",
    ]);
    expect(
      validateConfiguration({ ...less, add: { ownership: "partial" } }),
    ).toEqual([
      "'add.ownership' of 'partial' requires a 'stylingLanguage' of css or scss: a consumer who keeps a stylesheet in the package imports it compiled, and the build compiles no Less",
    ]);
  });

  it("accepts each stylingNesting value beside css and rejects native beside another language", () => {
    expect(
      validateConfiguration({ ...validConfiguration, stylingNesting: "flat" }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingNesting: "native",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingLanguage: "scss",
        stylingNesting: "native",
      }),
    ).toEqual([
      "'stylingNesting' of 'native' requires 'stylingLanguage' of 'css'; scss and less write nested blocks of their own",
    ]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingNesting: "nested",
      }),
    ).toEqual(["'stylingNesting' must be one of flat, native"]);
  });

  it("accepts each stylingClassScope value and rejects module beside what a CSS Modules kit cannot be built with", () => {
    const cssModules = {
      ...validConfiguration,
      targets: ["react", "vue", "svelte"],
      stylesheetPlacement: "separate-file",
      stylingClassScope: "module",
    };
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingClassScope: "global",
      }),
    ).toEqual([]);
    expect(validateConfiguration(cssModules)).toEqual([]);
    expect(
      validateConfiguration({ ...cssModules, stylingLanguage: "scss" }),
    ).toEqual([]);
    // The html target is built under the global scope, so it sets no
    // condition, under any placement.
    expect(
      validateConfiguration({ ...cssModules, targets: ["html", "react"] }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...cssModules,
        targets: ["html", "vue"],
        stylesheetPlacement: "in-file",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        stylingClassScope: "modules",
      }),
    ).toEqual(["'stylingClassScope' must be one of global, module"]);

    // Each problem names the key to change and the value to give it. The
    // placements come from what each target extension declares.
    const requires = "'stylingClassScope' of 'module' requires";
    expect(
      validateConfiguration({ ...cssModules, stylesheetPlacement: "in-file" }),
    ).toEqual([
      `${requires} 'stylesheetPlacement' of 'separate-file': the react, svelte targets write no CSS Modules under 'in-file'. Set 'stylesheetPlacement' to 'separate-file'`,
    ]);
    expect(
      validateConfiguration({
        ...cssModules,
        targets: ["vue"],
        stylesheetPlacement: "inline",
      }),
    ).toEqual([
      `${requires} 'stylesheetPlacement' of 'in-file' or 'separate-file': the vue target writes no CSS Modules under 'inline'. Set 'stylesheetPlacement' to 'separate-file'`,
    ]);
    for (const stylesheetLink of ["both", "none"]) {
      expect(validateConfiguration({ ...cssModules, stylesheetLink })).toEqual([
        `${requires} 'stylesheetLink' of 'component': a component reads its classes from the stylesheet it links, and an unlinked component has none to read them from. Set 'stylesheetLink' to 'component', or remove the key`,
      ]);
    }
    expect(
      validateConfiguration({ ...cssModules, add: { ownership: "partial" } }),
    ).toEqual([
      `${requires} 'add.ownership' of 'full': a component and its CSS Modules stylesheet are copied together, since the component reads its classes from that stylesheet. Set 'add.ownership' to 'full', or remove the key`,
    ]);
    expect(
      validateConfiguration({ ...cssModules, bem: { mode: "runtime" } }),
    ).toEqual([
      `${requires} 'bem.mode' of 'literal': a class the runtime helper builds while the component runs cannot be read from the stylesheet's exported names. Set 'bem.mode' to 'literal', or remove the key`,
    ]);
    expect(
      validateConfiguration({
        ...cssModules,
        stylingLanguage: "scss",
        compiledStylesheetDirectory: "compiled",
      }),
    ).toEqual([
      `${requires} a kit without 'compiledStylesheetDirectory': a compiled copy of a CSS Modules stylesheet keeps the class names as written, which its component does not read. Remove 'compiledStylesheetDirectory'`,
    ]);
  });

  it("accepts the vanilla-extract language and rejects it beside what such a kit cannot be built with", () => {
    const vanillaExtract = {
      ...validConfiguration,
      targets: ["react", "vue", "svelte"],
      stylesheetPlacement: "separate-file",
      stylingLanguage: "vanilla-extract",
    };
    expect(validateConfiguration(vanillaExtract)).toEqual([]);
    // The html target is built in css, so it sets no condition.
    expect(
      validateConfiguration({ ...vanillaExtract, targets: ["html", "react"] }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...vanillaExtract, stylingClassScope: "global" }),
    ).toEqual([]);

    // Each problem names the key to change and the value to give it.
    const requires = "'stylingLanguage' of 'vanilla-extract' requires";
    const { stylesheetPlacement: _placement, ...unplaced } = vanillaExtract;
    expect(
      validateConfiguration({ ...unplaced, stylesheetPlacement: "in-file" }),
    ).toEqual([
      `${requires} 'stylesheetPlacement' of 'separate-file': each stylesheet is a module of its own, '<Name>.css.ts', beside its component, and none is written under 'in-file'. Set 'stylesheetPlacement' to 'separate-file'`,
    ]);
    // By their defaults, vue and svelte keep their styles in their files.
    expect(validateConfiguration(unplaced)).toEqual([
      `${requires} 'stylesheetPlacement' of 'separate-file' on every scripted target: each stylesheet is a module of its own, '<Name>.css.ts', beside its component, and the vue target's is 'in-file', the svelte target's is 'in-file', under which none is written. Set 'stylesheetPlacement' to 'separate-file', or set it per target in 'targets': { target: 'vue', stylesheetPlacement: 'separate-file' }, { target: 'svelte', stylesheetPlacement: 'separate-file' }`,
    ]);
    for (const stylesheetLink of ["both", "none"]) {
      expect(
        validateConfiguration({ ...vanillaExtract, stylesheetLink }),
      ).toEqual([
        `${requires} 'stylesheetLink' of 'component': a component reads its classes from the stylesheet module it imports, and an unlinked component has none to read them from. Set 'stylesheetLink' to 'component', or remove the key`,
      ]);
    }
    expect(
      validateConfiguration({ ...vanillaExtract, stylingClassScope: "module" }),
    ).toEqual([
      `${requires} the default 'stylingClassScope': the exports of a vanilla-extract stylesheet are its classes, so the language brings its own class scope. Remove 'stylingClassScope'`,
    ]);
    expect(
      validateConfiguration({
        ...vanillaExtract,
        add: { ownership: "partial" },
      }),
    ).toEqual([
      `${requires} 'add.ownership' of 'full': a component and its vanilla-extract stylesheet are copied together, since the component reads its classes from that stylesheet. Set 'add.ownership' to 'full', or remove the key`,
    ]);
    expect(
      validateConfiguration({ ...vanillaExtract, bem: { mode: "runtime" } }),
    ).toEqual([
      `${requires} 'bem.mode' of 'literal': a class the runtime helper builds while the component runs cannot be read from the stylesheet's exports. Set 'bem.mode' to 'literal', or remove the key`,
    ]);
    expect(
      validateConfiguration({ ...vanillaExtract, stylingNesting: "native" }),
    ).toEqual([
      "'stylingNesting' of 'native' requires 'stylingLanguage' of 'css': a vanilla-extract stylesheet is a module, with no CSS text to nest. Remove 'stylingNesting'",
    ]);
    expect(
      validateConfiguration({
        ...vanillaExtract,
        compiledStylesheetDirectory: "compiled",
      }),
    ).toEqual([
      "'compiledStylesheetDirectory' requires 'stylingLanguage' of 'scss': a vanilla-extract kit's stylesheets are modules its consumers' vanilla-extract build compiles, and the build compiles none of them. Remove 'compiledStylesheetDirectory'",
    ]);
  });

  it("accepts both scriptingLanguage values and rejects others", () => {
    expect(
      validateConfiguration({
        ...validConfiguration,
        scriptingLanguage: "javascript",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        scriptingLanguage: "typescript",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        scriptingLanguage: "coffeescript",
      }),
    ).toEqual(["'scriptingLanguage' must be one of javascript, typescript"]);
  });

  it("accepts both bemMode values and an importSource under the deprecated keys, rejecting others", () => {
    expect(
      validateConfiguration({ ...validConfiguration, bemMode: "literal" }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...validConfiguration,
        bemMode: "runtime",
        bemImportSource: "@scope/bem",
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, bemMode: "calls" }),
    ).toEqual(["'bemMode' must be one of literal, runtime"]);
  });

  it("accepts both svelteMode values under the deprecated key, rejecting others", () => {
    expect(
      validateConfiguration({ ...validConfiguration, svelteMode: "legacy" }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, svelteMode: "runes" }),
    ).toEqual([]);
    expect(
      validateConfiguration({ ...validConfiguration, svelteMode: "classic" }),
    ).toEqual(["'svelteMode' must be one of legacy, runes"]);
  });

  it("accepts suit as a styling", () => {
    expect(
      validateConfiguration({ ...validConfiguration, styling: ["suit"] }),
    ).toEqual([]);
  });

  it("accepts an empty styling list and a missing one", () => {
    expect(
      validateConfiguration({ ...validConfiguration, styling: [] }),
    ).toEqual([]);
    const { styling, ...withoutStyling } = validConfiguration;
    expect(validateConfiguration(withoutStyling)).toEqual([]);
  });

  it.each([
    [null, "must be an object"],
    [[], "must be an object"],
    [{ targets: ["react"] }, "'name'"],
    [{ name: "kit" }, "'targets' is required"],
    [{ name: "kit", targets: [] }, "at least one"],
    [{ name: "kit", targets: ["angular"] }, "unknown 'angular'"],
    [{ ...validConfiguration, styling: ["scss"] }, "unknown 'scss'"],
    [{ ...validConfiguration, stylingStrategy: "in-line" }, "stylingStrategy"],
    [
      { ...validConfiguration, stylesheetPlacement: "in-line" },
      "'stylesheetPlacement' must be one of inline, in-file, separate-file",
    ],
    [{ ...validConfiguration, tailwindOutput: "css" }, "tailwindOutput"],
    [
      { ...validConfiguration, tailwindConvertStyles: "yes" },
      "tailwindConvertStyles",
    ],
    [
      { ...validConfiguration, tailwindDarkSelector: "" },
      "tailwindDarkSelector",
    ],
    [
      { ...validConfiguration, tailwindDarkSelector: "@media print" },
      "tailwindDarkSelector",
    ],
    [
      {
        ...validConfiguration,
        tailwindDarkSelector: '.dark &, [data-mode="dark"]',
      },
      "with & in every member of a list or in none",
    ],
    [{ ...validConfiguration, bemElementSeparator: 7 }, "bemElementSeparator"],
    [{ ...validConfiguration, bemImportSource: 9 }, "bemImportSource"],
    [{ ...validConfiguration, stylesheetLink: "never" }, "stylesheetLink"],
    [
      {
        ...validConfiguration,
        stylesheetPlacement: "in-file",
        stylesheetLink: "none",
      },
      "requires 'stylesheetPlacement' of 'separate-file'",
    ],
    [
      {
        ...validConfiguration,
        stylesheetPlacement: "in-file",
        stylesheetLink: "both",
      },
      "'stylesheetLink' of 'both' requires 'stylesheetPlacement' of 'separate-file'",
    ],
    [
      {
        ...validConfiguration,
        stylesheetPlacement: "in-file",
        stylingLanguage: "scss",
        compiledStylesheetDirectory: "dist/components",
      },
      "'compiledStylesheetDirectory' requires 'stylesheetPlacement' of 'separate-file'",
    ],
    [
      {
        ...validConfiguration,
        stylingLayer: { name: "kit", order: ["kit"], owned: "kit" },
      },
      "'stylingLayer.owned' must name a layer of its own",
    ],
    [
      {
        ...validConfiguration,
        stylingLayer: { name: "kit", owned: "kit.owned" },
      },
      "'stylingLayer.owned' requires 'stylingLayer.order', listing 'kit.owned' after 'kit'",
    ],
    [
      {
        ...validConfiguration,
        stylingLayer: {
          name: "kit",
          order: ["kit.owned", "kit"],
          owned: "kit.owned",
        },
      },
      "'stylingLayer.order' must list 'kit.owned' after 'kit'",
    ],
    [
      {
        ...validConfiguration,
        stylingLayer: { name: "kit", order: ["kit"], owned: "kit.owned" },
      },
      "'stylingLayer.order' must list 'kit.owned' after 'kit'",
    ],
    [
      {
        ...validConfiguration,
        add: { shared: [{ source: "src/lib", copy: "some" }] },
      },
      "'add.shared[0]'.copy must be one of all, reached",
    ],
    [
      {
        ...validConfiguration,
        add: { shared: [{ source: "src/lib", name: "my/lib" }] },
      },
      "'add.shared[0]'.name must be letters, digits",
    ],
    [
      {
        ...validConfiguration,
        add: {
          shared: [
            { name: "lib", source: "src/lib" },
            { name: "lib", source: "other/lib" },
          ],
        },
      },
      "'add.shared[1]' is named 'lib', as 'add.shared[0]' is",
    ],
    [
      {
        ...validConfiguration,
        add: { consumerConfiguration: "settings/kit.json" },
      },
      "'add.consumerConfiguration' must be a file name ending in .json",
    ],
    [
      { ...validConfiguration, add: { ownership: "some" } },
      "'add.ownership' must be one of partial, full",
    ],
    [
      {
        ...validConfiguration,
        stylesheetPlacement: "separate-file",
        stylesheetLink: "both",
        compiledStylesheetDirectory: "../elsewhere",
      },
      "'compiledStylesheetDirectory' must be a directory inside the kit",
    ],
    [
      {
        ...validConfiguration,
        stylesheetPlacement: "separate-file",
        stylesheetLink: "both",
        compiledStylesheetDirectory: "dist/stylesheets",
      },
      "'compiledStylesheetDirectory' has no effect unless 'stylingLanguage' is 'scss'",
    ],
    [
      {
        ...validConfiguration,
        stylingStrategy: "separate-file",
        stylingLanguage: "css",
        stylesheetLink: "both",
        compiledStylesheetDirectory: "dist/stylesheets",
      },
      "'compiledStylesheetDirectory' has no effect unless 'stylingLanguage' is 'scss'",
    ],
    [{ ...validConfiguration, stylingLayer: "" }, "stylingLayer"],
    [
      { ...validConfiguration, stylingLayer: { order: ["a"] } },
      "stylingLayer.name",
    ],
    [
      {
        ...validConfiguration,
        stylingLayer: { name: "kit", order: "kit.base" },
      },
      "stylingLayer.order",
    ],
  ])("rejects %j", (value, messagePart) => {
    const problems = validateConfiguration(value);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toContain(messagePart);
  });
});

describe("targets entries and per-target placement", () => {
  const kit = {
    name: "my-ui-kit",
    targets: ["react", "vue", "svelte", "html"],
    styling: ["bem"],
  };

  it("accepts a target's name or an entry of its settings", () => {
    expect(
      validateConfiguration({
        ...kit,
        targets: [
          "react",
          { target: "vue", stylesheetPlacement: "separate-file" },
          { target: "svelte" },
        ],
      }),
    ).toEqual([]);
  });

  it("rejects an entry that is no target's, a key it does not take, a value that is no placement, and a target listed twice", () => {
    expect(
      validateConfiguration({
        ...kit,
        targets: [
          "react",
          { target: "angular" },
          { target: "vue", stylesheetPlacement: "in-line", mode: "x" },
          { target: "react" },
          7,
        ],
      }),
    ).toEqual([
      "'targets[1].target' must be one of html, react, vue, svelte",
      "unknown key 'targets[2].mode'; a target entry takes target, stylesheetPlacement",
      "'targets[2].stylesheetPlacement' must be one of inline, in-file, separate-file",
      "'targets' lists 'react' twice",
      "'targets[4]' must be a target name or an object of the target's settings, such as { target: 'vue', stylesheetPlacement: 'in-file' }",
    ]);
    expect(
      validateConfiguration({
        ...kit,
        stylesheetPlacement: { vue: "in-file" },
      }),
    ).toEqual([
      "'stylesheetPlacement' must be one of inline, in-file, separate-file; to place one target's stylesheets, give the target an entry in 'targets', such as { target: 'vue', stylesheetPlacement: 'in-file' }",
    ]);
  });

  it("links the separate-file targets alone, and needs one for a link other than component", () => {
    // By their defaults react writes stylesheets beside its components, the
    // others keep theirs in their files and build as under 'component'.
    for (const stylesheetLink of ["none", "both"]) {
      expect(validateConfiguration({ ...kit, stylesheetLink })).toEqual([]);
    }
    expect(
      validateConfiguration({
        ...kit,
        targets: [{ target: "react", stylesheetPlacement: "in-file" }, "vue"],
        stylesheetLink: "both",
      }),
    ).toEqual([
      "'stylesheetLink' of 'both' requires 'stylesheetPlacement' of 'separate-file' on at least one target: it applies to the targets whose stylesheets sit beside their components, and the react target's is 'in-file', the vue target's is 'in-file'. Set it in 'targets': { target: 'react', stylesheetPlacement: 'separate-file' }",
    ]);
  });

  it("takes a compiled stylesheet directory when at least one target writes a stylesheet of its own", () => {
    const scss = {
      ...kit,
      targets: ["vue", "svelte"],
      stylingLanguage: "scss",
      compiledStylesheetDirectory: "dist/compiled",
    };
    expect(
      validateConfiguration({
        ...scss,
        targets: [
          { target: "vue", stylesheetPlacement: "separate-file" },
          "svelte",
        ],
      }),
    ).toEqual([]);
    expect(validateConfiguration(scss)).toEqual([
      "'compiledStylesheetDirectory' requires 'stylesheetPlacement' of 'separate-file' on at least one target: it holds compiled copies of the stylesheets the build writes beside the components, and the vue target's is 'in-file', the svelte target's is 'in-file'. Set 'stylesheetPlacement' to 'separate-file', or set it per target in 'targets': { target: 'vue', stylesheetPlacement: 'separate-file' }",
    ]);
  });

  it("checks what Tailwind's @apply output needs of each target's placement", () => {
    const apply = {
      ...kit,
      targets: ["react", "vue", "svelte"],
      styling: ["tailwind"],
      tailwind: { output: "apply" },
    };
    expect(validateConfiguration(apply)).toEqual([]);
    expect(
      validateConfiguration({
        ...apply,
        targets: [
          { target: "react", stylesheetPlacement: "in-file" },
          { target: "vue", stylesheetPlacement: "inline" },
          "svelte",
        ],
      }),
    ).toEqual([
      "'tailwind.output' of 'apply' requires a stylesheet a Tailwind build reads: the react target's is 'in-file', the vue target's is 'inline', under which the react, vue targets write none. Set it in 'targets': { target: 'react', stylesheetPlacement: 'separate-file' }, { target: 'vue', stylesheetPlacement: 'separate-file' }",
    ]);
  });

  it("checks each target's placement under CSS Modules against its own", () => {
    const modules = {
      ...kit,
      targets: ["react", "vue"],
      stylingClassScope: "module",
    };
    // Vue writes CSS Modules in its style block, React only beside it.
    expect(validateConfiguration(modules)).toEqual([]);
    expect(
      validateConfiguration({
        ...modules,
        targets: [{ target: "react", stylesheetPlacement: "in-file" }, "vue"],
      }),
    ).toEqual([
      "'stylingClassScope' of 'module' requires each target's 'stylesheetPlacement' to be one it writes CSS Modules under: the react target writes them under 'separate-file', and none under 'in-file'. Set it in 'targets': { target: 'react', stylesheetPlacement: 'separate-file' }",
    ]);
  });

  it("requires every scripted target's vanilla-extract stylesheet in a file of its own", () => {
    const vanillaExtract = {
      ...kit,
      stylingLanguage: "vanilla-extract",
    };
    // The html target is built in css, under any placement.
    expect(
      validateConfiguration({
        ...vanillaExtract,
        targets: [
          "react",
          { target: "html", stylesheetPlacement: "in-file" },
          { target: "vue", stylesheetPlacement: "separate-file" },
        ],
      }),
    ).toEqual([]);
    expect(
      validateConfiguration({
        ...vanillaExtract,
        stylesheetPlacement: "separate-file",
        targets: ["react", { target: "vue", stylesheetPlacement: "in-file" }],
      }),
    ).toEqual([
      "'stylingLanguage' of 'vanilla-extract' requires 'stylesheetPlacement' of 'separate-file' on every scripted target: each stylesheet is a module of its own, '<Name>.css.ts', beside its component, and the vue target's is 'in-file', under which none is written. Set it in 'targets': { target: 'vue', stylesheetPlacement: 'separate-file' }",
    ]);
  });
});

describe("stylesheetPlacementOf", () => {
  /** Resolves a configuration as the build reads it from its file. */
  const resolveWritten = (configuration: object) => {
    const kitDirectory = mkdtempSync(
      join(tmpdir(), "scaffold-ui-kit-placement-"),
    );
    try {
      writeFileSync(
        join(kitDirectory, configurationFileName),
        JSON.stringify(configuration),
      );
      return resolveKitConfiguration(kitDirectory);
    } finally {
      rmSync(kitDirectory, { recursive: true, force: true });
    }
  };

  it("places a target by its entry, then the styling's or kit's key, then its default", () => {
    // Defaults: react and html beside their components, vue and svelte in
    // their files.
    expect(
      targetNames.map((target) => stylesheetPlacementOf({}, target)),
    ).toEqual(["separate-file", "separate-file", "in-file", "in-file"]);
    expect(
      stylesheetPlacementOf({ stylesheetPlacement: "inline" }, "react"),
    ).toBe("inline");
    expect(
      stylesheetPlacementOf(
        {
          stylesheetPlacement: "inline",
          targetSettings: { react: { stylesheetPlacement: "in-file" } },
        },
        "react",
      ),
    ).toBe("in-file");
  });

  it("never reads target settings from the file, even where an unknown key is only a warning", () => {
    const kitDirectory = mkdtempSync(
      join(tmpdir(), "scaffold-ui-kit-placement-"),
    );
    try {
      writeFileSync(
        join(kitDirectory, "scaffold-ui-kit.config.json"),
        JSON.stringify({
          name: "kit",
          targets: ["react"],
          targetSettings: { react: { stylesheetPlacement: "inline" } },
        }),
      );
      const { configuration, warnings } = resolveKitConfiguration(kitDirectory);
      expect(configuration.targetSettings).toBeUndefined();
      expect(stylesheetPlacementOf(configuration, "react")).toBe(
        "separate-file",
      );
      expect(warnings.some((line) => line.includes("'targetSettings'"))).toBe(
        true,
      );
    } finally {
      rmSync(kitDirectory, { recursive: true, force: true });
    }
  });

  it("resolves a styling's placement between a target's entry and the kit's key", () => {
    const { configuration } = resolveWritten({
      name: "kit",
      targets: [
        { target: "vue", stylesheetPlacement: "separate-file" },
        "react",
        "svelte",
      ],
      stylesheetPlacement: "inline",
      stylings: {
        semantic: { styling: ["bem"], stylesheetPlacement: "in-file" },
        utility: { styling: ["bem"] },
      },
    });
    expect(configuration.targets).toEqual(["vue", "react", "svelte"]);
    const semantic = configuration.stylings!.semantic;
    const utility = configuration.stylings!.utility;
    const placed = (styling: object) =>
      (["vue", "react", "svelte"] as const).map((target) =>
        stylesheetPlacementOf(
          { ...styling, targetSettings: configuration.targetSettings },
          target,
        ),
      );
    // The entry, then the styling's own key, then the kit's.
    expect(placed(semantic)).toEqual(["separate-file", "in-file", "in-file"]);
    expect(placed(utility)).toEqual(["separate-file", "inline", "inline"]);
  });
});

describe("loadConfiguration", () => {
  let directory: string;

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("loads a valid configuration file", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-configuration-"));
    writeFileSync(
      join(directory, configurationFileName),
      JSON.stringify(validConfiguration),
    );
    expect(loadConfiguration(directory)).toEqual(validConfiguration);
  });

  it("reads a configuration without styling as applying none", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-configuration-"));
    const { styling: _styling, ...withoutStyling } = validConfiguration;
    writeFileSync(
      join(directory, configurationFileName),
      JSON.stringify(withoutStyling),
    );
    expect(loadConfiguration(directory)).toEqual({
      ...withoutStyling,
      styling: [],
    });
  });

  it("reports a missing configuration file", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-configuration-"));
    expect(() => loadConfiguration(directory)).toThrow(configurationFileName);
  });

  it("reports malformed JSON", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-configuration-"));
    writeFileSync(join(directory, configurationFileName), "{not json");
    expect(() => loadConfiguration(directory)).toThrow("not valid JSON");
  });

  it("refuses a configuration with an unknown key", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-configuration-"));
    writeFileSync(
      join(directory, configurationFileName),
      JSON.stringify({ ...validConfiguration, svelteModes: ["runes"] }),
    );
    expect(() => loadConfiguration(directory)).toThrow(
      /is invalid:\n {2}- unknown key 'svelteModes'; the configuration takes name, /,
    );
  });

  it("reports every validation problem", () => {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-configuration-"));
    writeFileSync(
      join(directory, configurationFileName),
      JSON.stringify({ targets: ["angular"] }),
    );
    expect(() => loadConfiguration(directory)).toThrow(/name.*\n.*angular/s);
  });
});

describe("resolveKitConfiguration", () => {
  let directory: string;

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  /** A kit root holding each file, by its path relative to the root. */
  function kitWith(files: Record<string, string>): string {
    directory = mkdtempSync(join(tmpdir(), "scaffold-ui-kit-resolve-"));
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(directory, path, ".."), { recursive: true });
      writeFileSync(join(directory, path), content);
    }
    return directory;
  }

  const configurationModule = join(__dirname, "../src/configuration.ts");

  it("loads scaffold-ui-kit.ts, whose default export is defineKit", () => {
    const kit = kitWith({
      "scaffold-ui-kit.ts": `import { defineKit } from ${JSON.stringify(configurationModule)};\nexport default defineKit(${JSON.stringify(validConfiguration)});\n`,
    });
    const resolved = resolveKitConfiguration(kit);
    expect(resolved.configuration).toEqual(validConfiguration);
    expect(resolved.file).toEqual({
      path: join(kit, "scaffold-ui-kit.ts"),
      name: "scaffold-ui-kit.ts",
      legacy: false,
    });
    expect(resolved.warnings).toEqual([]);
  });

  it("keeps a function in a scaffold-ui-kit.ts configuration, for the tool that reads it", () => {
    const kit = kitWith({
      "scaffold-ui-kit.ts": `export default { ...${JSON.stringify(validConfiguration)}, preview: { labels: { generatedScenario: (prop: string) => prop.toUpperCase() } } };\n`,
    });
    const preview = resolveKitConfiguration(kit).configuration.preview as {
      labels: { generatedScenario: (prop: string) => string };
    };
    expect(preview.labels.generatedScenario("tone")).toBe("TONE");
  });

  it("reads an edited scaffold-ui-kit.ts afresh", () => {
    const kit = kitWith({
      "scaffold-ui-kit.ts": `export default ${JSON.stringify(validConfiguration)};\n`,
    });
    expect(loadConfiguration(kit).name).toBe("my-ui-kit");
    writeFileSync(
      join(kit, "scaffold-ui-kit.ts"),
      `export default ${JSON.stringify({ ...validConfiguration, name: "renamed" })};\n`,
    );
    expect(loadConfiguration(kit).name).toBe("renamed");
  });

  it("reports a module with no default export as having none, naming what it exports", () => {
    const kit = kitWith({
      "scaffold-ui-kit.ts": `export const kit = ${JSON.stringify(validConfiguration)};\n`,
    });
    expect(() => loadConfiguration(kit)).toThrow(
      "scaffold-ui-kit.ts has no default export (it exports 'kit'); it must default-export the kit configuration: export default defineKit({ ... })",
    );
    const empty = kitWith({ "scaffold-ui-kit.ts": "export {};\n" });
    expect(() => loadConfiguration(empty)).toThrow(
      "scaffold-ui-kit.ts has no default export; it must default-export",
    );
  });

  it("reads a CommonJS module's exports as its configuration", () => {
    const kit = kitWith({
      "kit.config.cjs": `module.exports = ${JSON.stringify(validConfiguration)};\n`,
    });
    expect(
      resolveKitConfiguration(kit, {
        configuration: "kit.config.cjs",
        workingDirectory: kit,
      }).configuration.name,
    ).toBe("my-ui-kit");
  });

  it("refuses two configuration files in the kit root", () => {
    const kit = kitWith({
      "scaffold-ui-kit.ts": "export default {};\n",
      "scaffold-ui-kit.json": "{}",
    });
    expect(() => findConfigurationFile(kit)).toThrow(
      "has scaffold-ui-kit.ts and scaffold-ui-kit.json; keep one kit configuration",
    );
  });

  it("follows the package.json pointer before the root", () => {
    const kit = kitWith({
      "package.json": JSON.stringify({
        name: "my-ui-kit",
        "scaffold-ui-kit": { configuration: "configuration/kit.json" },
      }),
      "configuration/kit.json": JSON.stringify({
        ...validConfiguration,
        name: "pointed-at",
      }),
      "scaffold-ui-kit.json": JSON.stringify(validConfiguration),
    });
    const resolved = resolveKitConfiguration(kit);
    expect(resolved.configuration.name).toBe("pointed-at");
    expect(resolved.file.name).toBe("configuration/kit.json");
  });

  it("ignores a package.json scaffold-ui-kit section without configuration", () => {
    const kit = kitWith({
      "package.json": JSON.stringify({ "scaffold-ui-kit": { future: true } }),
      "scaffold-ui-kit.json": JSON.stringify(validConfiguration),
    });
    expect(findConfigurationFile(kit).name).toBe("scaffold-ui-kit.json");
  });

  it("reports a package.json pointer to nothing, or of the wrong shape", () => {
    const kit = kitWith({
      "package.json": JSON.stringify({
        "scaffold-ui-kit": { configuration: "missing.ts" },
      }),
    });
    expect(() => findConfigurationFile(kit)).toThrow(
      /package\.json "scaffold-ui-kit\.configuration" names .*missing\.ts, which does not exist/,
    );
    writeFileSync(
      join(kit, "package.json"),
      JSON.stringify({ "scaffold-ui-kit": { configuration: 3 } }),
    );
    expect(() => findConfigurationFile(kit)).toThrow(
      'package.json "scaffold-ui-kit.configuration" must be a path',
    );
  });

  it("takes --configuration, relative to the working directory, over the pointer and the root", () => {
    const kit = kitWith({
      "package.json": JSON.stringify({
        "scaffold-ui-kit": { configuration: "scaffold-ui-kit.json" },
      }),
      "scaffold-ui-kit.json": JSON.stringify(validConfiguration),
      "other/kit.json": JSON.stringify({
        ...validConfiguration,
        name: "given",
      }),
    });
    expect(
      loadConfiguration(kit, {
        configuration: "kit.json",
        workingDirectory: join(kit, "other"),
      }).name,
    ).toBe("given");
    expect(() =>
      findConfigurationFile(kit, {
        configuration: join(kit, "other/kit.yaml"),
      }),
    ).toThrow(/--configuration names .*kit\.yaml, which does not exist/);
  });

  it("reads scaffold-ui-kit.config.json under its old name with one warning", () => {
    const kit = kitWith({
      "scaffold-ui-kit.config.json": JSON.stringify(validConfiguration),
    });
    const resolved = resolveKitConfiguration(kit);
    expect(resolved.configuration).toEqual(validConfiguration);
    expect(resolved.file.legacy).toBe(true);
    expect(resolved.warnings).toEqual([
      "scaffold-ui-kit.config.json: warning: the kit configuration is read under its old name, which stops being read in 3.0.0; rename it to scaffold-ui-kit.json, or write it as scaffold-ui-kit.ts with defineKit",
    ]);
  });

  it("warns of an unknown top-level key under the old name, as 2.2.1 let it pass, and fails on it under a new name", () => {
    const configuration = JSON.stringify({
      ...validConfiguration,
      comment: "kept by 2.2.1",
      $schema: "s.json",
    });
    const old = resolveKitConfiguration(
      kitWith({ "scaffold-ui-kit.config.json": configuration }),
    );
    expect(old.warnings).toEqual([
      expect.stringContaining("read under its old name"),
      "scaffold-ui-kit.config.json: warning: unknown key 'comment'; the configuration takes name, targets, packages, styling, bem, suit, naming, tailwind, svelte, stylesheetPlacement, stylesheetLink, compiledStylesheetDirectory, stylingLayer, baseStylesheet, stylingLanguage, stylingNesting, stylingClassScope, stylings, defaultStyling, stylesheetStyling, loadPaths, add, parts, preview; it is ignored here, and an error under scaffold-ui-kit.ts or scaffold-ui-kit.json",
    ]);
    rmSync(directory, { recursive: true, force: true });
    expect(() =>
      resolveKitConfiguration(
        kitWith({ "scaffold-ui-kit.json": configuration }),
      ),
    ).toThrow("unknown key 'comment'");
  });

  it("reads a configuration in a sibling directory afresh, recording it and what it imports there", () => {
    const kit = kitWith({
      "kit/package.json": JSON.stringify({ name: "kit" }),
      "shared/targets.ts": "export const targets = ['react'];\n",
      "shared/kit.ts": `import { targets } from './targets';\nexport default { name: 'kit', targets, styling: [] };\n`,
    });
    const root = join(kit, "kit");
    const options = { configuration: join(kit, "shared/kit.ts") };
    const first = resolveKitConfiguration(root, options);
    expect(first.configuration.targets).toEqual(["react"]);
    expect(first.modules.map((module) => realpathSync(module)).sort()).toEqual(
      [join(kit, "shared/kit.ts"), join(kit, "shared/targets.ts")]
        .map((module) => realpathSync(module))
        .sort(),
    );
    writeFileSync(
      join(kit, "shared/targets.ts"),
      "export const targets = ['vue'];\n",
    );
    expect(
      resolveKitConfiguration(root, options).configuration.targets,
    ).toEqual(["vue"]);
  });

  it("reads a module outside the kit root that the configuration imports afresh, through a link as in a workspace", () => {
    const kit = kitWith({
      "tokens/index.ts": "export const name = 'first';\n",
      "kit/scaffold-ui-kit.ts": `import { name } from 'tokens';\nexport default { name, targets: ['react'] };\n`,
    });
    const root = join(kit, "kit");
    mkdirSync(join(root, "node_modules"));
    // A workspace package, linked into the kit as pnpm links one.
    symlinkSync(join(kit, "tokens"), join(root, "node_modules/tokens"));
    writeFileSync(
      join(kit, "tokens/package.json"),
      JSON.stringify({ name: "tokens", main: "index.ts" }),
    );
    const first = resolveKitConfiguration(root);
    expect(first.configuration.name).toBe("first");
    expect(first.modules.map((module) => realpathSync(module))).toContain(
      realpathSync(join(kit, "tokens/index.ts")),
    );
    writeFileSync(
      join(kit, "tokens/index.ts"),
      "export const name = 'second';\n",
    );
    expect(resolveKitConfiguration(root).configuration.name).toBe("second");
  });

  it("records the kit's modules a scaffold-ui-kit.ts loads, and reloads them when they change", () => {
    const kit = kitWith({
      "helpers/name.ts": "export const name = 'first';\n",
      "scaffold-ui-kit.ts": `import { name } from './helpers/name';\nexport default { name, targets: ['react'] };\n`,
    });
    const first = resolveKitConfiguration(kit);
    expect(first.configuration.name).toBe("first");
    // Each as it resolves, which a watcher reports a change by.
    expect(first.modules.map((module) => realpathSync(module)).sort()).toEqual(
      [join(kit, "helpers/name.ts"), join(kit, "scaffold-ui-kit.ts")]
        .map((module) => realpathSync(module))
        .sort(),
    );
    writeFileSync(
      join(kit, "helpers/name.ts"),
      "export const name = 'second';\n",
    );
    expect(resolveKitConfiguration(kit).configuration.name).toBe("second");
  });

  it("reads each deprecated key into its current form, warning once per key, and leaves the old key out", () => {
    const kit = kitWith({
      "scaffold-ui-kit.json": JSON.stringify({
        ...validConfiguration,
        targets: ["react", "svelte"],
        styling: ["bem", "tailwind"],
        stylingStrategy: "separate-file",
        bemMode: "runtime",
        bemImportSource: "@scope/bem",
        bem: { elementSeparator: "-" },
        tailwindOutput: "styles",
        tailwindDarkSelector: ".dark",
        tailwindConvertStyles: true,
        svelteMode: "runes",
      }),
    });
    const resolved = resolveKitConfiguration(kit);
    expect(resolved.configuration).toEqual({
      ...validConfiguration,
      targets: ["react", "svelte"],
      styling: ["bem", "tailwind"],
      stylesheetPlacement: "separate-file",
      bem: {
        elementSeparator: "-",
        mode: "runtime",
        importSource: "@scope/bem",
      },
      tailwind: {
        output: "styles",
        darkSelector: ".dark",
        convertStyles: true,
      },
      svelte: { mode: "runes" },
    });
    expect(resolved.warnings).toEqual([
      "scaffold-ui-kit.json: warning: 'stylingStrategy' is deprecated, is read as 'stylesheetPlacement' and will be removed in 3.0.0; rename the key",
      "scaffold-ui-kit.json: warning: 'bemMode' is deprecated, is read as 'bem.mode' and will be removed in 3.0.0; move it into the 'bem' block",
      "scaffold-ui-kit.json: warning: 'bemImportSource' is deprecated, is read as 'bem.importSource' and will be removed in 3.0.0; move it into the 'bem' block",
      "scaffold-ui-kit.json: warning: 'tailwindOutput' is deprecated, is read as 'tailwind.output' and will be removed in 3.0.0; move it into the 'tailwind' block",
      "scaffold-ui-kit.json: warning: 'tailwindDarkSelector' is deprecated, is read as 'tailwind.darkSelector' and will be removed in 3.0.0; move it into the 'tailwind' block",
      "scaffold-ui-kit.json: warning: 'tailwindConvertStyles' is deprecated, is read as 'tailwind.convertStyles' and will be removed in 3.0.0; move it into the 'tailwind' block",
      "scaffold-ui-kit.json: warning: 'svelteMode' is deprecated, is read as 'svelte.mode' and will be removed in 3.0.0; move it into the 'svelte' block",
    ]);
  });

  it("reads a configuration in its current form with no warning", () => {
    const kit = kitWith({
      "scaffold-ui-kit.json": JSON.stringify({
        ...validConfiguration,
        stylesheetPlacement: "separate-file",
        bem: { mode: "runtime" },
      }),
    });
    const resolved = resolveKitConfiguration(kit);
    expect(resolved.warnings).toEqual([]);
    expect(resolved.configuration.bem).toEqual({ mode: "runtime" });
    expect(resolved.configuration.stylesheetPlacement).toBe("separate-file");
  });

  it("records no modules for JSON", () => {
    const kit = kitWith({
      "scaffold-ui-kit.json": JSON.stringify(validConfiguration),
    });
    expect(resolveKitConfiguration(kit).modules).toEqual([]);
  });

  it("refuses the old name beside a new one", () => {
    const kit = kitWith({
      "scaffold-ui-kit.config.json": JSON.stringify(validConfiguration),
      "scaffold-ui-kit.json": JSON.stringify(validConfiguration),
    });
    expect(() => findConfigurationFile(kit)).toThrow(
      "has scaffold-ui-kit.json and scaffold-ui-kit.config.json; keep one kit configuration",
    );
  });

  it("names the files it looked for when there is none", () => {
    const kit = kitWith({});
    expect(() => findConfigurationFile(kit)).toThrow(
      /No scaffold-ui-kit\.ts or scaffold-ui-kit\.json found/,
    );
  });

  it("gives defineKit its configuration back unchanged", () => {
    const configuration = {
      name: "kit",
      targets: ["react" as const],
      styling: [],
    };
    expect(defineKit(configuration)).toBe(configuration);
  });
});
