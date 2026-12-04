import { existsSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";

import {
  normalizeTemplate,
  uncarriedStyleClassesOf,
  type NormalizedComponent,
} from "@js-template-engine/core";
import { lessSourceCompilers } from "@js-template-engine/extension-less";
import { sassSourceCompilers } from "@js-template-engine/extension-sass";
import { attachStylesheetSource } from "@js-template-engine/stylesheet-loader";
import type { Extension, Template } from "@js-template-engine/types";

import { stylingExtensionsOf, type LoadedExtensionOptions } from "./extensions";
import type { StylingDelivery } from "./stylings";
import { componentNameFromFilePath } from "./template-sources";

/** The extensions a template's sibling stylesheet is looked up under. */
export const siblingStylesheetExtensions = [".css", ".scss", ".sass", ".less"];

/**
 * Finds the stylesheet a template keeps its styles in: the file beside it
 * named `<template base name>.styles.css`, `.styles.scss`, `.styles.sass` or
 * `.styles.less`
 * (`card.styles.css` beside `card.ts`).
 *
 * @param templatePath - The template file's path.
 * @returns The stylesheet's path, or `undefined` when the template has none.
 * @throws When the template has more than one such file, since its styles
 *   have one source.
 * @example
 * ```ts
 * siblingStylesheetOf('src/components/card.ts');
 * // 'src/components/card.styles.css', when that file exists
 * ```
 */
export function siblingStylesheetOf(templatePath: string): string | undefined {
  const stem = basename(templatePath, extname(templatePath));
  const found = siblingStylesheetExtensions
    .map((extension) =>
      join(dirname(templatePath), `${stem}.styles${extension}`),
    )
    .filter((path) => existsSync(path));
  if (found.length > 1) {
    throw new Error(
      `The template has ${found.length} stylesheets beside it, ${found.map((path) => basename(path)).join(" and ")}, and its styles have one source; keep one`,
    );
  }
  return found[0];
}

/** What {@link attachSiblingStylesheet} reads beside the template. */
export interface SiblingStylesheetOptions {
  /**
   * The kit's styling extensions, which say which class each node of the
   * template gets (`stylingExtensionsOf`).
   */
  extensions: Extension[];
  /** The directories an SCSS or Less stylesheet's imports resolve against. */
  loadPaths?: string[];
  /**
   * The kit's Sass importers (`kitSassImporters`), which resolve the kit's
   * own `pkg:` URLs in an SCSS stylesheet as they do in a template's styles.
   */
  sassImporters?: readonly unknown[];
  /** Whether the kit wraps its components' rules in a cascade layer. */
  layered?: boolean;
  /**
   * The language the kit writes its stylesheets in (`stylingLanguage`).
   * Under `'scss'` an SCSS stylesheet is read as SCSS, so the SCSS the kit
   * delivers keeps its includes, functions and `@use` lines; under any
   * other it is compiled first.
   */
  stylesheetLanguage?: string;
  /**
   * The styling the kit's stylesheets are written for (`stylesheetStyling`),
   * by name, with its styling extensions, when it is not the one being
   * built: each stylesheet is read in its classes and attached in the
   * build's.
   */
  stylesheetStyling?: { name: string; extensions: Extension[] };
  /**
   * The kit's other components, by name, whose classes a stylesheet may
   * name for what a slot receives; read with `stylesheetStyling`.
   */
  otherComponents?: Readonly<Record<string, Template>>;
  /**
   * Called with each warning about the stylesheet, such as one in Sass's
   * indented syntax compiled first under `'scss'`.
   */
  onWarning?: (message: string) => void;
}

/**
 * Attaches the stylesheet beside a template to the template: each rule
 * goes to the node its selector names, by the classes the kit's styling
 * extensions give the nodes, so the template builds in every target as one
 * that carries the styles itself. A template without a sibling stylesheet
 * is returned as it is.
 *
 * @param template - The template the file defines.
 * @param templatePath - The template file's path.
 * @param options - The kit's styling extensions and load paths.
 * @returns The template carrying the stylesheet's rules.
 * @throws When the stylesheet does not compile, a rule names a class no
 *   node of the template carries, or the template already styles a node the
 *   stylesheet styles.
 * @example
 * ```ts
 * const template = await attachSiblingStylesheet(
 *   await loadTemplate(templatePath),
 *   templatePath,
 *   { extensions: stylingExtensionsOf(configuration) }
 * );
 * ```
 */
export async function attachSiblingStylesheet(
  template: Template,
  templatePath: string,
  options: SiblingStylesheetOptions,
): Promise<Template> {
  const stylesheetPath = siblingStylesheetOf(templatePath);
  if (stylesheetPath === undefined) {
    return template;
  }
  // Named relative to where the build runs, as its errors name the file.
  return attachStylesheetSource(
    template,
    relative(process.cwd(), stylesheetPath),
    {
      extensions: options.extensions,
      componentName: componentNameFromFilePath(templatePath),
      layered: options.layered,
      stylesheetLanguage: options.stylesheetLanguage,
      ...(options.onWarning === undefined
        ? {}
        : { onWarning: options.onWarning }),
      loadPaths: options.loadPaths,
      compilers: {
        ...sassSourceCompilers({ importers: options.sassImporters }),
        ...lessSourceCompilers(),
      },
      ...(options.stylesheetStyling === undefined
        ? {}
        : {
            writtenFor: options.stylesheetStyling.extensions,
            otherComponents: options.otherComponents,
          }),
    },
  );
}

/**
 * The styling a kit's stylesheets are written for, as one styling's build
 * attaches them: none for that styling itself, whose stylesheets name its
 * own classes, and for a kit with one styling.
 *
 * @param delivery - The styling being built, when the kit has several.
 * @param loaded - What its build loaded for the extensions, which the
 *   stylesheet's styling shares when it converts through the same compiler.
 * @returns The name and styling extensions, or `undefined`.
 * @example
 * ```ts
 * stylesheetStylingOf(delivery)?.name; // 'semantic', building 'suit'
 * ```
 */
export function stylesheetStylingOf(
  delivery: StylingDelivery | undefined,
  loaded: LoadedExtensionOptions = {},
): SiblingStylesheetOptions["stylesheetStyling"] {
  if (
    delivery === undefined ||
    delivery.stylesheetStyling.name === delivery.name
  ) {
    return undefined;
  }
  const { name, configuration } = delivery.stylesheetStyling;
  return { name, extensions: stylingExtensionsOf(configuration, loaded) };
}

/** The kit's other components, normalized once per set of templates. */
const normalizedComponents = new WeakMap<
  Readonly<Record<string, Template>>,
  NormalizedComponent[]
>();

function normalizedComponentsOf(
  components: Readonly<Record<string, Template>> | undefined,
): NormalizedComponent[] {
  if (components === undefined) {
    return [];
  }
  let normalized = normalizedComponents.get(components);
  if (normalized === undefined) {
    normalized = Object.entries(components).flatMap(([name, template]) => {
      try {
        return [normalizeTemplate(template, name)];
      } catch {
        return [];
      }
    });
    normalizedComponents.set(components, normalized);
  }
  return normalized;
}

/**
 * The warnings for the classes a template's styles name that a node of
 * the component, or a node of another kit component by a class naming that
 * component, carries in the styling the kit's styles are written for and
 * none carries in the one being built: a style key such as `'&.mk-alert--filled'` or
 * `'& .mk-alert__title'`, or a selector of the component's `style`, whose
 * rule matches nothing in this styling. None for the styling the styles are
 * written for itself.
 *
 * @param template - The template, its sibling stylesheet attached.
 * @param componentName - The component's name.
 * @param options - The build's styling extensions and the styling the
 *   kit's styles are written for.
 * @returns One message per key and class.
 * @example
 * ```ts
 * uncarriedStyleWarnings(template, 'NumberInput', stylesheets);
 * // ["the style key '&.mk-number-input__control--down' at children[0]... names ..."]
 * ```
 */
export function uncarriedStyleWarnings(
  template: Template,
  componentName: string,
  options: Pick<
    SiblingStylesheetOptions,
    "extensions" | "stylesheetStyling" | "otherComponents"
  >,
): string[] {
  const written = options.stylesheetStyling;
  if (written === undefined) {
    return [];
  }
  let found: ReturnType<typeof uncarriedStyleClassesOf>;
  try {
    found = uncarriedStyleClassesOf(
      normalizeTemplate(template, componentName),
      options.extensions,
      written.extensions,
      normalizedComponentsOf(options.otherComponents),
    );
  } catch {
    // A template whose styling does not process in one of the two is that
    // styling's build error, reported there.
    return [];
  }
  return found.map(({ path, key, className }) => {
    const where =
      path === ""
        ? `the selector '${key}' of the component's style`
        : `the style key '${key}' at ${path}`;
    return `${where} names the class '${className}', which a node of the kit carries in the '${written.name}' styling the kit's styles are written for and none carries in this one, so its rule matches nothing here; write the rule as the node's own style or a variant arm's, which every styling names`;
  });
}
