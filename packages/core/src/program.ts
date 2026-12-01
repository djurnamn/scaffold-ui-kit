import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Command, InvalidArgumentError, Option } from "commander";

import { buildCommand } from "./commands/build";
import { registerImportCommand } from "./commands/import";
import { initializeCommand } from "./commands/initialize";
import {
  stylingNames,
  targetNames,
  type StylingName,
  type TargetName,
} from "./configuration";

/**
 * Parses the `--targets` value: a comma-separated list of target names.
 *
 * @param value - The raw flag value, e.g. `'react,vue'`.
 * @returns The target names.
 */
export function parseTargetList(value: string): TargetName[] {
  const names = splitList(value);
  if (names.length === 0) {
    throw new InvalidArgumentError(
      `Name at least one target. Allowed choices are ${targetNames.join(", ")}.`,
    );
  }
  for (const name of names) {
    if (!(targetNames as readonly string[]).includes(name)) {
      throw new InvalidArgumentError(
        `Unknown target '${name}'. Allowed choices are ${targetNames.join(", ")}.`,
      );
    }
  }
  return names as TargetName[];
}

/**
 * Parses the `--styling` value: a comma-separated list of styling
 * extension names, kept in the order given, or `none` for no styling.
 *
 * @param value - The raw flag value, e.g. `'bem,tailwind'` or `'none'`.
 * @returns The styling extension names.
 */
export function parseStylingList(value: string): StylingName[] {
  if (value.trim() === "none") {
    return [];
  }
  const names = splitList(value);
  for (const name of names) {
    if (!(stylingNames as readonly string[]).includes(name)) {
      throw new InvalidArgumentError(
        `Unknown styling extension '${name}'. Allowed choices are ${stylingNames.join(", ")}, or none.`,
      );
    }
  }
  return names as StylingName[];
}

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/**
 * Creates the `scaffold-ui-kit` command-line program.
 *
 * @returns The configured program; call `parseAsync` to run it.
 */
export function createProgram(): Command {
  const { version } = JSON.parse(
    readFileSync(join(__dirname, "..", "package.json"), "utf8"),
  ) as { version: string };

  const program = new Command();
  program
    .name("scaffold-ui-kit")
    .description(
      "Scaffold UI kits that define components once as data and build them for React, Vue, Svelte, and HTML",
    )
    .version(version);

  program
    .command("initialize", { isDefault: true })
    .alias("init")
    .description("Scaffold a new kit project (init is a deprecated alias)")
    .argument(
      "[project-name]",
      "the kit package name (lowercase, npm-compatible)",
    )
    .option(
      "--targets <names>",
      `comma-separated targets (${targetNames.join(", ")})`,
      parseTargetList,
    )
    .option(
      "--styling <names>",
      `the styling extensions the new kit applies, comma-separated and in order (${stylingNames.join(", ")}), or none; a kit names the stylings it delivers in its configuration`,
      parseStylingList,
    )
    .addOption(
      new Option(
        "--styling-class-scope <scope>",
        "whether the stylesheets define global class names or are CSS Modules, each linked by its own component and copied with it",
      )
        .choices(["global", "module"])
        .default("global"),
    )
    .option("--examples", "include the example components (button, card)")
    .option("--no-examples", "skip the example components")
    .option(
      "--preview",
      "set up the preview (@scaffold-ui-kit/preview with its charcell shell)",
    )
    .option("--no-preview", "skip the preview")
    .option(
      "--configuration <path>",
      "where the kit configuration is written, relative to the kit root: a .ts, .mts, .cts, .js, .mjs or .cjs module (default scaffold-ui-kit.ts), or a .json file",
    )
    .option(
      "-d, --directory <path>",
      "directory the kit is created inside",
      process.cwd(),
    )
    .action(initializeCommand);

  program
    .command("build")
    .description(
      "Render every template in src/components/ into dist/<target>/ for the kit's configured targets",
    )
    .option(
      "--configuration <path>",
      "the kit configuration file (default: the one the kit's package.json names, else scaffold-ui-kit.ts or scaffold-ui-kit.json in the kit root)",
    )
    .action((options: { configuration?: string }) =>
      buildCommand(process.cwd(), options),
    );

  registerImportCommand(program);

  return program;
}
