import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";

import { lessSourceCompilers } from "@js-template-engine/extension-less";
import { sassSourceCompilers } from "@js-template-engine/extension-sass";
import {
  importedFiles,
  importHtmlFile,
  summarizeReport,
  templateFileStem,
  type ConventionOption,
  type StylesMode,
} from "@js-template-engine/html-importer";
import { StylesheetError } from "@js-template-engine/stylesheet-loader";
import { Option, type Command } from "commander";

import { kitSassImporters } from "../package-importer";
import {
  resolveKitConfiguration,
  type ConfigurationLookupOptions,
  type KitConfiguration,
} from "../configuration";

/** Where `--styles` keeps the styles an import reads. */
export const importStyles = ["sibling", "inline"] as const;

/** The extensions a component template's file can have. */
const TEMPLATE_EXTENSIONS = [".ts", ".json", ".js", ".mjs", ".cjs"];

/** The `import` command's parsed options. */
export interface ImportCommandOptions extends ConfigurationLookupOptions {
  /** The component's stylesheet: a CSS, SCSS, Sass or Less file. */
  stylesheet?: string;
  /** The component's name; defaults to the HTML file's name in PascalCase. */
  name?: string;
  /** Where the styles are kept; defaults to `'sibling'`. */
  styles?: StylesMode;
  /** A selector naming the one element to import. */
  select?: string;
  /** Whether the report is also written beside the template. */
  report?: boolean;
  /** Whether an existing template and stylesheet are overwritten. */
  force?: boolean;
  /**
   * Whether the input is read as the engine's own html output, its
   * comments and placeholders as the nodes they stand for.
   */
  engineAnnotations?: boolean;
}

/**
 * The naming convention a kit's classes are read with: the first of its
 * styling extensions that is a naming convention, built as the kit builds
 * it, with the convention's block of the configuration and the kit's
 * `naming` block. A kit without one keeps every class as written.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @returns The convention with its options, or `'none'`.
 * @example
 * ```ts
 * kitConventionOf({ name: 'kit', targets: ['react'], styling: ['bem'], naming: { namespace: 'mk' } });
 * // { convention: 'bem', options: { namespace: 'mk' } }
 * ```
 */
export function kitConventionOf(
  configuration: KitConfiguration,
): ConventionOption | "none" {
  for (const name of configuration.styling) {
    if (name === "bem") {
      return {
        convention: "bem",
        options: { ...configuration.bem, ...configuration.naming },
      };
    }
    if (name === "suit") {
      return {
        convention: "suit",
        options: { ...configuration.suit, ...configuration.naming },
      };
    }
  }
  return "none";
}

/**
 * Imports a static HTML file into a kit as a component template for a
 * person to finish: `src/components/<name>.ts`, with the stylesheet beside
 * it as `<name>.styles.css` unless `--styles inline` writes the rules into
 * the template. The classes are read with the kit's own naming convention
 * and its options, so the template builds back to the HTML's classes. What
 * was guessed and what is left for a person is printed, and written beside
 * the template with `--report`.
 *
 * An existing template of the component, or a stylesheet beside it, is not
 * overwritten without `--force`. The command exits non-zero when the HTML
 * cannot be imported or a file would be overwritten.
 *
 * @param source - The HTML file.
 * @param options - The parsed command options.
 * @param kitDirectory - The kit root directory; defaults to the working
 *   directory.
 */
export async function importCommand(
  source: string,
  options: ImportCommandOptions,
  kitDirectory: string = process.cwd(),
): Promise<void> {
  try {
    const { configuration, warnings } = resolveKitConfiguration(kitDirectory, {
      configuration: options.configuration,
    });
    for (const warning of warnings) {
      console.error(warning);
    }
    const componentsDirectory = join(kitDirectory, "src", "components");
    if (!existsSync(componentsDirectory)) {
      throw new Error(
        `No src/components directory found in '${kitDirectory}'. Run this command in a kit created by scaffold-ui-kit.`,
      );
    }
    const filePath = resolve(source);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new Error(`No HTML file found at '${source}'`);
    }
    const convention = kitConventionOf(configuration);
    const result = await importHtmlFile(filePath, {
      name: options.name,
      select: options.select,
      styles: options.styles,
      convention,
      engineAnnotations: options.engineAnnotations,
      // The import's own check builds as the kit does: in its layer.
      layer:
        configuration.stylingLayer === undefined
          ? undefined
          : typeof configuration.stylingLayer === "string"
            ? { name: configuration.stylingLayer }
            : {
                name: configuration.stylingLayer.name,
                order: configuration.stylingLayer.order,
              },
      stylesheetPath:
        options.stylesheet === undefined
          ? undefined
          : resolve(options.stylesheet),
      loadPaths: (configuration.loadPaths ?? []).map((path) =>
        resolve(kitDirectory, path),
      ),
      // The kit's own `pkg:` URLs resolve as they do in its build.
      compilers: {
        ...sassSourceCompilers({ importers: kitSassImporters(kitDirectory) }),
        ...lessSourceCompilers(),
      },
    });
    const stem = templateFileStem(result.name);
    const files = importedFiles(
      result,
      join(componentsDirectory, `${stem}.ts`),
      { report: options.report },
    );
    const existing = [
      ...TEMPLATE_EXTENSIONS.map((extension) =>
        join(componentsDirectory, `${stem}${extension}`),
      ),
      ...files
        .filter((file) => file.kind !== "template")
        .map((file) => file.path),
    ].filter((path) => existsSync(path));
    const others = existing.filter(
      (path) =>
        extname(path) !== ".ts" && TEMPLATE_EXTENSIONS.includes(extname(path)),
    );
    if (others.length > 0) {
      throw new Error(
        `The kit already has a template of ${result.name}, src/components/${basename(others[0])}; remove it, or import under another --name`,
      );
    }
    if (existing.length > 0 && options.force !== true) {
      throw new Error(
        `${existing.map((path) => relative(kitDirectory, path)).join(" and ")} already ${existing.length === 1 ? "exists" : "exist"}; pass --force to overwrite, or import under another --name`,
      );
    }
    for (const file of files) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content);
      console.log(`wrote ${relative(kitDirectory, file.path)}`);
    }
    if (convention === "none") {
      console.log(
        `${result.name}: the kit applies no naming convention, so every class is kept as written`,
      );
    }
    for (const line of summarizeReport(result.report)) {
      console.log(line);
    }
  } catch (error) {
    for (const line of error instanceof StylesheetError
      ? error.errors
      : [error instanceof Error ? error.message : String(error)]) {
      console.error(`error: ${line}`);
    }
    // A kit resolves a stylesheet's imports as its build does, wherever
    // the stylesheet lies.
    if (
      error instanceof StylesheetError &&
      options.stylesheet !== undefined &&
      relative(kitDirectory, resolve(options.stylesheet)).startsWith("..")
    ) {
      console.error(
        `error: the stylesheet lies outside the kit, and its imports are resolved against the kit: 'pkg:' URLs through the package.json of ${kitDirectory}, and other imports beside the stylesheet and in the kit's loadPaths. Copy what it imports into the kit, or compile the stylesheet to CSS first`,
      );
    }
    process.exitCode = 1;
  }
}

/**
 * Adds the `import` command to the program.
 *
 * @param program - The `scaffold-ui-kit` program.
 */
export function registerImportCommand(program: Command): void {
  program
    .command("import")
    .description(
      "Write a component template into src/components/ from a static HTML file and its stylesheet, for a person to finish",
    )
    .argument(
      "<source>",
      "HTML file: a fragment, or a document whose body is read",
    )
    .option(
      "--stylesheet <path>",
      "a CSS, SCSS, Sass or Less stylesheet holding the component's styles; omitted, the HTML's own style elements are read",
    )
    .option(
      "--name <name>",
      "component name; defaults to the source filename in PascalCase",
    )
    .addOption(
      new Option(
        "--styles <mode>",
        "where the styles are kept: a stylesheet beside the template, <name>.styles.css, or style objects in the template (default 'sibling')",
      ).choices([...importStyles]),
    )
    .option(
      "--select <selector>",
      "selector naming the one element to import, for HTML that holds more than the component",
    )
    .option(
      "--report",
      "also write the report beside the template, as <name>.import.md",
    )
    .option("--force", "overwrite an existing template and its stylesheet")
    .option(
      "--engine-annotations",
      "read the input as the engine's own html output: its marker comments and {{ expression }} placeholders become the nodes and expressions they stand for, each listed in the report; without it every comment stays a comment and every brace stays text",
    )
    .option(
      "--configuration <path>",
      "the kit configuration file (default: the one the kit's package.json names, else scaffold-ui-kit.ts or scaffold-ui-kit.json in the kit root)",
    )
    .action((source: string, options: ImportCommandOptions) =>
      importCommand(source, options),
    );
}
