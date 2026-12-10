import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import type { KitConfiguration } from "./configuration";
import { classScopeOf } from "./extensions";
import { extensionBlocksOf } from "./kit-manifest";

/**
 * The module a kit build writes into each scripted target's directory under
 * a styling with a naming convention: a configured `use-bem` or `use-suit`
 * instance, exported as `naming`, which a hand-written driver imports as
 * `./naming` to spell the classes the build gives a component's parts,
 * modifiers and states.
 */
export const NAMING_MODULE_FILE = "naming.ts";

/** The name the module is imported by, from the target's directory. */
const NAMING_MODULE_NAME = "naming";

/** The module extensions a file named as the naming module may carry. */
const moduleExtensions = [
  ".ts",
  ".tsx",
  ".d.ts",
  ".mts",
  ".js",
  ".jsx",
  ".mjs",
  ".vue",
  ".svelte",
];

/**
 * Why a build writes no naming module: the styling has no naming
 * convention, or its classes are scoped to their stylesheet, so no
 * convention spells them.
 */
export type NamingModuleAbsence =
  | { reason: "no-convention" }
  | { reason: "scoped"; scope: string };

/**
 * The naming module a build writes for a configuration: its content and the
 * package it imports, or why it writes none.
 */
export type NamingModule =
  | { content: string; packageName: "use-bem" | "use-suit" }
  | { content?: undefined; absence: NamingModuleAbsence };

/**
 * The naming module of a kit configuration, or one styling's: under `bem`
 * or `suit` with global classes, a module exporting `naming`, the
 * convention's `createBem` or `createSuit` configured with the options the
 * kit manifest records (the separators, the state form, the casing and the
 * namespace). `naming('ScrollArea')` then returns the component's class
 * name generator, which writes the same classes the build gives the
 * component. A configuration that names both conventions takes the one
 * `styling` lists first.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @returns The module's content and the package it imports, or why the
 *   build writes none.
 *
 * @example
 * namingModuleOf({ name: 'kit', targets: ['react'], styling: ['suit'] })
 *   .content; // "import { createSuitNaming } from 'use-suit'; ..."
 */
export function namingModuleOf(configuration: KitConfiguration): NamingModule {
  const convention = configuration.styling.find(
    (name): name is "bem" | "suit" => name === "bem" || name === "suit",
  );
  if (convention === undefined) {
    return { absence: { reason: "no-convention" } };
  }
  const scope = classScopeOf(configuration);
  if (scope !== undefined) {
    return { absence: { reason: "scoped", scope: scope.name } };
  }
  const blocks = extensionBlocksOf(configuration, configuration.targets);
  const namespace =
    blocks.naming?.namespace === undefined
      ? {}
      : { namespace: blocks.naming.namespace };
  if (convention === "bem") {
    const bem = blocks.bem!;
    const options = {
      elementSeparator: bem.elementSeparator,
      modifierSeparator: bem.modifierSeparator,
      state: bem.state,
      ...(bem.statePrefix === undefined
        ? {}
        : { statePrefix: bem.statePrefix }),
      casing: bem.casing,
      ...namespace,
    };
    return {
      content: moduleSource("use-bem", "createBemNaming", "createBem", options),
      packageName: "use-bem",
    };
  }
  const options = { casing: blocks.suit!.casing, ...namespace };
  return {
    packageName: "use-suit",
    content: moduleSource(
      "use-suit",
      "createSuitNaming",
      "createSuit",
      options,
    ),
  };
}

/** The naming module's source. */
function moduleSource(
  packageName: string,
  factory: string,
  creator: string,
  options: Record<string, unknown>,
): string {
  return [
    `import { ${factory} } from '${packageName}';`,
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
    `export const naming = ${factory}(${literalOf(options, "")}).${creator};`,
    "",
  ].join("\n");
}

/** A JSON-like value written as a TypeScript literal, strings single-quoted. */
function literalOf(value: unknown, indentation: string): string {
  if (typeof value === "string") {
    return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => literalOf(item, indentation)).join(", ")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const inner = `${indentation}  `;
    const entries = Object.entries(value).map(
      ([key, item]) =>
        `${inner}${/^[A-Za-z_$][\w$]*$/.test(key) ? key : literalOf(key, "")}: ${literalOf(item, inner)},`,
    );
    return entries.length === 0
      ? "{}"
      : `{\n${entries.join("\n")}\n${indentation}}`;
  }
  return String(value);
}

/**
 * Whether a file of a target's directory is named as the naming module,
 * so that `./naming` from the directory could lead to it: a module of that
 * name, compared without regard to case, since a file system that ignores
 * case holds only one of them.
 *
 * @param relativePath - The file, relative to the target's directory, with
 *   forward slashes.
 */
export function isNamedAsNamingModule(relativePath: string): boolean {
  if (relativePath.includes("/")) return false;
  const lowered = relativePath.toLowerCase();
  return moduleExtensions.some(
    (extension) => lowered === `${NAMING_MODULE_NAME}${extension}`,
  );
}

/**
 * The specifier by which a file of a target's directory imports the naming
 * module beside the target's components, such as `./naming` or
 * `../naming.ts` from a subdirectory; `undefined` when it imports none.
 *
 * @param relativePath - The importing file, relative to the target's
 *   directory, with forward slashes.
 * @param specifiers - The specifiers the file imports.
 */
export function namingModuleImportOf(
  relativePath: string,
  specifiers: readonly string[],
): string | undefined {
  return specifiers.find((specifier) => {
    if (!/^\.\.?\//.test(specifier)) return false;
    const resolved = posix.normalize(
      posix.join(posix.dirname(relativePath), specifier.replace(/[?#].*$/, "")),
    );
    return (
      resolved === NAMING_MODULE_NAME ||
      resolved === NAMING_MODULE_FILE ||
      resolved === `${NAMING_MODULE_NAME}.js`
    );
  });
}

/**
 * The warning for a single-package kit whose `package.json` lists the
 * package the naming module imports in neither its `dependencies` nor its
 * `peerDependencies`. A consumer who copies a driver copies the module with
 * it, and the module needs the package; one listed only in
 * `devDependencies` does not reach the consumer. A kit without a
 * `package.json` gets no warning.
 *
 * @param kitDirectory - The kit's root directory.
 * @param packageName - The package the module imports, `use-bem` or
 *   `use-suit`.
 * @returns The warning, or `undefined` when the package is listed.
 * @example
 * namingModuleDependencyWarning('.', 'use-bem');
 * // "lists no 'use-bem' in its dependencies or peerDependencies, ..."
 * // when it is missing
 */
export function namingModuleDependencyWarning(
  kitDirectory: string,
  packageName: string,
): string | undefined {
  let manifest: {
    dependencies?: Record<string, unknown>;
    peerDependencies?: Record<string, unknown>;
  };
  try {
    manifest = JSON.parse(
      readFileSync(join(kitDirectory, "package.json"), "utf8"),
    );
  } catch {
    return undefined;
  }
  if (
    manifest.dependencies?.[packageName] !== undefined ||
    manifest.peerDependencies?.[packageName] !== undefined
  ) {
    return undefined;
  }
  return `lists no '${packageName}' in its dependencies or peerDependencies, and the ${NAMING_MODULE_FILE} the build writes imports it; a consumer who copies a driver or component that imports ${NAMING_MODULE_FILE} copies it too, so add '${packageName}' to dependencies or peerDependencies`;
}

/**
 * The error for a file that imports the naming module under a styling the
 * build writes none for: a hand-written driver, or a generated component
 * whose template imports it.
 *
 * @param label - The file as errors name it, such as
 *   `drivers/react/ScrollArea.tsx` or `src/components/card.ts`.
 * @param specifier - The specifier it imports the module by.
 * @param styling - The styling, as the message names it.
 * @param absence - Why the build writes no naming module.
 * @param importer - What imports it: a driver, or a component its
 *   template generates.
 */
export function namingModuleImportError(
  label: string,
  specifier: string,
  styling: string,
  absence: NamingModuleAbsence,
  importer: "driver" | "component" = "driver",
): string {
  // A template is named by its source, so the error says it is the
  // component it generates that imports the module.
  const importing =
    importer === "driver"
      ? `imports '${specifier}'`
      : `the component this template generates imports '${specifier}'`;
  if (absence.reason === "no-convention") {
    return `${label}: error: ${importing}, the naming module the build writes only under a naming convention (bem or suit), which ${styling} does not apply; under this styling the ${importer} takes its classes some other way, such as from a prop or a constant of its own`;
  }
  const scoped =
    absence.scope === "module"
      ? "CSS Modules (stylingClassScope: 'module')"
      : `${absence.scope} (stylingLanguage: '${absence.scope}')`;
  return `${label}: error: ${importing}, the naming module the build does not write under ${styling}: its classes are scoped by ${scoped}, so no naming convention spells them; read them from the stylesheet the component imports`;
}
