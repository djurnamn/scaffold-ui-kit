import { basename, extname } from "node:path";

import { namedClassesOf, normalizeTemplate } from "@js-template-engine/core";
import {
  writeStylesheetTokens,
  type StylesheetTokenTemplate,
} from "@js-template-engine/stylesheet-loader";
import type { Extension } from "@js-template-engine/types";

import type { NamingModule } from "./naming-module";

/** The languages a driver's own stylesheet is read in for naming tokens. */
const DRIVER_STYLESHEET_EXTENSIONS = [".css", ".scss", ".less"];

/** The module extensions a relative import of a generated component may name. */
const COMPONENT_IMPORT_EXTENSIONS = [
  ".tsx",
  ".ts",
  ".jsx",
  ".js",
  ".vue",
  ".svelte",
];

/**
 * The driver a file of a target's drivers is the stylesheet of: a CSS, SCSS
 * or Less file at the top of the target's drivers, named as a driver
 * module there (`Select.css` beside `Select.tsx`).
 *
 * @param relativePath - The file, relative to the target's drivers, with
 *   forward slashes.
 * @param driverNames - The names of the target's driver modules.
 * @returns The driver's name; `undefined` for a file that is no driver's
 *   stylesheet.
 *
 * @example
 * driverOfStylesheet('Select.css', new Set(['Select'])); // 'Select'
 * driverOfStylesheet('styles/Select.css', new Set(['Select'])); // undefined
 */
export function driverOfStylesheet(
  relativePath: string,
  driverNames: ReadonlySet<string>,
): string | undefined {
  if (relativePath.includes("/")) {
    return undefined;
  }
  const extension = extname(relativePath);
  if (!DRIVER_STYLESHEET_EXTENSIONS.includes(extension)) {
    return undefined;
  }
  const name = basename(relativePath, extension);
  return driverNames.has(name) ? name : undefined;
}

/**
 * The components the kit builds from templates that a driver imports: each
 * relative import from the target's directory (`./ScrollAreaVisual`,
 * `./SelectVisual.vue`) naming a template's component module.
 *
 * @param imports - The specifiers the driver imports.
 * @param componentNames - The names of the components built from templates.
 * @returns The imported components' names, each once, in import order.
 *
 * @example
 * importedComponentsOf(['./ScrollAreaVisual', 'react'], new Set(['ScrollAreaVisual']));
 * // ['ScrollAreaVisual']
 */
export function importedComponentsOf(
  imports: readonly string[],
  componentNames: ReadonlySet<string>,
): string[] {
  const found: string[] = [];
  for (const specifier of imports) {
    const match = /^\.\/([^/?#]+)$/.exec(specifier);
    if (match === null) continue;
    const extension = COMPONENT_IMPORT_EXTENSIONS.find((candidate) =>
      match[1].endsWith(candidate),
    );
    const name =
      extension === undefined ? match[1] : match[1].slice(0, -extension.length);
    if (componentNames.has(name) && !found.includes(name)) {
      found.push(name);
    }
  }
  return found;
}

/**
 * The component a template's root names: its `naming` component, else the
 * template's own; `undefined` where the build gives the root no name.
 */
function rootComponentOf(
  { template, componentName }: StylesheetTokenTemplate,
  extensions: readonly Extension[],
): string | undefined {
  return namedClassesOf(normalizeTemplate(template, componentName), [
    ...extensions,
  ])[0]?.component;
}

/** The driver a stylesheet belongs to. */
export interface StylesheetDriver {
  /** The driver's name, its module's base name. */
  name: string;
  /** The driver module as errors name it, such as `drivers/react/Select.tsx`. */
  label: string;
  /**
   * The specifiers the driver module loads: its imports, less those that
   * bring in only types and those in a comment.
   */
  imports: readonly string[];
}

/** What {@link writeDriverStylesheet} writes, or why it cannot. */
export interface WrittenDriverStylesheet {
  /** The stylesheet to write; its text as it is when it holds no token. */
  text: string;
  /** One error per problem, each naming the file; empty when it is written. */
  errors: string[];
}

/**
 * Writes a driver's own stylesheet for one styling: its naming tokens
 * (`:--part()`, `:--modifier()`, `:--state()`) as the classes the styling's
 * naming convention gives the stylesheet's owner component, read as a
 * template's stylesheet source is read, against the names the kit's
 * templates declare for that component. A stylesheet without tokens is
 * written as it is.
 *
 * The owner is the component the driver renders: the one component built
 * from a template that the driver imports (its Visual), as that template's
 * root names it; an import of types alone, or one in a comment, does not
 * count. A driver that imports none, or more than one, has its own name as
 * the owner.
 *
 * Under a styling the build writes no naming module for (no naming
 * convention, or classes scoped to their stylesheet), a token is an error
 * naming the file and the styling. Every other error names the file, the
 * styling, the owner component and how it was found.
 *
 * @param label - The file as errors name it, such as
 *   `drivers/react/Select.css`.
 * @param text - The stylesheet's text.
 * @param driver - The driver the stylesheet belongs to.
 * @param namingModule - The styling's naming module, or why it has none.
 * @param styling - The styling, as a message names it.
 * @param templates - The styling's templates, which declare the names.
 * @param extensions - The styling's extensions.
 * @returns The text to write, or the errors.
 */
export function writeDriverStylesheet(
  label: string,
  text: string,
  driver: StylesheetDriver,
  namingModule: NamingModule,
  styling: string,
  templates: readonly StylesheetTokenTemplate[],
  extensions: readonly Extension[],
): WrittenDriverStylesheet {
  const { holdsTokens } = writeStylesheetTokens(text, {
    component: driver.name,
    templates: [],
    extensions: [],
  });
  if (!holdsTokens) {
    return { text, errors: [] };
  }
  if (namingModule.content === undefined) {
    const absence = namingModule.absence;
    const reason =
      absence.reason === "no-convention"
        ? `which the build writes as classes only under a naming convention (bem or suit), and ${styling} does not apply one`
        : `and under ${styling} the classes are scoped by ${
            absence.scope === "module"
              ? "CSS Modules (stylingClassScope: 'module')"
              : `${absence.scope} (stylingLanguage: '${absence.scope}')`
          }, so no naming convention spells them`;
    return {
      text,
      errors: [
        `${label}: error: holds naming tokens, ${reason}; write the classes in the stylesheet itself, or keep the driver out of this styling`,
      ],
    };
  }

  const imported = importedComponentsOf(
    driver.imports,
    new Set(templates.map(({ componentName }) => componentName)),
  );
  let component: string;
  // How the component was found, as the errors say it.
  let found: string;
  if (imported.length === 1) {
    const template = templates.find(
      ({ componentName }) => componentName === imported[0],
    )!;
    component = rootComponentOf(template, extensions) ?? imported[0];
    found =
      component === imported[0]
        ? `the generated component ${driver.label} imports`
        : `which '${imported[0]}' names at its root, the generated component ${driver.label} imports`;
  } else {
    component = driver.name;
    const imports =
      imported.length === 0
        ? "imports no component the kit builds from a template"
        : `imports several components the kit builds from templates (${imported.map((name) => `'${name}'`).join(", ")})`;
    found = `the driver's own name, since ${driver.label} ${imports}`;
    const declared = templates.some(
      (template) => rootComponentOf(template, extensions) === component,
    );
    if (!declared) {
      return {
        text,
        errors: [
          `${label}: error: holds naming tokens, and under ${styling} ${driver.label} ${imports}, so they are written for the component the driver's own name gives, '${component}', which no template names at its root; import the one generated component whose names the tokens use, or give a template's root 'naming: { component: '${component}' }'`,
        ],
      };
    }
  }
  const written = writeStylesheetTokens(text, {
    component,
    templates,
    extensions,
  });
  return {
    text: written.text,
    errors: written.problems.map(
      (problem) =>
        `${label}: error: Under ${styling}, its naming tokens are written for the component '${component}', ${found}. ${problem}`,
    ),
  };
}
