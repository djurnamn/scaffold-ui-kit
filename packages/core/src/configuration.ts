import { existsSync, readFileSync, realpathSync } from "node:fs";
import {
  basename,
  extname,
  isAbsolute,
  join,
  normalize,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";

import type { TargetExtension } from "@js-template-engine/core";
import { resolveCasings, type NamingRoot } from "@js-template-engine/core";
import type { BemOptions } from "@js-template-engine/extension-bem";
import type { SuitOptions } from "@js-template-engine/extension-suit";
import type { SvelteOptions } from "@js-template-engine/extension-svelte";
import {
  isClassMerge,
  isClassSource,
  isDarkSelector,
  type TailwindOptions,
} from "@js-template-engine/extension-tailwind";
import type {
  ClassScope,
  StyleLayer,
  StylesheetPlacement,
  TargetStylesheetLinks,
} from "@js-template-engine/types";
import { createJiti } from "jiti";

import { classScopeOf, everyTargetExtension } from "./extensions";
import { nearestSpelling } from "./nearest-spelling";
import {
  defaultStylingOf,
  resolveStylings,
  validateStylings,
  type KitStylingConfiguration,
} from "./stylings";

/**
 * The file names a kit's configuration is found under in the kit root, in
 * the order they are looked for: a TypeScript module default-exporting
 * {@link defineKit}, or plain JSON.
 */
export const CONFIGURATION_FILE_NAMES = [
  "scaffold-ui-kit.ts",
  "scaffold-ui-kit.json",
] as const;

/**
 * The name a kit's configuration was read from before
 * {@link CONFIGURATION_FILE_NAMES}: still read, with a warning naming the new
 * file, and removed in 3.0.0.
 */
export const LEGACY_CONFIGURATION_FILE_NAME = "scaffold-ui-kit.config.json";

/**
 * @deprecated A kit's configuration is found by
 * {@link findConfigurationFile}, under one of {@link CONFIGURATION_FILE_NAMES};
 * this is the name it was read from before them. Removed in 3.0.0.
 */
export const configurationFileName = LEGACY_CONFIGURATION_FILE_NAME;

/** The render targets a kit can be built for. */
export const targetNames = ["html", "react", "vue", "svelte"] as const;

/** The styling extensions a kit can apply. */
export const stylingNames = ["bem", "suit", "tailwind"] as const;

/**
 * How the Tailwind extension emits: utility classes, converted styles, or
 * `@apply` statements in the rules of the components' own classes.
 */
export const tailwindOutputs = ["classes", "styles", "apply"] as const;

/** What `tailwind.output: 'styles'` does with a utility it cannot convert. */
export const tailwindUnconvertibleFallbacks = [
  "error",
  "keep-class",
  "apply",
] as const;

/** What `tailwind.convertStyles` does with a style that has no utility form. */
export const tailwindUnconvertedStylesFallbacks = [
  "error",
  "keep-style",
] as const;

/** How the BEM extension renders classes: literal strings or runtime calls. */
export const bemModes = ["literal", "runtime"] as const;

/** The Svelte dialect the Svelte target emits: legacy or Svelte 5 runes. */
export const svelteModes = ["legacy", "runes"] as const;

export type TargetName = (typeof targetNames)[number];
export type StylingName = (typeof stylingNames)[number];
export type TailwindOutput = (typeof tailwindOutputs)[number];
export type BemMode = (typeof bemModes)[number];
export type SvelteMode = (typeof svelteModes)[number];

/**
 * How a kit's components link the stylesheets `separate-file` emits:
 * `'component'` links each from its component, `'none'` links none, and
 * `'both'` publishes each component linked and unlinked side by side.
 */
export const kitStylesheetLinks = ["component", "none", "both"] as const;

export type KitStylesheetLink = (typeof kitStylesheetLinks)[number];

/** Where a component's stylesheet is placed, as `stylesheetPlacement` takes it. */
const stylesheetPlacements = ["inline", "in-file", "separate-file"];

/**
 * Where each target places a component's stylesheet when nothing in the
 * configuration says: React in a stylesheet beside the component, since an
 * in-file React component renders its `<style>` element with every
 * instance; html in a stylesheet beside the page, which links it as the
 * stylesheets it links ahead of its own are linked; Vue and Svelte in the
 * component's own style block.
 */
export const DEFAULT_STYLESHEET_PLACEMENTS: Readonly<
  Record<TargetName, StylesheetPlacement>
> = {
  html: "separate-file",
  react: "separate-file",
  vue: "in-file",
  svelte: "in-file",
};

/**
 * An entry of `targets` that gives a target settings of its own: the
 * target's name, and where its components' stylesheets are placed, in place
 * of the kit's `stylesheetPlacement`.
 *
 * @example
 * { target: 'vue', stylesheetPlacement: 'in-file' }
 */
export interface KitTargetConfiguration {
  /** The target. */
  target: TargetName;
  /**
   * Where this target's stylesheets are placed; takes precedence over a
   * styling's and the kit's `stylesheetPlacement`.
   */
  stylesheetPlacement?: StylesheetPlacement;
}

/** An entry of `targets`: a target's name, or an object of its settings. */
export type KitTarget = TargetName | KitTargetConfiguration;

/** The keys an entry of `targets` takes. */
const targetConfigurationKeys = [
  "target",
  "stylesheetPlacement",
] as const satisfies readonly (keyof KitTargetConfiguration)[];

/** Each target's own settings, as reading the configuration resolves them. */
export type KitTargetSettings = Partial<
  Record<TargetName, Omit<KitTargetConfiguration, "target">>
>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Splits a valid `targets` list into the target names and each target's
 * own settings, from the entries that give some.
 */
function normalizedTargets(targets: readonly unknown[]): {
  targets: TargetName[];
  targetSettings?: KitTargetSettings;
} {
  const names: TargetName[] = [];
  const settings: KitTargetSettings = {};
  for (const entry of targets) {
    if (typeof entry === "string") {
      names.push(entry as TargetName);
      continue;
    }
    const { target, ...own } = entry as KitTargetConfiguration;
    names.push(target);
    if (Object.keys(own).length > 0) {
      settings[target] = own;
    }
  }
  return Object.keys(settings).length === 0
    ? { targets: names }
    : { targets: names, targetSettings: settings };
}

/**
 * The placement of one target's stylesheets, most specific first: the
 * target's entry in `targets`, the configuration's `stylesheetPlacement` (a
 * styling's, else the kit's), else the target's default: `separate-file`
 * in a kit built into `packages`, which writes every stylesheet into its
 * styles package, and {@link DEFAULT_STYLESHEET_PLACEMENTS} otherwise.
 *
 * @param configuration - The kit configuration, or one styling's, as reading
 *   it resolves it.
 * @param target - The target whose placement is read.
 * @returns The target's placement.
 * @example
 * stylesheetPlacementOf({ targets: ['react', 'vue'] }, 'react'); // 'separate-file'
 */
export function stylesheetPlacementOf(
  configuration: {
    stylesheetPlacement?: unknown;
    stylingStrategy?: unknown;
    targetSettings?: KitTargetSettings;
    packages?: unknown;
  },
  target: TargetName,
): StylesheetPlacement {
  return (configuration.targetSettings?.[target]?.stylesheetPlacement ??
    configuration.stylesheetPlacement ??
    configuration.stylingStrategy ??
    (configuration.packages === undefined
      ? DEFAULT_STYLESHEET_PLACEMENTS[target]
      : "separate-file")) as StylesheetPlacement;
}

/**
 * How a kit links a target's components to their stylesheets: the kit's
 * `stylesheetLink` on a target whose stylesheets sit beside its components,
 * and `'component'` on one that keeps them in the components' own files,
 * which have no stylesheet to leave unlinked.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @param target - The target.
 * @returns The target's stylesheet link.
 */
export function stylesheetLinkOf(
  configuration: Pick<
    KitConfiguration,
    "stylesheetLink" | "stylesheetPlacement" | "targetSettings"
  >,
  target: TargetName,
): KitStylesheetLink {
  return stylesheetPlacementOf(configuration, target) === "separate-file"
    ? (configuration.stylesheetLink ?? "component")
    : "component";
}

/**
 * Whether a configuration places its targets' stylesheets one by one: by
 * their defaults, which differ, or by an entry of `targets`, rather than by
 * one `stylesheetPlacement` for the whole kit. A message then names each
 * target and the entry that sets it.
 */
function placesEachTarget(configuration: Record<string, unknown>): boolean {
  const settings = configuration.targetSettings as
    | KitTargetSettings
    | undefined;
  return (
    (configuration.stylesheetPlacement === undefined &&
      configuration.stylingStrategy === undefined) ||
    Object.values(settings ?? {}).some(
      (own) => own?.stylesheetPlacement !== undefined,
    )
  );
}

/** The kit's targets, from a normalized configuration: none when not a list. */
function targetsOf(configuration: Record<string, unknown>): TargetName[] {
  return Array.isArray(configuration.targets)
    ? (configuration.targets as unknown[]).filter(
        (target): target is TargetName =>
          (targetNames as readonly unknown[]).includes(target),
      )
    : [];
}

/**
 * The targets of a kit whose placement is not `'separate-file'`, each with
 * its placement, in the order `targets` lists them.
 */
function targetsNotSeparate(
  configuration: Record<string, unknown>,
  targets: readonly TargetName[] = targetsOf(configuration),
): Array<{ target: TargetName; placement: StylesheetPlacement }> {
  return targets
    .map((target) => ({
      target,
      placement: stylesheetPlacementOf(configuration, target),
    }))
    .filter(({ placement }) => placement !== "separate-file");
}

/** The targets whose placement fails a rule, each with its placement. */
function failingPlacements(
  failing: Array<{ target: TargetName; placement: StylesheetPlacement }>,
): string {
  return failing
    .map(({ target, placement }) => `the ${target} target's is '${placement}'`)
    .join(", ");
}

/**
 * What to set to meet a rule: the kit's `stylesheetPlacement` when one
 * value places every target, else an entry of `targets` for each target
 * that fails it.
 */
function placementFix(
  configuration: Record<string, unknown>,
  failing: Array<{ target: TargetName }>,
  wanted: StylesheetPlacement = "separate-file",
): string {
  if (!placesEachTarget(configuration)) {
    return `Set 'stylesheetPlacement' to '${wanted}'`;
  }
  const entries = failing
    .map(
      ({ target }) =>
        `{ target: '${target}', stylesheetPlacement: '${wanted}' }`,
    )
    .join(", ");
  const settings = configuration.targetSettings as
    | KitTargetSettings
    | undefined;
  // The kit's key places a target whose entry places nothing.
  return failing.some(
    ({ target }) => settings?.[target]?.stylesheetPlacement !== undefined,
  )
    ? `Set it in 'targets': ${entries}`
    : `Set 'stylesheetPlacement' to '${wanted}', or set it per target in 'targets': ${entries}`;
}

/**
 * Validates `targets`: a list of at least one target, each a target name or
 * an entry of the target's settings, and none listed twice.
 */
function validateTargets(value: unknown): string[] {
  if (value === undefined) {
    return ["'targets' is required"];
  }
  if (!Array.isArray(value)) {
    return ["'targets' must be an array"];
  }
  if (value.length === 0) {
    return [`'targets' must name at least one of ${targetNames.join(", ")}`];
  }
  const problems: string[] = [];
  const unknownNames = value.filter(
    (entry) =>
      typeof entry === "string" &&
      !(targetNames as readonly string[]).includes(entry),
  );
  if (unknownNames.length > 0) {
    problems.push(
      `'targets' contains unknown ${unknownNames.map((entry) => `'${String(entry)}'`).join(", ")}; allowed are ${targetNames.join(", ")}`,
    );
  }
  const seen = new Set<unknown>();
  value.forEach((entry, index) => {
    const label = `targets[${index}]`;
    if (typeof entry === "string") {
      if (seen.has(entry)) problems.push(`'targets' lists '${entry}' twice`);
      seen.add(entry);
      return;
    }
    if (!isRecord(entry)) {
      problems.push(
        `'${label}' must be a target name or an object of the target's settings, such as { target: 'vue', stylesheetPlacement: 'in-file' }`,
      );
      return;
    }
    problems.push(
      ...unknownKeyProblems(
        entry,
        targetConfigurationKeys,
        label,
        "a target entry",
      ),
    );
    if (!(targetNames as readonly unknown[]).includes(entry.target)) {
      problems.push(
        `'${label}.target' must be one of ${targetNames.join(", ")}`,
      );
    } else {
      if (seen.has(entry.target)) {
        problems.push(`'targets' lists '${String(entry.target)}' twice`);
      }
      seen.add(entry.target);
    }
    if (
      entry.stylesheetPlacement !== undefined &&
      !stylesheetPlacements.includes(entry.stylesheetPlacement as string)
    ) {
      problems.push(
        `'${label}.stylesheetPlacement' must be one of ${stylesheetPlacements.join(", ")}`,
      );
    }
  });
  return problems;
}

/** How much of a shared module the consumer CLI copies when it is owned. */
export const sharedModuleCopies = ["all", "reached"] as const;

export type SharedModuleCopy = (typeof sharedModuleCopies)[number];

/**
 * A file or directory the built components import that is not itself a
 * component - a scripts module, a sass helper directory, a theme entry
 * point. A consumer either imports it from the package, by the specifier
 * the kit's `package.json` `exports` publish it under, or owns a copy.
 */
export interface SharedModule {
  /**
   * The module's name, which a consumer's settings place and own it by;
   * defaults to the source's base name without its extension, or, when
   * another module's name takes that, a name derived from the whole source
   * path.
   */
  name?: string;
  /** The file or directory, relative to the kit root. */
  source: string;
  /**
   * What a consumer who owns the module copies: `'all'` (the default) copies
   * every file, `'reached'` only the modules the copied components import,
   * and the modules those import inside the shared module.
   */
  copy?: SharedModuleCopy;
  /**
   * Paths inside the module, relative to `source`, left out of the copy -
   * the parts that only the installed package needs, such as an aggregate
   * stylesheet or a barrel.
   */
  exclude?: string[];
  /**
   * @deprecated Has no effect: a consumer's settings place the module.
   * Accepted with a build warning; removed in 3.0.0.
   */
  destination?: string;
  /**
   * @deprecated Has no effect: the specifier comes from the kit's
   * `package.json` `exports`. Accepted with a build warning; removed in
   * 3.0.0.
   */
  specifier?: string;
}

/**
 * How a kit's consumers may own its components: `'partial'` lets a consumer
 * own a component and import its stylesheet from the package, or the
 * reverse; `'full'` has them copy every piece of a component.
 */
export const addOwnerships = ["partial", "full"] as const;

export type AddOwnership = (typeof addOwnerships)[number];

/** What the consumer CLI's `add` command copies and says beyond components. */
export interface AddConfiguration {
  /** The modules the built components import that are not components. */
  shared?: SharedModule[];
  /** Lines printed after a successful `add` - the kit's setup guidance. */
  notes?: string[];
  /**
   * The file name of a consumer's settings for the kit; defaults to the
   * package name with its scope joined by a hyphen and `.json` added
   * (`@acme/ui` gives `acme-ui.json`).
   */
  consumerConfiguration?: string;
  /**
   * How consumers may own the components. Under `'partial'` every piece a
   * consumer can leave in the package - a component, a part, a compiled
   * stylesheet, a shared module - has to be reachable through the kit's
   * `package.json` `exports`, or the build fails. `'full'` is for a kit that
   * exports only its barrels: its consumers copy every piece. Left out, the
   * manifest records `'partial'` only when every such piece is reachable,
   * `'full'` otherwise, and the build warns of each piece no export
   * reaches. An `scss` kit's sheets are compiled for consumers only under
   * `stylesheetLink: 'both'` or a declared `'partial'`.
   */
  ownership?: AddOwnership;
}

/**
 * The object form of `stylingLayer`: the layer the components' rules are
 * wrapped in, the full layer order, and the layer a consumer's copied
 * stylesheet moves its rules to.
 */
export interface KitStylingLayer extends StyleLayer {
  /**
   * The layer a stylesheet a consumer copies wraps its rules in instead of
   * `name`, so the consumer's edited copy sits above the kit's own rules.
   * Requires `order`, in which it comes after `name`.
   */
  owned?: string;
}

/** A package of a kit built into several: its name and where it lives. */
export interface KitPackageEntry {
  /** The package name, such as `'@acme/ui-styles'`. */
  name: string;
  /** The package's directory, relative to the kit root. */
  directory: string;
}

/**
 * A scripted target's package. The build writes the target's components
 * into its `dist/` and owns its `package.json`'s `exports`, `files`, `bin`,
 * `dependencies` and `peerDependencies`.
 */
export interface KitTargetPackage extends KitPackageEntry {
  /**
   * Version ranges for packages the target's components import, taking
   * precedence over the ranges the kit root's `package.json` lists.
   */
  dependencies?: Record<string, string>;
  /**
   * Peer dependency ranges taking precedence over the ones the target's
   * extension declares.
   */
  peerDependencies?: Record<string, string>;
}

/**
 * A kit built into one package per scripted target, beside a package of
 * stylesheets. The kit root's own package holds the rest: the shared
 * modules the components import, such as scripts and configuration.
 */
export type KitPackages = {
  [Target in Exclude<TargetName, "html">]?: KitTargetPackage;
} & {
  /** The package the component stylesheets are written into, once. */
  styles: KitPackageEntry;
};

/**
 * The kit's `preview` block: the settings of `@scaffold-ui-kit/preview`,
 * which reads and validates it. The preview package fills in its keys, so
 * the block is typed wherever its types are loaded.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the preview package fills in the keys by declaration merging
export interface KitPreviewConfiguration {}

/**
 * A kit's configuration, read from `scaffold-ui-kit.ts` or
 * `scaffold-ui-kit.json` by the `build` command and the preview.
 */
export interface KitConfiguration {
  /**
   * The kit's name: its package name, or, for a kit built into several
   * packages, the name its consumers' settings file and commands take
   * (`'acme-ui'` gives `acme-ui.json` and `acme-ui-react`).
   */
  name: string;
  /**
   * The targets every component is built for, e.g. `['react', 'vue']`. In
   * the configuration file an entry may also be an object of the target's
   * own settings, `{ target: 'vue', stylesheetPlacement: 'in-file' }` (see
   * {@link KitTargetConfiguration}); reading the configuration lists the
   * names here and the settings under {@link targetSettings}.
   */
  targets: TargetName[];
  /**
   * Each target's own settings, from its entry in the file's `targets`,
   * filled in by reading the configuration; not a key the file takes.
   */
  targetSettings?: KitTargetSettings;
  /**
   * Builds each scripted target into a package of its own, beside a
   * package holding every component stylesheet once; left out, the kit is
   * one package with every target under `dist/<target>/`. Every target
   * needs an entry; the targets are the scripted targets (`react`, `vue`,
   * `svelte`). Requires `stylesheetLink` of `'both'` or `'none'`. A shared
   * module's `source` and a load path may lie in any of the packages.
   *
   * @example
   * packages: {
   *   react: { name: '@acme/react', directory: '../react' },
   *   vue: { name: '@acme/vue', directory: '../vue' },
   *   styles: { name: '@acme/styles', directory: '../styles' },
   * }
   */
  packages?: KitPackages;
  /** Styling extensions applied to every build, in application order. */
  styling: StylingName[];
  /**
   * Delivers the kit in several stylings, each by a name of the kit's
   * choosing: every component is built once per styling and target, into
   * `dist/<styling>/<target>/`, and a consumer chooses the styling they
   * copy. Each entry takes `styling` and the styling keys a kit with one
   * styling sets at the top level (`bem`, `tailwind`, `stylesheetPlacement`,
   * `stylesheetLink`, `compiledStylesheetDirectory`, `stylingLayer`,
   * `stylingLanguage`, `stylingNesting`, `stylingClassScope`), `exclude` (the components the
   * styling leaves out), `notes` (what `add` prints for it, after
   * `add.notes`), `shared` (its shared modules, in place of `add.shared`)
   * and `preview` (the `themes` of the `preview` block it sets for itself).
   * The first entry is the default styling. `styling`, `bem`,
   * `tailwind` and `compiledStylesheetDirectory` are then set per styling
   * and not at the top level; the other styling keys at the top level are
   * what a styling that leaves them out takes. A styling's name is lower
   * case, with digits and hyphens, and none of `html`, `react`, `vue`,
   * `svelte`, `linked`, `unlinked` and `stylesheets`. Left out, the kit is
   * delivered in one styling, under `dist/<target>/`. Not combined with
   * `packages`.
   *
   * @example
   * stylings: {
   *   semantic: { styling: ['bem'], stylesheetPlacement: 'separate-file' },
   *   utility: { styling: ['tailwind'], exclude: ['DataGrid'] },
   * }
   */
  stylings?: Record<string, KitStylingConfiguration>;
  /**
   * The default styling of a kit delivered in several, by its name in
   * `stylings`: the one a consumer who chooses none copies, and the one the
   * manifest's own keys describe. The first styling listed when left out.
   * Changing a kit's default styling is a breaking change for its
   * consumers who never chose one. Requires `stylings`.
   */
  defaultStyling?: string;
  /**
   * The styling whose classes the kit's sibling stylesheets
   * (`<template>.styles.css`) and its templates' style keys are written
   * for, by its name in `stylings`: the default styling when left out.
   * Each other styling reads a stylesheet in that styling's classes and
   * writes it in its own, so a stylesheet naming `.mk-badge--light` under
   * BEM builds as `.mk-Badge--light` under SUIT CSS. Requires `stylings`.
   *
   * @example
   * stylesheetStyling: 'semantic'
   */
  stylesheetStyling?: string;
  /**
   * The BEM extension's options, taken when `'bem'` is in `styling` and an
   * error otherwise: `elementSeparator` (default `'__'`),
   * `modifierSeparator` (default `'--'`), `state` (`'modifier'`, the
   * default, writes a state as a modifier of its node, `button--disabled`;
   * `'class'` as a class of its own, `is-disabled`), `statePrefix` (what a
   * state's class starts with under `state: 'class'`, default `'is-'`),
   * `casing` (the case of each part, `block`, `element`, `modifier` and
   * `state`, each `'kebab'`, `'snake'`, `'camel'`, `'pascal'`,
   * `'verbatim'` or an object such as `{ case: 'pascal', acronyms: 'upper' }`;
   * kebab case by default), `mode` (`'literal'`, the default,
   * renders class name strings; `'runtime'` emits `use-bem` `bem(...)` calls
   * for the scripted targets, html keeping the literal classes; add the
   * package they import to the kit's dependencies) and `importSource` (the
   * package `bem(...)` is imported from under `'runtime'`, default
   * `'use-bem'`).
   *
   * @example
   * bem: { mode: 'runtime', importSource: '@acme/bem' }
   */
  bem?: Omit<BemOptions, "namespace" | "root" | "sources">;
  /**
   * The SUIT CSS extension's options, taken when `'suit'` is in `styling`
   * and an error otherwise: `casing`, the case of each part
   * (`componentName`, pascal case by default, and `descendantName`,
   * `modifier` and `state`, camel case by default), each `'kebab'`,
   * `'snake'`, `'camel'`, `'pascal'`, `'verbatim'` or an object such as
   * `{ case: 'pascal', acronyms: 'upper' }`.
   *
   * @example
   * suit: { casing: { componentName: { case: 'pascal', acronyms: 'upper' } } }
   */
  suit?: Omit<SuitOptions, "namespace" | "root" | "sources">;
  /**
   * What every naming convention of the kit (`bem`, `suit`) receives, set
   * once for the kit: `namespace`, a word put in front of every component's
   * name (`'djui'` makes `Button` the class `djui-button` under BEM and
   * `djui-Button` under SUIT CSS), and `root`, when a component's root
   * element is named without a name of its own: `'named-components'` (the
   * default) in a component that names at least one node, `'always'` in
   * every component. A styling under `stylings` takes the kit's block
   * unless it sets its own.
   *
   * @example
   * naming: { namespace: 'djui', root: 'always' }
   */
  naming?: KitNamingConfiguration;
  /**
   * The Tailwind extension's options, taken when `'tailwind'` is in
   * `styling` and an error otherwise: `output` (`'classes'`, the default,
   * appends the utility classes verbatim; `'styles'` converts them to plain
   * CSS, so the output needs no Tailwind build), `darkSelector` (under
   * `output: 'styles'`, the selector `dark:` utilities follow instead of
   * `@media (prefers-color-scheme: dark)`: a selector without `&` names a
   * state of the page's root element, `'[data-mode="dark"]'` becoming
   * `:where(:root:is([data-mode="dark"])) &`, adding no specificity; one
   * with `&` is used as written, with the specificity it spells; a list has
   * `&` in every member or in none) and `convertStyles` (`true` converts each
   * component's authored `style` into utility classes, the inverse of
   * `output: 'styles'`; default `false`; with a `compiler` whose theme is
   * a shared module of the styling, a style's variables of the kit's
   * theme become the utilities of its tokens) and
   * `compiler` (under
   * `output: 'styles'`, `true` or `{ theme }` converts the utilities through
   * the `tailwindcss` version 4 the kit has installed, in place of the
   * built-in table; `theme` is the kit-relative path of the theme stylesheet
   * they compile against, and the build writes the compiled theme a page
   * loads beside the components to
   * `<compiledStylesheetDirectory>/tailwind-theme.css`; with
   * `preflightReset: true` beside `theme`, every element of a converted
   * component carries the part of Tailwind's preflight that applies to it,
   * so the kit writes no reset, and the compiled theme holds the `html` and
   * `body` rules). `plainComposition` (`true`, with a `compiler` under
   * `output: 'styles'`) writes shadows, rings, transforms, filters and
   * gradients as plain declarations where the utilities composing them sit
   * in one rule of a node. `classSource` (`true`, or `{ except: [...] }`
   * naming the classes that stay the kit's own, with a `compiler`) reads
   * the utilities written in a node's `class` and in the classes of its
   * `conditionalAttributes` entries as if they were written in
   * `extensions.tailwind.classes`. `output: 'apply'`
   * writes each component's utilities as `@apply` statements in the rules of
   * its own classes, for the Tailwind build of the project a component is
   * copied into; it takes scripted targets and a stylesheet their build
   * reads (each target placed `'separate-file'`, or `'in-file'` for Vue and
   * Svelte), and `reference` names the stylesheet the statements
   * resolve against (`'tailwindcss'` by default, `false` for none).
   * `unconvertible` (`'error'`, the default, `'keep-class'` or `'apply'`)
   * says what `output: 'styles'` does with a utility it cannot convert, and
   * `unconvertedStyles` (`'error'`, the default, or `'keep-style'`) what
   * `convertStyles` does with a style that has no utility form.
   * `classMerge` (`{ importSource, name }`, under `output: 'classes'` only)
   * names a function the React, Vue and Svelte components pass a node's
   * utilities through where they meet a class decided at run time, so the
   * later class replaces a utility it collides with, a variant arm's over
   * the node's and a consumer's over both: `importSource` is the module
   * the built components import it from, a package such as
   * `'tailwind-merge'` or a path or alias the consumer's project resolves,
   * and `name` the export, an identifier that is no reserved word. The
   * built components then import that module, so the kit lists a package
   * among its dependencies.
   *
   * @example
   * tailwind: { classMerge: { importSource: 'tailwind-merge', name: 'twMerge' } }
   * @example
   * tailwind: { output: 'styles', darkSelector: '[data-mode="dark"]' }
   * @example
   * tailwind: { output: 'apply', reference: '../styles/app.css' }
   * @example
   * tailwind: { output: 'styles', compiler: { theme: 'src/styles/tokens.css' } }
   * @example
   * tailwind: {
   *   output: 'styles',
   *   compiler: { theme: 'src/styles/tokens.css', preflightReset: true },
   *   plainComposition: true,
   *   classSource: true,
   * }
   */
  tailwind?: KitTailwindOptions;
  /**
   * The Svelte extension's options, taken when `'svelte'` is in `targets`
   * and an error otherwise: `mode` (`'legacy'`, the default, emits the
   * classic `export let`, `<slot>` and `on:event` component shape;
   * `'runes'` emits Svelte 5 runes components - a typed `Props` interface
   * destructured from `$props()`, snippet props rendered through
   * `{@render}`, and `onevent` attribute bindings).
   *
   * @example
   * svelte: { mode: 'runes' }
   */
  svelte?: SvelteOptions;
  /**
   * Where each component's stylesheet is placed: `'inline'` in `style`
   * attributes, `'in-file'` in the component's own file, as a
   * `<style>` element or an SFC style block, or `'separate-file'` in a
   * stylesheet beside the component. Left out, each target takes its
   * convention: `'separate-file'` for react, whose in-file component renders
   * its `<style>` element with every instance, and for html; `'in-file'`
   * for vue and svelte. An entry of `targets` places one target's stylesheets
   * in place of this; each rule that depends on the placement applies to
   * each target by its own.
   */
  stylesheetPlacement?: StylesheetPlacement;
  /**
   * Whether each component links the stylesheet `stylesheetPlacement:
   * 'separate-file'` emits; defaults to `'component'`. It applies to the
   * targets placed `'separate-file'`: a target whose styles stay in its
   * components' own files builds as under `'component'`. `'none'` emits
   * `<Name>.css` exactly as before and links it from nowhere, so a kit can
   * ship per-component stylesheets its consumer loads however it likes - as
   * one bundle, one at a time, or through its own build. `'both'` publishes
   * each scripted target's components linked and unlinked from one build:
   * the components render unlinked, `dist/<target>/index.ts` exports a
   * linked module per component that links the compiled stylesheets of
   * everything it renders, and `dist/<target>/unlinked/index.ts` exports the
   * components as they are. The `html` target has no modules to import:
   * each page links its compiled stylesheet. `'none'` and `'both'` require
   * the `separate-file` placement on at least one target.
   */
  stylesheetLink?: KitStylesheetLink;
  /**
   * Where the build writes a component's compiled stylesheet that is the
   * same on every target, once, for every target's linked modules, and a
   * consumer who owns the component but not its stylesheet, to import;
   * relative to the kit root, defaulting to `'dist/stylesheets'`. A sheet
   * that differs between targets is written per target instead. Only an
   * `scss` kit's sheets are compiled, so only they are shared: a `css` kit
   * links each sheet beside its component, and naming the directory there
   * is an error, and a `less` kit's sheets are compiled by its consumers'
   * own Less build, so naming it there is an error too. Requires
   * `stylesheetPlacement: 'separate-file'` on at least one target and
   * `stylingLanguage: 'scss'`.
   */
  compiledStylesheetDirectory?: string;
  /**
   * The cascade layer emitted stylesheet rules are wrapped in; omitted emits
   * them unlayered. A bare string names the layer; the object form also
   * declares the full layer order (`@layer a, b, c;`) ahead of the wrapper,
   * which a kit shipping one stylesheet per component has nowhere else to
   * state. Applies under every stylesheet placement.
   */
  stylingLayer?: string | KitStylingLayer;
  /**
   * The kit's base stylesheet, relative to the kit root: rules that belong
   * to no component, such as body typography or a visually-hidden utility.
   * Every component's face and page links it ahead of its own stylesheet,
   * under every placement, unless `stylesheetLink` is `'none'`, which links
   * no stylesheet. The build registers it as a shared module (named after
   * its file, unless an `add.shared` entry names its source or a directory
   * holding it, which it is then a file of), so a consumer gets it with the
   * first component they add. It is a
   * `.css` file, or in the kit's stylesheet language: `.scss` in an `scss`
   * kit, `.less` in a `less` kit.
   *
   * @example
   * baseStylesheet: 'src/styles/base.css'
   */
  baseStylesheet?: string;
  /**
   * Stylesheet output language; defaults to `'css'`. `'scss'` emits nested
   * SCSS and `'less'` nested Less. The react and html targets require the
   * `separate-file` placement under either; Vue and Svelte tag their SFC
   * style blocks `lang="scss"` or `lang="less"`. The build compiles only an
   * `scss` kit's sheets, so a `less` kit takes neither
   * `stylesheetLink: 'both'`, `add.ownership: 'partial'` nor
   * `compiledStylesheetDirectory`: its consumers compile its sheets.
   *
   * `'vanilla-extract'` writes each stylesheet as a TypeScript module,
   * `<Name>.css.ts`, beside its component, which imports it and reads each
   * class from its exports. A consumer builds the kit with a vanilla-extract
   * bundler integration and `@vanilla-extract/css` installed; the kit's
   * build runs none. Requires `stylesheetPlacement: 'separate-file'` on every
   * scripted target and the
   * default `stylesheetLink` of `'component'`, and takes no `packages`,
   * `compiledStylesheetDirectory`, `stylingClassScope: 'module'`,
   * `stylingNesting: 'native'`, `add.ownership: 'partial'` or
   * `bem.mode: 'runtime'`. The `html` target, which has no build step to
   * resolve the module, is built in `'css'`.
   */
  stylingLanguage?: "css" | "scss" | "less" | "vanilla-extract";
  /**
   * How a `css` kit writes nested styles; defaults to `'flat'`, a separate
   * rule per nested selector. `'native'` writes nested blocks in CSS
   * nesting, which a browser reads with no compile step, under every
   * placement and target. Requires `stylingLanguage: 'css'`.
   */
  stylingNesting?: "flat" | "native";
  /**
   * Whether the classes a component's stylesheet defines are global names
   * or local to the stylesheet; defaults to `'global'`. `'module'` writes
   * CSS Modules: each stylesheet is `<Name>.module.css` (or `.module.scss`,
   * `.module.less`) beside its component, which reads every class the
   * stylesheet defines from it, and the consumer's bundler resolves the
   * module. Requires each scripted target's `stylesheetPlacement` to be one
   * it writes CSS Modules under (`'separate-file'`; `'in-file'` too for
   * vue) and the default `stylesheetLink` of
   * `'component'`, and takes no `packages`, `compiledStylesheetDirectory`,
   * `add.ownership: 'partial'` or `bem.mode: 'runtime'`. The `html` target,
   * which has no build step to resolve a module, is built under the global
   * scope.
   */
  stylingClassScope?: "global" | "module";
  /**
   * Sass load-path directories, relative to the kit root, for resolving
   * `@use`/`@include` in component styles. Under `stylingLanguage: 'css'`
   * or `'less'` (or the `inline` placement) the engine resolves the Sass itself against
   * them - expanding mixins, functions, and `$variables` to flat CSS - so a
   * kit can author SCSS helpers and still emit any stylesheet placement.
   * Under `'scss'` they pass through for the consumer's own sass build.
   */
  loadPaths?: string[];
  /**
   * What the consumer CLI's `add` command copies beside the components
   * (`shared`: the non-component modules the built files import) and prints
   * afterwards (`notes`), the name of a consumer's settings file, and how
   * consumers may own the components. The build writes it into the kit
   * manifest.
   */
  add?: AddConfiguration;
  /**
   * The parts of each compound whose root has no template, such as a
   * hand-written component, by root name. A template root lists its own
   * parts in its template. The manifest records them as it records a
   * template's, so a consumer's `add` treats them as that compound's parts,
   * and the preview gives the parts no story of their own.
   *
   * @example
   * parts: { DashboardShell: ['DashboardShellHeader'] }
   */
  parts?: Record<string, string[]>;
  /**
   * @deprecated Use `stylesheetPlacement` instead. `stylingStrategy` is kept
   * as an alias until 3.0.0; a build reads it as
   * `stylesheetPlacement`, with a warning.
   */
  stylingStrategy?: StylesheetPlacement;
  /**
   * @deprecated Has no effect: no target's output contains a script the
   * strategy could place. Accepted with a build warning; removed in 3.0.0.
   */
  scriptingStrategy?: StylesheetPlacement;
  /**
   * @deprecated Has no effect, like `scriptingStrategy`. Accepted with a
   * build warning; removed in 3.0.0.
   */
  scriptingLanguage?: "javascript" | "typescript";
  /**
   * @deprecated Use `tailwind.output` instead. `tailwindOutput` is kept as
   * an alias until 3.0.0; a build reads it into the
   * `tailwind` block, with a warning.
   */
  tailwindOutput?: TailwindOutput;
  /**
   * @deprecated Use `tailwind.darkSelector` instead. `tailwindDarkSelector`
   * is kept as an alias until 3.0.0; a build reads it into
   * the `tailwind` block, with a warning.
   */
  tailwindDarkSelector?: string;
  /**
   * @deprecated Use `tailwind.convertStyles` instead.
   * `tailwindConvertStyles` is kept as an alias until 3.0.0; a build reads
   * it into the `tailwind` block, with a warning.
   */
  tailwindConvertStyles?: boolean;
  /**
   * @deprecated Use `bem.elementSeparator` instead. `bemElementSeparator`
   * is kept as an alias until 3.0.0; a build reads it into
   * the `bem` block, with a warning.
   */
  bemElementSeparator?: string;
  /**
   * @deprecated Use `bem.modifierSeparator` instead. `bemModifierSeparator`
   * is kept as an alias until 3.0.0; a build reads it into
   * the `bem` block, with a warning.
   */
  bemModifierSeparator?: string;
  /**
   * @deprecated Use `bem.mode` instead. `bemMode` is kept as an alias until
   * 3.0.0; a build reads it into the `bem` block, with a
   * warning.
   */
  bemMode?: BemMode;
  /**
   * @deprecated Use `bem.importSource` instead. `bemImportSource` is kept as
   * an alias until 3.0.0; a build reads it into the `bem`
   * block, with a warning.
   */
  bemImportSource?: string;
  /**
   * @deprecated Use `svelte.mode` instead. `svelteMode` is kept as an alias
   * until 3.0.0; a build reads it into the `svelte` block,
   * with a warning.
   */
  svelteMode?: SvelteMode;
  /**
   * The preview's settings, which `@scaffold-ui-kit/preview` reads and
   * validates; the build leaves them alone.
   */
  preview?: KitPreviewConfiguration & object;
}

/** What every naming convention of a kit receives. */
export interface KitNamingConfiguration {
  /** A word put in front of every component's name. */
  namespace?: string;
  /** When a component's root element is named without a name of its own. */
  root?: NamingRoot;
}

/** When a naming convention names a component's root by itself. */
export const namingRoots = [
  "named-components",
  "always",
] as const satisfies readonly NamingRoot[];

/**
 * The keys a kit configuration takes, in the order they are listed; the
 * deprecated aliases come last and are left out of the list a message
 * gives.
 */
const configurationKeys = [
  "name",
  "targets",
  "packages",
  "styling",
  "bem",
  "suit",
  "naming",
  "tailwind",
  "svelte",
  "stylesheetPlacement",
  "stylesheetLink",
  "compiledStylesheetDirectory",
  "stylingLayer",
  "baseStylesheet",
  "stylingLanguage",
  "stylingNesting",
  "stylingClassScope",
  "stylings",
  "defaultStyling",
  "stylesheetStyling",
  "loadPaths",
  "add",
  "parts",
  "preview",
  "stylingStrategy",
  "scriptingStrategy",
  "scriptingLanguage",
  "tailwindOutput",
  "tailwindDarkSelector",
  "tailwindConvertStyles",
  "bemElementSeparator",
  "bemModifierSeparator",
  "bemMode",
  "bemImportSource",
  "svelteMode",
] as const satisfies readonly (keyof KitConfiguration)[];

/** The keys the `add` block takes. */
const addKeys = [
  "shared",
  "notes",
  "consumerConfiguration",
  "ownership",
] as const satisfies readonly (keyof AddConfiguration)[];

/** The keys an `add.shared` entry takes. */
const sharedModuleKeys = [
  "name",
  "source",
  "copy",
  "exclude",
  "destination",
  "specifier",
] as const satisfies readonly (keyof SharedModule)[];

/**
 * The Tailwind extension's options as a kit configuration spells them: the
 * factory's own, with `compiler` naming what the build loads.
 */
export interface KitTailwindOptions
  extends Omit<TailwindOptions, "compiler" | "themeShared"> {
  /**
   * Under `output: 'styles'`, converts the utilities through the
   * `tailwindcss` version 4 installed in the kit, in place of the built-in
   * table: `true` compiles against Tailwind's default theme, `{ theme }`
   * against the theme stylesheet at that kit-relative path as well. With
   * `convertStyles`, under every output, a style's theme variables become
   * the utilities of that theme's tokens (`var(--color-primary)` as
   * `bg-primary`) where the theme stylesheet is a shared module of the
   * styling, which `add` copies to the consumer; otherwise they stay
   * arbitrary values. Under the other outputs it is otherwise loaded for
   * `classSource` alone, which asks it whether a class is a utility.
   */
  compiler?: boolean | KitTailwindCompiler;
}

/** What the kit's Tailwind compiler is loaded with. */
export interface KitTailwindCompiler {
  /**
   * The kit-relative path of the theme stylesheet the utilities compile
   * against: `@theme` tokens, `@custom-variant`, `@utility` and plain rules
   * such as `:root` variable blocks.
   */
  theme?: string;
  /**
   * When `true`, every element of a converted component carries the part
   * of Tailwind's preflight that applies to it, in the `base.reset` cascade
   * layer, and the compiled theme stylesheet holds the `html` and `body`
   * rules, so the kit writes no reset of its own.
   */
  preflightReset?: boolean;
}

/** The per-extension blocks, keyed by the extension's name. */
const extensionBlocks = ["bem", "suit", "tailwind", "svelte"] as const;

type ExtensionBlock = (typeof extensionBlocks)[number];

/** The keys each per-extension block takes: the extension's own options. */
const extensionBlockKeys = {
  bem: [
    "elementSeparator",
    "modifierSeparator",
    "mode",
    "importSource",
    "state",
    "statePrefix",
    "casing",
  ] as const satisfies readonly (keyof BemOptions)[],
  suit: ["casing"] as const satisfies readonly (keyof SuitOptions)[],
  tailwind: [
    "output",
    "darkSelector",
    "convertStyles",
    "compiler",
    "reference",
    "unconvertible",
    "unconvertedStyles",
    "classMerge",
    "plainComposition",
    "classSource",
  ] as const satisfies readonly (keyof KitTailwindOptions)[],
  svelte: ["mode"] as const satisfies readonly (keyof SvelteOptions)[],
};

/**
 * Each option of a per-extension block beside the flat key that spelled it
 * before the blocks, and the check its value passes under either spelling.
 */
interface ExtensionOption {
  block: ExtensionBlock;
  option: string;
  /** The deprecated flat key, for an option that has one. */
  flat?: keyof KitConfiguration & string;
  /** The problem with a value, named by the key it was given under. */
  check: (label: string, value: unknown) => string | undefined;
}

/** A check that a value is one of the allowed names. */
function oneOf(
  allowed: readonly string[],
): (label: string, value: unknown) => string | undefined {
  return (label, value) =>
    allowed.includes(value as string)
      ? undefined
      : `'${label}' must be one of ${allowed.join(", ")}`;
}

/** A check that a value is a string. */
function aString(label: string, value: unknown): string | undefined {
  return typeof value === "string" ? undefined : `'${label}' must be a string`;
}

/** A check that a value is a boolean. */
function aBoolean(label: string, value: unknown): string | undefined {
  return typeof value === "boolean"
    ? undefined
    : `'${label}' must be a boolean`;
}

/**
 * A check that a value is the `tailwind.compiler` option: a boolean, or an
 * object of a `theme` path inside the kit and a boolean `preflightReset`.
 */
function aTailwindCompiler(label: string, value: unknown): string | undefined {
  if (typeof value === "boolean") {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return `'${label}' must be true, false or an object with an optional 'theme' and 'preflightReset'`;
  }
  const unknown = Object.keys(value).filter(
    (key) => key !== "theme" && key !== "preflightReset",
  );
  if (unknown.length > 0) {
    return `unknown key '${label}.${unknown[0]}'; '${label}' takes theme, preflightReset`;
  }
  const preflightReset = (value as { preflightReset?: unknown }).preflightReset;
  if (preflightReset !== undefined && typeof preflightReset !== "boolean") {
    return `'${label}.preflightReset' must be a boolean`;
  }
  const theme = (value as { theme?: unknown }).theme;
  if (theme === undefined) {
    return undefined;
  }
  return typeof theme === "string" &&
    theme !== "" &&
    !isAbsolute(theme) &&
    !normalize(theme).startsWith("..")
    ? undefined
    : `'${label}.theme' must be a path relative to the kit root, such as 'src/styles/tokens.css'`;
}

/**
 * A check that a value is a naming convention's `casing`: an object giving
 * some of the convention's parts a case, as the extension's factory reads
 * it.
 */
function aCasing(
  defaults: Readonly<Record<string, "kebab" | "camel" | "pascal">>,
): (label: string, value: unknown) => string | undefined {
  return (label, value) => {
    try {
      resolveCasings(value, defaults);
      return undefined;
    } catch (error) {
      // The factory names the option 'casing'; here it has the block's path.
      return (error as Error).message.split("'casing").join(`'${label}`);
    }
  };
}

/**
 * A check that a value is the `tailwind.classMerge` option: an object of
 * the module a function is imported from and the name it is exported under.
 */
function aTailwindClassMerge(
  label: string,
  value: unknown,
): string | undefined {
  return isClassMerge(value)
    ? undefined
    : `'${label}' must be an object of the module a function is imported from and the name it is exported under, an identifier that is no reserved word, such as { importSource: 'tailwind-merge', name: 'twMerge' }`;
}

const extensionOptions: ExtensionOption[] = [
  {
    block: "bem",
    option: "elementSeparator",
    flat: "bemElementSeparator",
    check: aString,
  },
  {
    block: "bem",
    option: "modifierSeparator",
    flat: "bemModifierSeparator",
    check: aString,
  },
  { block: "bem", option: "mode", flat: "bemMode", check: oneOf(bemModes) },
  { block: "bem", option: "state", check: oneOf(["modifier", "class"]) },
  { block: "bem", option: "statePrefix", check: aString },
  {
    block: "bem",
    option: "casing",
    check: aCasing({
      block: "kebab",
      element: "kebab",
      modifier: "kebab",
      state: "kebab",
    }),
  },
  {
    block: "suit",
    option: "casing",
    check: aCasing({
      componentName: "pascal",
      descendantName: "camel",
      modifier: "camel",
      state: "camel",
    }),
  },
  {
    block: "bem",
    option: "importSource",
    flat: "bemImportSource",
    check: aString,
  },
  {
    block: "tailwind",
    option: "output",
    flat: "tailwindOutput",
    check: oneOf(tailwindOutputs),
  },
  {
    block: "tailwind",
    option: "darkSelector",
    flat: "tailwindDarkSelector",
    check: (label, value) =>
      isDarkSelector(value)
        ? undefined
        : `'${label}' must be a selector, such as '[data-mode="dark"]', with & in every member of a list or in none`,
  },
  {
    block: "tailwind",
    option: "convertStyles",
    flat: "tailwindConvertStyles",
    check: aBoolean,
  },
  {
    block: "tailwind",
    option: "compiler",
    check: aTailwindCompiler,
  },
  {
    block: "tailwind",
    option: "reference",
    check: (label, value) =>
      value === false ||
      (typeof value === "string" &&
        value.trim() !== "" &&
        !/["\\\r\n]/.test(value))
        ? undefined
        : `'${label}' must be the stylesheet @apply statements resolve against, as a package name or a path such as '../styles/app.css', or false`,
  },
  {
    block: "tailwind",
    option: "unconvertible",
    check: oneOf(tailwindUnconvertibleFallbacks),
  },
  {
    block: "tailwind",
    option: "unconvertedStyles",
    check: oneOf(tailwindUnconvertedStylesFallbacks),
  },
  {
    block: "tailwind",
    option: "classMerge",
    check: aTailwindClassMerge,
  },
  { block: "tailwind", option: "plainComposition", check: aBoolean },
  {
    block: "tailwind",
    option: "classSource",
    check: (label, value) =>
      isClassSource(value)
        ? undefined
        : `'${label}' must be true, false or an object with a list of the classes that stay the kit's own, such as { except: ['container'] }`,
  },
  {
    block: "svelte",
    option: "mode",
    flat: "svelteMode",
    check: oneOf(svelteModes),
  },
];

/** The keys the object form of `stylingLayer` takes. */
const stylingLayerKeys = [
  "name",
  "order",
  "owned",
] as const satisfies readonly (keyof KitStylingLayer)[];

/**
 * Reports each key of an object that is not among the allowed keys, with
 * its path and the keys the object takes.
 *
 * @param value - The object whose keys are checked.
 * @param allowed - The keys the object takes.
 * @param path - The object's path in the configuration, `''` for the root.
 * @param description - What the object is, as in `'a shared module'`.
 * @returns One problem per unknown key.
 */
function unknownKeyProblems(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  description: string,
): string[] {
  const listed = allowed.filter((key) => !DEPRECATED_KEYS.has(key));
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => unknownKeyProblem(key, listed, path, description));
}

/**
 * The problem of one key an object does not take: its path, the key it was
 * likely meant to be when one is close, and the keys the object takes.
 *
 * @param key - The unknown key.
 * @param listed - The keys the object takes, deprecated ones left out.
 * @param path - The object's path in the configuration, `''` for the root.
 * @param description - What the object is, as in `'a shared module'`.
 * @returns The problem.
 */
function unknownKeyProblem(
  key: string,
  listed: readonly string[],
  path: string,
  description: string,
): string {
  const suggestion = nearestSpelling(key, listed);
  const meant =
    suggestion === undefined ? "" : ` (did you mean '${suggestion}'?)`;
  return `unknown key '${path === "" ? key : `${path}.${key}`}'${meant}; ${description} takes ${listed.join(", ")}`;
}

/**
 * The key an object has written in place of a key it leaves out: an
 * unknown key whose nearest valid spelling is that key. The unknown key's
 * problem names the key, so a problem about the key left out would only
 * repeat it.
 *
 * @param value - The object.
 * @param key - The key it leaves out.
 * @param allowed - The keys the object takes.
 * @returns The misspelled key, or `undefined` when the key is set or no
 *   unknown key is near it.
 */
function misspellingOf(
  value: Record<string, unknown>,
  key: string,
  allowed: readonly string[],
): string | undefined {
  if (value[key] !== undefined) {
    return undefined;
  }
  const listed = allowed.filter((entry) => !DEPRECATED_KEYS.has(entry));
  return Object.keys(value).find(
    (written) =>
      !allowed.includes(written) && nearestSpelling(written, listed) === key,
  );
}

/** Keys still accepted, with a warning, but left out of the keys a message lists. */
const DEPRECATED_KEYS: ReadonlySet<string> = new Set([
  "stylingStrategy",
  "scriptingStrategy",
  "scriptingLanguage",
  "destination",
  "specifier",
  ...extensionOptions.flatMap((entry) => entry.flat ?? []),
]);

/**
 * The keys a configuration takes that are not settings: `$schema`, which an
 * editor reads to check a JSON configuration.
 */
const IGNORED_KEYS: ReadonlySet<string> = new Set(["$schema"]);

/**
 * Each top-level key of a configuration it does not take, `$schema` aside,
 * with the keys it takes.
 */
function topLevelKeyProblems(configuration: Record<string, unknown>): string[] {
  const { extensions, ...rest } = configuration;
  const problems = unknownKeyProblems(
    Object.fromEntries(
      Object.entries(rest).filter(([key]) => !IGNORED_KEYS.has(key)),
    ),
    configurationKeys,
    "",
    "the configuration",
  );
  if (extensions !== undefined) {
    // A name for the preview's settings a reader may reach for.
    problems.unshift(
      "unknown key 'extensions'; the preview's settings go in a top-level 'preview' block",
    );
  }
  return problems;
}

/**
 * Validates a parsed configuration value.
 *
 * @param value - The parsed JSON value.
 * @param options - `unknownTopLevelKeys: 'warning'` leaves a top-level key
 *   the configuration does not take out of the problems, for a reader that
 *   warns of it instead; an unknown key inside a block is a problem either
 *   way. `$schema` is always taken.
 * @returns The problems found; an empty array means the value is valid.
 */
export function validateConfiguration(
  value: unknown,
  {
    unknownTopLevelKeys = "error",
  }: { unknownTopLevelKeys?: "error" | "warning" } = {},
): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return ["configuration must be an object"];
  }
  const authored = value as Record<string, unknown>;
  if (authored.stylings !== undefined) {
    // Each styling is validated as the configuration it amounts to.
    return validateStylings(authored, (styling) =>
      validateConfiguration(styling, { unknownTopLevelKeys }),
    );
  }
  const problems: string[] =
    unknownTopLevelKeys === "error" ? topLevelKeyProblems(authored) : [];
  // A required key written misspelled is reported once, as the unknown key
  // with its nearest spelling; where an unknown top-level key is only
  // warned of, that problem stands in for the missing key's.
  const misspelledRequiredKeys = new Set<string>();
  for (const key of ["name", "targets"]) {
    const misspelling = misspellingOf(authored, key, configurationKeys);
    if (misspelling === undefined) continue;
    misspelledRequiredKeys.add(key);
    if (unknownTopLevelKeys !== "error") {
      problems.push(
        ...unknownKeyProblems(
          { [misspelling]: authored[misspelling] },
          configurationKeys,
          "",
          "the configuration",
        ),
      );
    }
  }
  // The rest is checked against the targets by name, each with its own
  // settings, as every reader sees them.
  const targetsMisspelled = misspelledRequiredKeys.has("targets");
  const targetProblems = targetsMisspelled
    ? []
    : validateTargets(authored.targets);
  const configuration: Record<string, unknown> =
    targetProblems.length === 0 && !targetsMisspelled
      ? {
          ...authored,
          targetSettings: undefined,
          ...normalizedTargets(authored.targets as unknown[]),
        }
      : authored;
  for (const key of ["defaultStyling", "stylesheetStyling"]) {
    if (configuration[key] !== undefined) {
      problems.push(
        `'${key}' names one of 'stylings', which the configuration does not set`,
      );
    }
  }

  if (
    !misspelledRequiredKeys.has("name") &&
    (typeof configuration.name !== "string" || configuration.name === "")
  ) {
    problems.push("'name' must be a non-empty string");
  }

  problems.push(
    ...targetProblems,
    ...validateNameList(configuration.styling, "styling", stylingNames, {
      required: false,
    }),
  );

  problems.push(...validateExtensionBlocks(configuration));
  problems.push(...validateNamingBlock(configuration.naming));
  problems.push(...validateTailwindApply(configuration));
  problems.push(...validateTailwindClassMerge(configuration));
  problems.push(...validateTailwindCompilerOptions(configuration));

  for (const key of [
    "stylesheetPlacement",
    "stylingStrategy",
    "scriptingStrategy",
  ] as const) {
    const placement = configuration[key];
    if (
      placement !== undefined &&
      !stylesheetPlacements.includes(placement as string)
    ) {
      problems.push(
        key === "stylesheetPlacement"
          ? `'${key}' must be one of ${stylesheetPlacements.join(", ")}; to place one target's stylesheets, give the target an entry in 'targets', such as { target: 'vue', stylesheetPlacement: 'in-file' }`
          : `'${key}' must be one of ${stylesheetPlacements.join(", ")}`,
      );
    }
  }
  if (
    configuration.stylesheetPlacement !== undefined &&
    configuration.stylingStrategy !== undefined
  ) {
    problems.push(
      "'stylingStrategy' and 'stylesheetPlacement' are both set; keep stylesheetPlacement",
    );
  }
  // The targets whose stylesheets are not in a file of their own, which
  // every rule that needs one names.
  const notSeparate = targetsNotSeparate(configuration);

  const stylesheetLink = configuration.stylesheetLink;
  if (
    stylesheetLink !== undefined &&
    !(kitStylesheetLinks as readonly unknown[]).includes(stylesheetLink)
  ) {
    problems.push(
      `'stylesheetLink' must be one of ${kitStylesheetLinks.join(", ")}`,
    );
  } else if (
    stylesheetLink !== undefined &&
    stylesheetLink !== "component" &&
    targetsOf(configuration).length > 0 &&
    notSeparate.length === targetsOf(configuration).length
  ) {
    // The link applies to the targets whose stylesheets sit beside their
    // components; a target that keeps them in its own files builds as under
    // 'component', so the key needs at least one target it applies to.
    problems.push(
      placesEachTarget(configuration)
        ? `'stylesheetLink' of '${stylesheetLink}' requires 'stylesheetPlacement' of 'separate-file' on at least one target: it applies to the targets whose stylesheets sit beside their components, and ${failingPlacements(notSeparate)}. ${placementFix(configuration, notSeparate.slice(0, 1))}`
        : `'stylesheetLink' of '${stylesheetLink}' requires 'stylesheetPlacement' of 'separate-file'`,
    );
  }

  const compiledStylesheetDirectory = configuration.compiledStylesheetDirectory;
  if (compiledStylesheetDirectory !== undefined) {
    if (
      typeof compiledStylesheetDirectory !== "string" ||
      compiledStylesheetDirectory.trim() === "" ||
      isAbsolute(compiledStylesheetDirectory) ||
      normalize(compiledStylesheetDirectory).split(sep).includes("..")
    ) {
      problems.push(
        "'compiledStylesheetDirectory' must be a directory inside the kit, relative to its root",
      );
    } else if (
      targetsOf(configuration).length > 0 &&
      notSeparate.length === targetsOf(configuration).length
    ) {
      problems.push(
        placesEachTarget(configuration)
          ? `'compiledStylesheetDirectory' requires 'stylesheetPlacement' of 'separate-file' on at least one target: it holds compiled copies of the stylesheets the build writes beside the components, and ${failingPlacements(notSeparate)}. ${placementFix(configuration, notSeparate.slice(0, 1))}`
          : "'compiledStylesheetDirectory' requires 'stylesheetPlacement' of 'separate-file'",
      );
    } else if (configuration.stylingLanguage === "less") {
      problems.push(
        "'compiledStylesheetDirectory' requires 'stylingLanguage' of 'scss': the build compiles no Less, so a less kit's sheets are compiled by its consumers' own Less build",
      );
    } else if (configuration.stylingLanguage === "vanilla-extract") {
      problems.push(
        "'compiledStylesheetDirectory' requires 'stylingLanguage' of 'scss': a vanilla-extract kit's stylesheets are modules its consumers' vanilla-extract build compiles, and the build compiles none of them. Remove 'compiledStylesheetDirectory'",
      );
    } else if ((configuration.stylingLanguage ?? "css") !== "scss") {
      // Only a compiled sheet is shared; a css kit links each sheet beside
      // the component that emitted it.
      problems.push(
        "'compiledStylesheetDirectory' has no effect unless 'stylingLanguage' is 'scss': a css kit links each sheet where the build writes it, beside its component",
      );
    }
  }

  problems.push(...validateStylingLayer(configuration.stylingLayer));
  problems.push(
    ...validateBaseStylesheet(
      configuration.baseStylesheet,
      configuration.stylingLanguage,
    ),
  );

  const stylingLanguage = configuration.stylingLanguage;
  if (
    stylingLanguage !== undefined &&
    stylingLanguage !== "css" &&
    stylingLanguage !== "scss" &&
    stylingLanguage !== "less" &&
    stylingLanguage !== "vanilla-extract"
  ) {
    problems.push(
      "'stylingLanguage' must be one of css, scss, less, vanilla-extract",
    );
  } else if (stylingLanguage === "less") {
    // The build compiles a kit's sheets for its linked modules and for a
    // consumer who owns a component but not its stylesheet with Sass alone.
    if (stylesheetLink === "both") {
      problems.push(
        "'stylesheetLink' of 'both' requires a 'stylingLanguage' of css or scss: the linked modules import compiled CSS, and the build compiles no Less",
      );
    }
    const add: unknown = configuration.add;
    if (
      typeof add === "object" &&
      add !== null &&
      (add as { ownership?: unknown }).ownership === "partial"
    ) {
      problems.push(
        "'add.ownership' of 'partial' requires a 'stylingLanguage' of css or scss: a consumer who keeps a stylesheet in the package imports it compiled, and the build compiles no Less",
      );
    }
  }

  const stylingNesting = configuration.stylingNesting;
  if (
    stylingNesting !== undefined &&
    stylingNesting !== "flat" &&
    stylingNesting !== "native"
  ) {
    problems.push("'stylingNesting' must be one of flat, native");
  } else if (
    stylingNesting === "native" &&
    (stylingLanguage ?? "css") !== "css"
  ) {
    problems.push(
      stylingLanguage === "vanilla-extract"
        ? "'stylingNesting' of 'native' requires 'stylingLanguage' of 'css': a vanilla-extract stylesheet is a module, with no CSS text to nest. Remove 'stylingNesting'"
        : "'stylingNesting' of 'native' requires 'stylingLanguage' of 'css'; scss and less write nested blocks of their own",
    );
  }

  problems.push(...validateStylingClassScope(configuration));
  problems.push(...validateVanillaExtract(configuration));

  const scriptingLanguage = configuration.scriptingLanguage;
  if (
    scriptingLanguage !== undefined &&
    scriptingLanguage !== "javascript" &&
    scriptingLanguage !== "typescript"
  ) {
    problems.push("'scriptingLanguage' must be one of javascript, typescript");
  }

  const loadPaths = configuration.loadPaths;
  if (
    loadPaths !== undefined &&
    (!Array.isArray(loadPaths) ||
      !loadPaths.every((path) => typeof path === "string"))
  ) {
    problems.push("'loadPaths' must be an array of strings");
  }

  problems.push(
    ...validateAddConfiguration(
      configuration.add,
      configuration.packages !== undefined,
    ),
    ...validatePackages(configuration),
  );

  const parts = configuration.parts;
  if (
    parts !== undefined &&
    (typeof parts !== "object" ||
      parts === null ||
      Array.isArray(parts) ||
      Object.values(parts).some(
        (rootParts) =>
          !Array.isArray(rootParts) ||
          rootParts.some(
            (part) => typeof part !== "string" || part.trim() === "",
          ),
      ))
  ) {
    problems.push(
      "'parts' must be an object of component names to lists of part names",
    );
  } else if (parts !== undefined) {
    for (const [root, rootParts] of Object.entries(
      parts as Record<string, string[]>,
    )) {
      const seen = new Set<string>();
      for (const part of rootParts) {
        if (part === root)
          problems.push(`'parts.${root}' lists '${root}' as its own part`);
        else if (seen.has(part))
          problems.push(`'parts.${root}' lists '${part}' twice`);
        seen.add(part);
      }
    }
  }

  const preview = configuration.preview;
  if (
    preview !== undefined &&
    (typeof preview !== "object" || preview === null || Array.isArray(preview))
  ) {
    problems.push("'preview' must be an object of the preview's settings");
  }

  return problems;
}

/**
 * Validates what `tailwind.output: 'apply'` needs from the rest of the
 * configuration: `@apply` statements are resolved by a Tailwind build of the
 * components' stylesheets, so every target is a scripted one, the
 * stylesheets are CSS text in files or style blocks a build reads, their
 * classes are global, and authored styles are not converted to utilities at
 * the same time.
 *
 * @param configuration - The raw configuration.
 * @returns The problems found; an empty array when the output is another
 *   one or its needs are met.
 */
function validateTailwindApply(
  configuration: Record<string, unknown>,
): string[] {
  const block = configuration.tailwind;
  const output =
    typeof block === "object" && block !== null
      ? (block as Record<string, unknown>).output
      : undefined;
  if (
    (output ?? configuration.tailwindOutput) !== "apply" ||
    !Array.isArray(configuration.styling) ||
    !configuration.styling.includes("tailwind")
  ) {
    return [];
  }
  const problems: string[] = [];
  const requires = "'tailwind.output' of 'apply' requires";
  const targets: readonly unknown[] = Array.isArray(configuration.targets)
    ? configuration.targets
    : [];
  if (targets.includes("html")) {
    problems.push(
      `${requires} scripted targets: an @apply statement is resolved by a Tailwind build of the component's stylesheet, and the html target's output passes through none. Remove 'html' from 'targets'`,
    );
  }
  // Each scripted target writes a stylesheet a Tailwind build reads under
  // 'separate-file', and under 'in-file' when it compiles its style blocks.
  const unread = everyTargetExtension()
    .filter((extension) => targets.includes(extension.key))
    .map((extension) => ({
      target: extension.key as TargetName,
      placement: stylesheetPlacementOf(
        configuration,
        extension.key as TargetName,
      ),
      compiles:
        (extension as TargetExtension).compilesInDocumentStyles === true,
    }))
    .filter(
      ({ placement, compiles }) =>
        placement === "inline" || (placement === "in-file" && !compiles),
    );
  if (unread.length > 0) {
    const named = unread.map(({ target }) => target).join(", ");
    const writes = unread.length === 1 ? " writes" : "s write";
    problems.push(
      placesEachTarget(configuration)
        ? `${requires} a stylesheet a Tailwind build reads: ${failingPlacements(unread)}, under which the ${named} target${writes} none. ${placementFix(configuration, unread)}`
        : `${requires} a stylesheet a Tailwind build reads: under 'stylesheetPlacement' of '${unread[0].placement}' the ${named} target${writes} none. ${placementFix(configuration, unread)}`,
    );
  }
  if (
    configuration.stylingClassScope !== undefined &&
    configuration.stylingClassScope !== "global"
  ) {
    problems.push(
      `${requires} 'stylingClassScope' of 'global': Tailwind expands a variant that names another class (group-hover:, peer-checked:, [&_.icon]:) to a selector on that class inside the stylesheet, and under '${String(configuration.stylingClassScope)}' the stylesheet's classes are renamed while the markup keeps the names. Remove 'stylingClassScope', or set 'tailwind.output' to 'styles'`,
    );
  }
  if (
    configuration.stylingLanguage !== undefined &&
    !["css", "scss", "less"].includes(configuration.stylingLanguage as string)
  ) {
    problems.push(
      `${requires} 'stylingLanguage' of 'css', 'scss' or 'less': an @apply statement is CSS text for a Tailwind build, and a '${String(configuration.stylingLanguage)}' stylesheet holds none. Set 'tailwind.output' to 'styles', or choose a CSS language`,
    );
  }
  if (
    (block as Record<string, unknown>).convertStyles === true ||
    configuration.tailwindConvertStyles === true
  ) {
    problems.push(
      `${requires} 'tailwind.convertStyles' to be off: one turns styles into utility classes and the other writes utilities into the styles' rules`,
    );
  }
  return problems;
}

/**
 * Validates that `tailwind.classMerge` is set only where the utilities stay
 * classes: under `output: 'styles'` and `'apply'` they are rules of the
 * components' stylesheets, and the class list holds none to merge.
 *
 * @param configuration - The raw configuration.
 * @returns The problem found, if any.
 */
function validateTailwindClassMerge(
  configuration: Record<string, unknown>,
): string[] {
  const block = configuration.tailwind;
  if (
    typeof block !== "object" ||
    block === null ||
    (block as Record<string, unknown>).classMerge === undefined
  ) {
    return [];
  }
  const output =
    (block as Record<string, unknown>).output ??
    configuration.tailwindOutput ??
    "classes";
  return output === "classes"
    ? []
    : [
        `'tailwind.classMerge' requires 'tailwind.output' of 'classes': under '${String(output)}' the utilities are rules of the components' stylesheets, so the class list holds none for the function to merge. Set it on the styling that keeps utility classes`,
      ];
}

/**
 * Validates that the Tailwind options that work through the installed
 * `tailwindcss` have a `tailwind.compiler` to work through: `classSource`
 * under every output, and `plainComposition` under `output: 'styles'`;
 * and that `compiler.preflightReset` is set where utilities convert.
 *
 * @param configuration - The raw configuration.
 * @returns The problems found.
 */
function validateTailwindCompilerOptions(
  configuration: Record<string, unknown>,
): string[] {
  const block = configuration.tailwind;
  if (typeof block !== "object" || block === null) {
    return [];
  }
  const options = block as Record<string, unknown>;
  const compiles = options.compiler !== undefined && options.compiler !== false;
  const output = options.output ?? configuration.tailwindOutput ?? "classes";
  const requested =
    typeof options.compiler === "object" && options.compiler !== null
      ? (options.compiler as Record<string, unknown>)
      : {};
  return [
    ...(requested.preflightReset === true && output !== "styles"
      ? [
          `'tailwind.compiler.preflightReset' requires 'tailwind.output' of 'styles': it resets the elements of utilities converted to CSS, and under '${String(output)}' the project's own Tailwind build brings preflight. Set it on the styling that converts its utilities`,
        ]
      : []),
    ...(options.classSource !== undefined &&
    options.classSource !== false &&
    !compiles
      ? [
          "'tailwind.classSource' requires 'tailwind.compiler': only the installed tailwindcss tells a utility written in class from a class of the same shape. Set 'tailwind.compiler' to true, or to the kit's theme stylesheet",
        ]
      : []),
    ...(options.plainComposition === true && output === "styles" && !compiles
      ? [
          "'tailwind.plainComposition' requires 'tailwind.compiler': it resolves the custom properties the installed tailwindcss composes utilities through. Set 'tailwind.compiler' to true, or to the kit's theme stylesheet",
        ]
      : []),
  ];
}

/**
 * Validates the per-extension blocks, `bem`, `suit`, `tailwind` and `svelte`, and
 * the deprecated flat keys that spell the same options: each block is an
 * object of the keys its extension takes, for an extension the kit applies
 * (`bem`, `suit` and `tailwind` in `styling`, `svelte` in `targets`); an option set
 * under both spellings is an error; and a value passes the same check under
 * either spelling.
 *
 * @param configuration - The raw configuration.
 * @returns The problems found; an empty array means the blocks are valid.
 */
function validateExtensionBlocks(
  configuration: Record<string, unknown>,
): string[] {
  const problems: string[] = [];
  const listed = (key: "styling" | "targets"): unknown[] | undefined =>
    Array.isArray(configuration[key])
      ? (configuration[key] as unknown[])
      : key === "styling" && configuration[key] === undefined
        ? []
        : undefined;
  const blocks: Partial<Record<ExtensionBlock, Record<string, unknown>>> = {};
  for (const block of extensionBlocks) {
    const value = configuration[block];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      problems.push(
        `'${block}' must be an object of the ${block} extension's options: ${extensionBlockKeys[block].join(", ")}`,
      );
      continue;
    }
    blocks[block] = value as Record<string, unknown>;
    problems.push(
      ...unknownKeyProblems(
        blocks[block],
        extensionBlockKeys[block],
        block,
        `the '${block}' block`,
      ),
    );
    // A block for an extension the kit does not apply would be ignored,
    // which is what a reader is told instead. An invalid list is reported
    // on its own.
    const applied = block === "svelte" ? listed("targets") : listed("styling");
    if (applied !== undefined && !applied.includes(block)) {
      problems.push(
        block === "svelte"
          ? "'svelte' is set, but 'targets' does not list svelte; add the target or remove the block"
          : `'${block}' is set, but 'styling' does not list ${block}; add the extension or remove the block`,
      );
    }
  }
  for (const { block, option, flat, check } of extensionOptions) {
    const inBlock = blocks[block]?.[option];
    const inFlat = flat === undefined ? undefined : configuration[flat];
    if (flat !== undefined && inBlock !== undefined && inFlat !== undefined) {
      problems.push(
        `'${flat}' and '${block}.${option}' are both set; keep ${block}.${option}`,
      );
    }
    const blockProblem =
      inBlock === undefined ? undefined : check(`${block}.${option}`, inBlock);
    if (blockProblem !== undefined) {
      problems.push(blockProblem);
    }
    const flatProblem =
      flat === undefined || inFlat === undefined
        ? undefined
        : check(flat, inFlat);
    if (flatProblem !== undefined) {
      problems.push(flatProblem);
    }
  }
  if (
    blocks.bem?.statePrefix !== undefined &&
    blocks.bem.state !== "class" &&
    (blocks.bem.state === undefined || blocks.bem.state === "modifier")
  ) {
    problems.push(
      "'bem.statePrefix' applies under bem.state: 'class', and a state is written as a modifier; set bem.state to 'class', or remove the prefix",
    );
  }
  return problems;
}

/**
 * Validates the `naming` block: an object taking a `namespace`, a
 * non-empty string, and a `root`, one of {@link namingRoots}.
 *
 * @param value - The raw configuration value.
 * @returns The problems found; an empty array means the value is valid.
 */
function validateNamingBlock(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [
      "'naming' must be an object of what every naming convention of the kit receives: namespace, root",
    ];
  }
  const naming = value as Record<string, unknown>;
  const problems = unknownKeyProblems(
    naming,
    ["namespace", "root"],
    "naming",
    "the 'naming' block",
  );
  if (
    naming.namespace !== undefined &&
    (typeof naming.namespace !== "string" || naming.namespace.trim() === "")
  ) {
    problems.push(
      "'naming.namespace' must be a non-empty string, such as 'djui'",
    );
  }
  if (
    naming.root !== undefined &&
    !(namingRoots as readonly unknown[]).includes(naming.root)
  ) {
    problems.push(`'naming.root' must be one of ${namingRoots.join(", ")}`);
  }
  return problems;
}

/**
 * Validates the `add` block: shared modules with kit-relative sources and
 * output-relative destinations, and the notes printed after an add.
 *
 * @param value - The raw configuration value.
 * @returns The problems found; an empty array means the value is valid.
 */
function validateAddConfiguration(
  value: unknown,
  inPackages: boolean,
): string[] {
  if (value === undefined) {
    return [];
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [
      "'add' must be an object with optional 'shared', 'notes', 'consumerConfiguration' and 'ownership'",
    ];
  }
  const add = value as Record<string, unknown>;
  const problems: string[] = unknownKeyProblems(
    add,
    addKeys,
    "add",
    "the 'add' block",
  );

  if (add.shared !== undefined) {
    if (!Array.isArray(add.shared)) {
      problems.push("'add.shared' must be an array");
    } else {
      const names = new Map<string, number>();
      add.shared.forEach((entry, index) => {
        const moduleProblems = validateSharedModule(
          entry,
          `add.shared[${index}]`,
          inPackages,
        );
        problems.push(...moduleProblems);
        if (moduleProblems.length > 0) {
          return;
        }
        // Only names a kit writes can collide: a default name that meets
        // another is derived from the module's whole source path instead
        // (see sharedModuleNames).
        const name = (entry as SharedModule).name;
        if (name === undefined) {
          return;
        }
        const first = names.get(name);
        if (first === undefined) {
          names.set(name, index);
        } else {
          problems.push(
            `'add.shared[${index}]' is named '${name}', as 'add.shared[${first}]' is; give each shared module its own 'name'`,
          );
        }
      });
    }
  }

  const consumerConfiguration = add.consumerConfiguration;
  if (
    consumerConfiguration !== undefined &&
    (typeof consumerConfiguration !== "string" ||
      !/^[^\\/]+\.json$/.test(consumerConfiguration))
  ) {
    problems.push(
      "'add.consumerConfiguration' must be a file name ending in .json, such as 'my-ui-kit.json'",
    );
  }

  if (
    add.ownership !== undefined &&
    !(addOwnerships as readonly unknown[]).includes(add.ownership)
  ) {
    problems.push(`'add.ownership' must be one of ${addOwnerships.join(", ")}`);
  }

  if (
    add.notes !== undefined &&
    (!Array.isArray(add.notes) ||
      !add.notes.every((note) => typeof note === "string"))
  ) {
    problems.push("'add.notes' must be an array of strings");
  }

  return problems;
}

/**
 * Validates a shared module. A kit built into several packages may name a
 * source in another package's directory, which the build checks lies in
 * one of them.
 */
function validateSharedModule(
  value: unknown,
  path: string,
  inPackages: boolean,
): string[] {
  const label = `'${path}'`;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [`${label} must be an object with a 'source'`];
  }
  const sharedModule = value as Record<string, unknown>;
  const problems: string[] = unknownKeyProblems(
    sharedModule,
    sharedModuleKeys,
    path,
    "a shared module",
  );

  for (const key of ["source", "destination"] as const) {
    const path = sharedModule[key];
    if (path === undefined) {
      if (
        key === "source" &&
        misspellingOf(sharedModule, "source", sharedModuleKeys) === undefined
      ) {
        problems.push(`${label}.source is required`);
      }
      continue;
    }
    if (typeof path !== "string" || path === "") {
      problems.push(`${label}.${key} must be a non-empty string`);
    } else if (key === "source" && inPackages) {
      if (isAbsolutePath(path)) {
        problems.push(
          `${label}.source must be a path relative to the kit root, inside the kit root or one of its packages`,
        );
      }
    } else if (!isContainedRelativePath(path)) {
      problems.push(
        `${label}.${key} must be a relative path that stays inside its directory`,
      );
    }
  }

  if (
    sharedModule.specifier !== undefined &&
    (typeof sharedModule.specifier !== "string" ||
      sharedModule.specifier === "")
  ) {
    problems.push(`${label}.specifier must be a non-empty string`);
  }

  if (
    sharedModule.name !== undefined &&
    (typeof sharedModule.name !== "string" ||
      !SHARED_MODULE_NAME.test(sharedModule.name))
  ) {
    problems.push(
      `${label}.name must be letters, digits, '-' and '_', starting with a letter or digit, such as 'scripts'`,
    );
  }

  if (
    sharedModule.copy !== undefined &&
    !(sharedModuleCopies as readonly unknown[]).includes(sharedModule.copy)
  ) {
    problems.push(
      `${label}.copy must be one of ${sharedModuleCopies.join(", ")}`,
    );
  }

  if (
    sharedModule.exclude !== undefined &&
    (!Array.isArray(sharedModule.exclude) ||
      !sharedModule.exclude.every(
        (path) =>
          typeof path === "string" &&
          path !== "" &&
          isContainedRelativePath(path),
      ))
  ) {
    problems.push(
      `${label}.exclude must be an array of relative paths inside the source`,
    );
  }

  return problems;
}

/** What a shared module's name may be: a consumer's settings key it. */
const SHARED_MODULE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Validates `baseStylesheet`: a relative path to a stylesheet, `.css` or in
 * the kit's stylesheet language. Whether the file exists is the build's
 * check.
 *
 * @param value - The configured value.
 * @param stylingLanguage - The kit's `stylingLanguage`.
 * @returns The problems found; an empty array means the value is valid.
 */
function validateBaseStylesheet(
  value: unknown,
  stylingLanguage: unknown,
): string[] {
  if (value === undefined) {
    return [];
  }
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    isAbsolutePath(value)
  ) {
    return [
      "'baseStylesheet' must be a stylesheet's path relative to the kit root, such as 'src/styles/base.css'",
    ];
  }
  const extensions = [
    ".css",
    ...(stylingLanguage === "scss" ? [".scss"] : []),
    ...(stylingLanguage === "less" ? [".less"] : []),
  ];
  if (!extensions.includes(extname(value))) {
    return [
      `'baseStylesheet' must be ${extensions.map((extension) => `a ${extension}`).join(" or ")} file, as the kit's component stylesheets are; got '${value}'`,
    ];
  }
  return [];
}

/**
 * The configuration with its `baseStylesheet` registered as a shared module:
 * appended to `add.shared` unless an entry already holds it - one naming its
 * source, or a directory it lies in that does not exclude it - so the
 * stylesheet is copied, owned, placed and imported as every shared module
 * is, and copied once.
 *
 * @param configuration - A kit configuration of one styling.
 * @returns The configuration, unchanged when it has no base stylesheet.
 */
export function withBaseStylesheet(
  configuration: KitConfiguration,
): KitConfiguration {
  const source = configuration.baseStylesheet;
  if (source === undefined) {
    return configuration;
  }
  const shared = configuration.add?.shared ?? [];
  if (baseStylesheetEntryIndex(shared, source) !== -1) {
    return configuration;
  }
  return {
    ...configuration,
    add: { ...configuration.add, shared: [...shared, { source }] },
  };
}

/**
 * The name of the shared module a configuration's `baseStylesheet` belongs
 * to, once {@link withBaseStylesheet} has registered it: the module that is
 * the stylesheet, or the directory module that holds it.
 *
 * @param configuration - A kit configuration of one styling, its base
 *   stylesheet registered.
 * @returns The module's name, or `undefined` when the kit has no base
 *   stylesheet.
 */
export function baseStylesheetModuleName(
  configuration: KitConfiguration,
): string | undefined {
  const source = configuration.baseStylesheet;
  if (source === undefined) {
    return undefined;
  }
  const shared = configuration.add?.shared ?? [];
  const index = baseStylesheetEntryIndex(shared, source);
  return index === -1 ? undefined : sharedModuleNames(shared)[index].name;
}

/**
 * The `add.shared` entry that holds the base stylesheet: the first naming
 * its source, else the first directory it lies in whose `exclude` leaves it
 * in; `-1` when none does.
 */
function baseStylesheetEntryIndex(
  shared: readonly SharedModule[],
  source: string,
): number {
  const base = normalizedSource(source);
  const exact = shared.findIndex(
    (entry) => normalizedSource(entry.source) === base,
  );
  if (exact !== -1) {
    return exact;
  }
  return shared.findIndex((entry) => {
    const directory = normalizedSource(entry.source);
    if (!base.startsWith(`${directory}/`)) {
      return false;
    }
    const inside = base.slice(directory.length + 1);
    return !(entry.exclude ?? []).some(
      (excluded) =>
        inside === normalizedSource(excluded) ||
        inside.startsWith(`${normalizedSource(excluded)}/`),
    );
  });
}

/**
 * A kit-relative path with forward slashes and no trailing one.
 *
 * @param path - The path.
 * @returns The path, normalized.
 * @example
 * normalizedSource('./src\\styles/'); // 'src/styles'
 */
export function normalizedSource(path: string): string {
  return posix.normalize(path.replace(/\\/g, "/")).replace(/\/+$/, "");
}

/**
 * A shared module's name: its `name`, else the base name of its source
 * without the extension (`src/styles/tokens.css` gives `tokens`).
 *
 * @param sharedModule - The shared module.
 * @returns The name a consumer's settings place and own the module by.
 */
export function sharedModuleName(sharedModule: SharedModule): string {
  if (sharedModule.name !== undefined) {
    return sharedModule.name;
  }
  const base = basename(sharedModule.source.replace(/[\\/]+$/, ""));
  return base.slice(0, base.length - extname(base).length) || base;
}

/** One shared module's name, and whether a collision derived it. */
export interface SharedModuleNaming {
  name: string;
  /**
   * The default name it would have had, when that collided with another
   * module's name and the name was derived from the whole source path.
   */
  collided?: string;
}

/**
 * Every shared module's name, in order: its `name`, else its default name
 * (see {@link sharedModuleName}). A default name another module's name
 * already takes, written or default, is derived from the module's whole
 * source path instead (`src/other/lib` gives `src-other-lib`), so two
 * modules with the same base name never share one.
 *
 * @param sharedModules - The kit configuration's `add.shared`.
 * @returns Each module's name, with the default it replaces when it does.
 */
export function sharedModuleNames(
  sharedModules: SharedModule[],
): SharedModuleNaming[] {
  const written = new Set(
    sharedModules.flatMap((entry) =>
      entry.name === undefined ? [] : [entry.name],
    ),
  );
  const taken = new Set(written);
  return sharedModules.map((entry) => {
    if (entry.name !== undefined) {
      return { name: entry.name };
    }
    const name = sharedModuleName(entry);
    if (!taken.has(name)) {
      taken.add(name);
      return { name };
    }
    const source = entry.source.replace(/\\/g, "/").replace(/\/+$/, "");
    const extension = extname(source);
    let derived = source
      .slice(0, source.length - extension.length)
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^[-_]+|-+$/g, "");
    while (taken.has(derived)) {
      derived = `${derived}-${taken.size}`;
    }
    taken.add(derived);
    return { name: derived, collided: name };
  });
}

/** Whether a path is relative and never climbs above its starting directory. */
function isContainedRelativePath(path: string): boolean {
  if (isAbsolutePath(path)) {
    return false;
  }
  return !path.split(/[\\/]/).includes("..");
}

/** Whether a path is absolute, in POSIX or Windows form. */
function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

/** The keys a scripted target's package entry takes. */
const targetPackageKeys = [
  "name",
  "directory",
  "dependencies",
  "peerDependencies",
] as const satisfies readonly (keyof KitTargetPackage)[];

/** The keys the styles package entry takes. */
const stylesPackageKeys = [
  "name",
  "directory",
] as const satisfies readonly (keyof KitPackageEntry)[];

/** A package name as npm takes one: an optional scope, lowercase, URL-safe. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

/**
 * Validates the `packages` block: an entry per built target and one for the
 * styles package, each a valid name and a directory of its own, and the
 * settings the layout needs.
 *
 * @param configuration - The raw configuration.
 * @returns The problems found; an empty array means the value is valid.
 */
function validatePackages(configuration: Record<string, unknown>): string[] {
  const value = configuration.packages;
  if (value === undefined) {
    return [];
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [
      "'packages' must be an object with an entry per target and a 'styles' entry",
    ];
  }
  const packages = value as Record<string, unknown>;
  const scriptedTargets = targetNames.filter((target) => target !== "html");
  const problems: string[] = unknownKeyProblems(
    packages,
    [...scriptedTargets, "styles"],
    "packages",
    "the 'packages' block",
  );
  const targets = Array.isArray(configuration.targets)
    ? (configuration.targets as unknown[])
    : [];
  if (targets.includes("html")) {
    problems.push(
      "'packages' builds the scripted targets into packages of their own; the html target is built only into a single-package kit, so remove 'html' from 'targets' or 'packages'",
    );
  }
  for (const target of scriptedTargets) {
    if (targets.includes(target) && packages[target] === undefined) {
      problems.push(
        `'packages' has no entry for the ${target} target; add '${target}': { name, directory }`,
      );
    } else if (!targets.includes(target) && packages[target] !== undefined) {
      problems.push(
        `'packages.${target}' names a package for a target the kit does not build; add '${target}' to 'targets' or remove the entry`,
      );
    }
  }
  if (packages.styles === undefined) {
    problems.push(
      "'packages' needs a 'styles' entry: the package the component stylesheets are written into",
    );
  }

  const names = new Map<string, string>();
  const directories = new Map<string, string>();
  for (const key of [...scriptedTargets, "styles"] as const) {
    const entry = packages[key];
    if (entry === undefined) {
      continue;
    }
    const path = `packages.${key}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      problems.push(`'${path}' must be an object with a name and a directory`);
      continue;
    }
    const fields = entry as Record<string, unknown>;
    problems.push(
      ...unknownKeyProblems(
        fields,
        key === "styles" ? stylesPackageKeys : targetPackageKeys,
        path,
        key === "styles" ? "the styles package" : "a target package",
      ),
    );
    if (typeof fields.name !== "string" || !PACKAGE_NAME.test(fields.name)) {
      problems.push(
        `'${path}.name' must be a package name, such as '@acme/${key}' or 'acme-${key}'`,
      );
    } else {
      const other = names.get(fields.name);
      if (other !== undefined) {
        problems.push(
          `'${path}.name' is '${fields.name}', as 'packages.${other}.name' is; each package needs a name of its own`,
        );
      }
      names.set(fields.name, key);
    }
    const directory = fields.directory;
    if (
      typeof directory !== "string" ||
      directory.trim() === "" ||
      isAbsolutePath(directory)
    ) {
      problems.push(
        `'${path}.directory' must be a directory relative to the kit root, such as '../${key}'`,
      );
    } else {
      const normalized = normalize(directory.replace(/\\/g, "/")).replace(
        /[\\/]+$/,
        "",
      );
      if (normalized === "." || normalized === "") {
        problems.push(
          `'${path}.directory' is the kit root, which keeps its own package; give the ${key} package a directory of its own`,
        );
      }
      for (const [otherDirectory, otherKey] of directories) {
        if (
          contains(otherDirectory, normalized) ||
          contains(normalized, otherDirectory)
        ) {
          problems.push(
            `'${path}.directory' and 'packages.${otherKey}.directory' overlap; each package needs a directory of its own, neither inside the other`,
          );
        }
      }
      directories.set(normalized, key);
    }
    if (key !== "styles") {
      for (const field of ["dependencies", "peerDependencies"] as const) {
        const ranges = fields[field];
        if (
          ranges !== undefined &&
          (typeof ranges !== "object" ||
            ranges === null ||
            Array.isArray(ranges) ||
            !Object.values(ranges).every(
              (range) => typeof range === "string" && range !== "",
            ))
        ) {
          problems.push(
            `'${path}.${field}' must map package names to version ranges, such as { "@zag-js/react": "^1.0.0" }`,
          );
        }
      }
    }
  }

  const stylesheetLink = configuration.stylesheetLink ?? "component";
  if (stylesheetLink !== "both" && stylesheetLink !== "none") {
    problems.push(
      "'packages' requires 'stylesheetLink' of 'both' or 'none': the stylesheets are written into the styles package, so a component cannot link its own beside it",
    );
  }
  // A target that keeps its styles in its components' own files has no
  // stylesheet for the styles package, and its package would publish
  // linked and unlinked modules the build never writes.
  const notSeparate = targetsNotSeparate(
    configuration,
    targetsOf(configuration).filter((target) => target !== "html"),
  );
  if (notSeparate.length > 0) {
    problems.push(
      `'packages' requires 'stylesheetPlacement' of 'separate-file' on every target: the components' stylesheets are written into the styles package, and ${failingPlacements(notSeparate)}. ${placementFix(configuration, notSeparate)}`,
    );
  }
  return problems;
}

/**
 * The placements under which a target writes a class scope: those of the
 * first of the scope's links the target declares.
 */
function linkPlacementsOf(
  scope: ClassScope | undefined,
  links: TargetStylesheetLinks | undefined,
): readonly StylesheetPlacement[] {
  return (
    (scope?.links ?? [])
      .map((link) =>
        link.kind === "binding"
          ? (links?.binding ?? [])
          : (links?.scopedBlocks?.[link.block]?.placements ?? []),
      )
      .find((placements) => placements.length > 0) ?? []
  );
}

/**
 * Checks `stylingClassScope`: one of its values, and under `'module'` only
 * beside what a kit of CSS Modules can be built with. A component reads its
 * classes from the stylesheet it imports beside it, so every form of the
 * build that renders components unlinked, moves or compiles their
 * stylesheets apart from them, or computes classes while the component runs
 * is left out. Each problem names the key to change and the value to give
 * it. Which placements a target writes the scope under is the target
 * extension's own declaration (`stylesheetLinks`); the `html` target is
 * built under the global scope, so it sets no condition.
 */
function validateStylingClassScope(
  configuration: Record<string, unknown>,
): string[] {
  const classScope: unknown = configuration.stylingClassScope;
  if (classScope === undefined || classScope === "global") {
    return [];
  }
  if (classScope !== "module") {
    return ["'stylingClassScope' must be one of global, module"];
  }
  const problems: string[] = [];
  const requires = "'stylingClassScope' of 'module' requires";
  const targets: readonly unknown[] = Array.isArray(configuration.targets)
    ? configuration.targets
    : [];
  const scripted = everyTargetExtension()
    .filter((extension) => targets.includes(extension.key))
    .map((extension) => ({
      key: extension.key,
      placement: stylesheetPlacementOf(
        configuration,
        extension.key as TargetName,
      ),
      placements: [
        ...linkPlacementsOf(
          classScopeOf({ stylingClassScope: classScope }),
          (extension as TargetExtension).stylesheetLinks,
        ),
      ] as unknown[],
    }));
  const unsupported = scripted.filter(
    (target) => !target.placements.includes(target.placement),
  );
  if (unsupported.length > 0 && placesEachTarget(configuration)) {
    // Each target is placed on its own, so each needs a placement of its
    // own scope's.
    for (const target of unsupported) {
      const wanted = stylesheetPlacements.filter((candidate) =>
        target.placements.includes(candidate),
      );
      problems.push(
        wanted.length === 0
          ? `${requires} targets that write CSS Modules, and the ${target.key} target writes none`
          : `${requires} each target's 'stylesheetPlacement' to be one it writes CSS Modules under: the ${target.key} target writes them under ${wanted.map((candidate) => `'${candidate}'`).join(" or ")}, and none under '${target.placement}'. ${placementFix(configuration, [{ target: target.key as TargetName }], wanted[wanted.length - 1] as StylesheetPlacement)}`,
      );
    }
  } else if (unsupported.length > 0) {
    const placement = unsupported[0].placement;
    // The placements every scripted target of the kit writes the scope under.
    const shared = stylesheetPlacements.filter((candidate) =>
      scripted.every((target) => target.placements.includes(candidate)),
    );
    const named = unsupported.map((target) => target.key).join(", ");
    problems.push(
      shared.length === 0
        ? `${requires} targets that write CSS Modules under one stylesheet placement, and ${named} share none with the kit's other targets`
        : `${requires} 'stylesheetPlacement' of ${shared.map((candidate) => `'${candidate}'`).join(" or ")}: the ${named} target${unsupported.length === 1 ? " writes" : "s write"} no CSS Modules under '${String(placement)}'. Set 'stylesheetPlacement' to '${shared[shared.length - 1]}'`,
    );
  }
  const stylesheetLink = configuration.stylesheetLink ?? "component";
  if (stylesheetLink === "both" || stylesheetLink === "none") {
    problems.push(
      `${requires} 'stylesheetLink' of 'component': a component reads its classes from the stylesheet it links, and an unlinked component has none to read them from. Set 'stylesheetLink' to 'component', or remove the key`,
    );
  }
  if (configuration.packages !== undefined) {
    problems.push(
      `${requires} a kit without 'packages': a kit built into packages writes its stylesheets into the styles package, away from the components that import them. Remove 'packages'`,
    );
  }
  if (configuration.compiledStylesheetDirectory !== undefined) {
    problems.push(
      `${requires} a kit without 'compiledStylesheetDirectory': a compiled copy of a CSS Modules stylesheet keeps the class names as written, which its component does not read. Remove 'compiledStylesheetDirectory'`,
    );
  }
  const add: unknown = configuration.add;
  if (
    typeof add === "object" &&
    add !== null &&
    (add as { ownership?: unknown }).ownership === "partial"
  ) {
    problems.push(
      `${requires} 'add.ownership' of 'full': a component and its CSS Modules stylesheet are copied together, since the component reads its classes from that stylesheet. Set 'add.ownership' to 'full', or remove the key`,
    );
  }
  const bem: unknown = configuration.bem;
  if (
    (typeof bem === "object" &&
      bem !== null &&
      (bem as { mode?: unknown }).mode === "runtime") ||
    configuration.bemMode === "runtime"
  ) {
    problems.push(
      `${requires} 'bem.mode' of 'literal': a class the runtime helper builds while the component runs cannot be read from the stylesheet's exported names. Set 'bem.mode' to 'literal', or remove the key`,
    );
  }
  return problems;
}

/**
 * Checks what a kit of vanilla-extract stylesheets can be built with, under
 * `stylingLanguage: 'vanilla-extract'`. A component reads its classes from
 * the stylesheet module it imports beside it, so every form of the build
 * that renders components unlinked, moves their stylesheets apart from them,
 * scopes the classes another way or computes them while the component runs
 * is left out. Each problem names the key to change and the value to give
 * it. The `html` target is built in `css`, so it sets no condition.
 */
function validateVanillaExtract(
  configuration: Record<string, unknown>,
): string[] {
  if (configuration.stylingLanguage !== "vanilla-extract") {
    return [];
  }
  const problems: string[] = [];
  const requires = "'stylingLanguage' of 'vanilla-extract' requires";
  if (placesEachTarget(configuration)) {
    // The html target is built in css, under any placement.
    const failing = targetsNotSeparate(
      configuration,
      targetsOf(configuration).filter((target) => target !== "html"),
    );
    if (failing.length > 0) {
      problems.push(
        `${requires} 'stylesheetPlacement' of 'separate-file' on every scripted target: each stylesheet is a module of its own, '<Name>.css.ts', beside its component, and ${failingPlacements(failing)}, under which none is written. ${placementFix(configuration, failing)}`,
      );
    }
  } else {
    const placement = configuration.stylesheetPlacement ?? "in-file";
    if (placement !== "separate-file") {
      problems.push(
        `${requires} 'stylesheetPlacement' of 'separate-file': each stylesheet is a module of its own, '<Name>.css.ts', beside its component, and none is written under '${String(placement)}'. Set 'stylesheetPlacement' to 'separate-file'`,
      );
    }
  }
  const stylesheetLink = configuration.stylesheetLink ?? "component";
  if (stylesheetLink === "both" || stylesheetLink === "none") {
    problems.push(
      `${requires} 'stylesheetLink' of 'component': a component reads its classes from the stylesheet module it imports, and an unlinked component has none to read them from. Set 'stylesheetLink' to 'component', or remove the key`,
    );
  }
  const classScope: unknown = configuration.stylingClassScope;
  if (classScope !== undefined && classScope !== "global") {
    problems.push(
      `${requires} the default 'stylingClassScope': the exports of a vanilla-extract stylesheet are its classes, so the language brings its own class scope. Remove 'stylingClassScope'`,
    );
  }
  if (configuration.packages !== undefined) {
    problems.push(
      `${requires} a kit without 'packages': a kit built into packages writes its stylesheets into the styles package, away from the components that import them. Remove 'packages'`,
    );
  }
  const add: unknown = configuration.add;
  if (
    typeof add === "object" &&
    add !== null &&
    (add as { ownership?: unknown }).ownership === "partial"
  ) {
    problems.push(
      `${requires} 'add.ownership' of 'full': a component and its vanilla-extract stylesheet are copied together, since the component reads its classes from that stylesheet. Set 'add.ownership' to 'full', or remove the key`,
    );
  }
  const bem: unknown = configuration.bem;
  if (
    (typeof bem === "object" &&
      bem !== null &&
      (bem as { mode?: unknown }).mode === "runtime") ||
    configuration.bemMode === "runtime"
  ) {
    problems.push(
      `${requires} 'bem.mode' of 'literal': a class the runtime helper builds while the component runs cannot be read from the stylesheet's exports. Set 'bem.mode' to 'literal', or remove the key`,
    );
  }
  return problems;
}

/** Whether one normalized relative directory is, or lies inside, another. */
function contains(directory: string, candidate: string): boolean {
  // Resolved from a base deeper than any `..` climbs, so '../react' and
  // '../../react' stay apart.
  const base = resolve("/", ...Array.from({ length: 64 }, () => "level"));
  const fromDirectory = relative(
    resolve(base, directory),
    resolve(base, candidate),
  );
  return (
    fromDirectory === "" ||
    (!fromDirectory.startsWith("..") && !isAbsolute(fromDirectory))
  );
}

/**
 * Validates the `stylingLayer` value: a non-empty layer name, or an object
 * naming the layer and optionally the full layer order.
 *
 * @param value - The raw configuration value.
 * @returns The problems found; an empty array means the value is valid.
 */
function validateStylingLayer(value: unknown): string[] {
  if (value === undefined || (typeof value === "string" && value !== "")) {
    return [];
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [
      "'stylingLayer' must be a non-empty layer name, or an object with 'name' and optional 'order' and 'owned'",
    ];
  }
  const layer = value as Record<string, unknown>;
  const problems: string[] = unknownKeyProblems(
    layer,
    stylingLayerKeys,
    "stylingLayer",
    "the object form of 'stylingLayer'",
  );
  if (
    (typeof layer.name !== "string" || layer.name === "") &&
    misspellingOf(layer, "name", stylingLayerKeys) === undefined
  ) {
    problems.push("'stylingLayer.name' must be a non-empty string");
  }
  if (
    layer.order !== undefined &&
    (!Array.isArray(layer.order) ||
      !layer.order.every((name) => typeof name === "string" && name !== ""))
  ) {
    problems.push("'stylingLayer.order' must be an array of layer names");
  }
  if (layer.owned !== undefined) {
    problems.push(...validateOwnedLayer(layer));
  }
  return problems;
}

/**
 * Validates `stylingLayer.owned`: a layer name other than `name`, which the
 * layer order lists after `name`, so a consumer's copied stylesheet sits
 * above the kit's component rules.
 */
function validateOwnedLayer(layer: Record<string, unknown>): string[] {
  const { name, order, owned } = layer;
  if (typeof owned !== "string" || owned === "") {
    return ["'stylingLayer.owned' must be a non-empty layer name"];
  }
  if (owned === name) {
    return [
      "'stylingLayer.owned' must name a layer of its own, after 'stylingLayer.name' in 'stylingLayer.order'",
    ];
  }
  if (!Array.isArray(order)) {
    return [
      `'stylingLayer.owned' requires 'stylingLayer.order', listing '${owned}' after '${String(name)}'`,
    ];
  }
  const ownedIndex = order.indexOf(owned);
  const nameIndex = order.indexOf(name);
  if (ownedIndex === -1 || nameIndex === -1 || ownedIndex < nameIndex) {
    return [
      `'stylingLayer.order' must list '${owned}' after '${String(name)}', so a consumer's copied stylesheet sits above the kit's component rules`,
    ];
  }
  return [];
}

function validateNameList(
  value: unknown,
  key: string,
  allowed: readonly string[],
  { required }: { required: boolean },
): string[] {
  if (value === undefined) {
    return required ? [`'${key}' is required`] : [];
  }
  if (!Array.isArray(value)) {
    return [`'${key}' must be an array`];
  }
  if (required && value.length === 0) {
    return [`'${key}' must name at least one of ${allowed.join(", ")}`];
  }
  const unknown = value.filter((entry) => !allowed.includes(entry as string));
  if (unknown.length > 0) {
    return [
      `'${key}' contains unknown ${unknown.map((entry) => `'${String(entry)}'`).join(", ")}; allowed are ${allowed.join(", ")}`,
    ];
  }
  return [];
}

/**
 * Gives a kit configuration its type, for `scaffold-ui-kit.ts`: the object
 * is returned as it is.
 *
 * @param configuration - The kit's configuration.
 * @returns The same configuration.
 * @example
 * ```ts
 * // scaffold-ui-kit.ts
 * import { defineKit } from 'scaffold-ui-kit';
 *
 * export default defineKit({
 *   name: 'my-ui-kit',
 *   targets: ['react', 'vue'],
 *   styling: ['bem'],
 * });
 * ```
 */
export function defineKit(configuration: KitDefinition): KitDefinition {
  return configuration;
}

/**
 * What {@link defineKit} takes: a kit's configuration, with `styling` at the
 * top level for a kit delivered in one styling, or inside each entry of
 * `stylings` for a kit delivered in several.
 */
export type KitDefinition =
  | (Omit<KitConfiguration, "targets" | "targetSettings"> & {
      targets: KitTarget[];
    })
  | (Omit<
      KitConfiguration,
      "styling" | "stylings" | "targets" | "targetSettings"
    > & {
      targets: KitTarget[];
      styling?: never;
      stylings: Record<string, KitStylingConfiguration>;
    });

/** Where to look for a kit's configuration besides its root. */
export interface ConfigurationLookupOptions {
  /**
   * The configuration file, as given to a command's `--configuration`:
   * relative to `workingDirectory`, or absolute. It wins over the kit's
   * `package.json` pointer and the root.
   */
  configuration?: string;
  /** What a relative `configuration` resolves against; the process's. */
  workingDirectory?: string;
  /**
   * For a kit delivered in several stylings, the styling a reader that
   * shows one of them reads, such as the preview: the resolved
   * configuration holds it at the top level. The default styling when left
   * out; an error for a kit delivered in one styling, or one with no
   * styling of that name. The build builds every styling whatever it says.
   */
  styling?: string;
}

/** The file a kit's configuration is read from. */
export interface ConfigurationFile {
  /** The file, absolute. */
  path: string;
  /** The file relative to the kit root, as messages name it. */
  name: string;
  /** Whether it is `scaffold-ui-kit.config.json`, read with a warning until
   *  3.0.0. */
  legacy: boolean;
}

/**
 * The file extensions a kit configuration can have: a TypeScript or
 * JavaScript module, loaded for its default export, or JSON.
 */
export const CONFIGURATION_FILE_EXTENSIONS = [
  ".ts",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
] as const;

/**
 * Finds a kit's configuration file: the one `--configuration` names, else
 * the one the kit's `package.json` points to under
 * `"scaffold-ui-kit": { "configuration": "<path>" }` (relative to the kit
 * root), else `scaffold-ui-kit.ts` or `scaffold-ui-kit.json` in the kit
 * root, else `scaffold-ui-kit.config.json` there, read with a warning until
 * 3.0.0.
 *
 * @param kitDirectory - The kit root.
 * @param options - The file a command was given, if any.
 * @returns The file.
 * @throws When the named file does not exist, two root files compete, or
 *   there is none.
 */
export function findConfigurationFile(
  kitDirectory: string,
  options: ConfigurationLookupOptions = {},
): ConfigurationFile {
  const root = resolve(kitDirectory);
  const named = (path: string, source: string): ConfigurationFile => {
    if (!existsSync(path)) {
      throw new Error(`${source} names ${path}, which does not exist.`);
    }
    const extension = extname(path);
    if (
      !(CONFIGURATION_FILE_EXTENSIONS as readonly string[]).includes(extension)
    ) {
      throw new Error(
        `${source} names ${path}; a kit configuration is a ${CONFIGURATION_FILE_EXTENSIONS.join(", ")} file.`,
      );
    }
    return {
      path,
      name: relative(root, path).split(sep).join("/") || basename(path),
      legacy: basename(path) === LEGACY_CONFIGURATION_FILE_NAME,
    };
  };

  if (options.configuration !== undefined) {
    return named(
      resolve(options.workingDirectory ?? process.cwd(), options.configuration),
      "--configuration",
    );
  }

  const pointer = packagePointer(root);
  if (pointer !== undefined) {
    return named(
      resolve(root, pointer),
      'package.json "scaffold-ui-kit.configuration"',
    );
  }

  const present = [
    ...CONFIGURATION_FILE_NAMES,
    LEGACY_CONFIGURATION_FILE_NAME,
  ].filter((name) => existsSync(join(root, name)));
  if (present.length > 1) {
    throw new Error(
      `'${root}' has ${present.join(" and ")}; keep one kit configuration.`,
    );
  }
  if (present.length === 0) {
    throw new Error(
      `No ${CONFIGURATION_FILE_NAMES.join(" or ")} found in '${root}'. Run this command in a kit created by scaffold-ui-kit, or name the file with --configuration.`,
    );
  }
  return {
    path: join(root, present[0]),
    name: present[0],
    legacy: present[0] === LEGACY_CONFIGURATION_FILE_NAME,
  };
}

/** The `"scaffold-ui-kit": { "configuration" }` of a kit's package.json. */
function packagePointer(root: string): string | undefined {
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) {
    return undefined;
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(packagePath, "utf8"));
  } catch {
    return undefined;
  }
  const section = (manifest as Record<string, unknown> | null)?.[
    "scaffold-ui-kit"
  ];
  // A section without `configuration` belongs to something else.
  if (
    typeof section !== "object" ||
    section === null ||
    !("configuration" in section)
  ) {
    return undefined;
  }
  const pointer = (section as Record<string, unknown>).configuration;
  if (typeof pointer !== "string" || pointer === "") {
    throw new Error(
      'package.json "scaffold-ui-kit.configuration" must be a path, the kit configuration relative to the kit root.',
    );
  }
  return pointer;
}

/** A configuration module, loaded afresh, and the modules it loaded. */
interface LoadedKitModule {
  /** The module's exports. */
  exports: Record<string, unknown>;
  /**
   * Every module the load evaluated, absolute: the configuration and what
   * it imports, installed packages left out.
   */
  modules: string[];
}

/**
 * The modules the last configuration load recorded, which the next load
 * evicts from the module cache so it evaluates them afresh.
 */
const recordedConfigurationModules = new Set<string>();

/** Whether a cached module path is an installed package's. */
function isInstalledPackage(path: string): boolean {
  return path.split(sep).includes("node_modules");
}

/**
 * Loads a TypeScript or JavaScript configuration module through jiti,
 * evaluating afresh the modules the last load recorded, so an edit since is
 * read anew, and reports every module the load evaluated that is not an
 * installed package, wherever it lives: the kit's own, or a workspace
 * sibling's it imports, such as design tokens linked into the kit.
 *
 * @param path - The module, absolute.
 * @returns The module's exports and the modules it loaded.
 */
function loadConfigurationModule(path: string): LoadedKitModule {
  const cache = require.cache;
  for (const recorded of recordedConfigurationModules) delete cache[recorded];
  recordedConfigurationModules.clear();
  // The configuration itself, however something else loaded it before.
  delete cache[path];
  delete cache[realpathSync(path)];
  const before = new Set(Object.keys(cache));
  const jiti = createJiti(__filename, {
    interopDefault: true,
    moduleCache: true,
    fsCache: false,
  });
  const loadedModules = (): string[] =>
    Object.keys(cache).filter(
      (cached) => !before.has(cached) && !isInstalledPackage(cached),
    );
  try {
    const loaded = jiti(path) as unknown;
    return {
      exports:
        typeof loaded === "object" && loaded !== null
          ? (loaded as Record<string, unknown>)
          : { default: loaded },
      modules: loadedModules(),
    };
  } finally {
    // A load that failed halfway is evicted the same way next time.
    for (const module of loadedModules())
      recordedConfigurationModules.add(module);
  }
}

/**
 * Whether a loaded module is an ES module without a default export. The
 * loader reads a default export as the module itself and answers
 * `__esModule` for any module, so the module's own marker is read; a
 * CommonJS module, which has none, is its `module.exports`.
 *
 * @param exports - The loaded module.
 * @returns Whether it is an ES module that exports no default.
 */
function hasNoDefaultExport(exports: Record<string, unknown>): boolean {
  return (
    Object.getOwnPropertyDescriptor(exports, "__esModule")?.value === true &&
    !("default" in exports)
  );
}

/** A configuration file's value, unvalidated, and the kit modules it loaded. */
interface ConfigurationFileContents {
  value: unknown;
  /** The modules a `.ts` configuration loaded, itself among them. */
  modules: string[];
}

/** Reads a configuration file, recording the kit modules a module loads. */
function readConfigurationContents(
  file: ConfigurationFile,
): ConfigurationFileContents {
  if (extname(file.path) === ".json") {
    try {
      return {
        value: JSON.parse(readFileSync(file.path, "utf8")),
        modules: [],
      };
    } catch (error) {
      // eslint-disable-next-line preserve-caught-error -- the message carries the original's; attaching a cause would change the thrown error
      throw new Error(
        `${file.name} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  let loaded: LoadedKitModule;
  try {
    loaded = loadConfigurationModule(file.path);
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- the message carries the original's; attaching a cause would change the thrown error
    throw new Error(
      `${file.name} failed to load: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (hasNoDefaultExport(loaded.exports)) {
    const named = Object.keys(loaded.exports);
    throw new Error(
      `${file.name} has no default export${named.length === 0 ? "" : ` (it exports ${named.map((name) => `'${name}'`).join(", ")})`}; it must default-export the kit configuration: export default defineKit({ ... })`,
    );
  }
  const value =
    "default" in loaded.exports ? loaded.exports.default : loaded.exports;
  if (typeof value !== "object" || value === null) {
    throw new Error(
      `${file.name} must default-export the kit configuration: export default defineKit({ ... })`,
    );
  }
  return { value, modules: loaded.modules };
}

/**
 * Reads a configuration file's value, unvalidated: JSON parsed, or a module's
 * default export, loaded afresh.
 *
 * @param file - The file.
 * @returns The value it holds.
 */
export function readConfigurationFile(file: ConfigurationFile): unknown {
  return readConfigurationContents(file).value;
}

/** A kit's configuration, with the file it came from. */
export interface ResolvedKitConfiguration {
  /** The kit root, absolute. */
  kitDirectory: string;
  /** The file the configuration was read from. */
  file: ConfigurationFile;
  /**
   * The validated configuration, in its current form: a deprecated key is
   * read into the key that replaced it and left out (see
   * {@link normalizeDeprecatedKeys}), so a reader sees `stylesheetPlacement`
   * and the `bem`, `tailwind` and `svelte` blocks alone.
   */
  configuration: KitConfiguration;
  /**
   * For a kit delivered in several stylings, the name of the styling the
   * configuration holds at its top level: the one asked for, else the
   * default. Each styling is under the configuration's `stylings`, complete.
   */
  styling?: string;
  /**
   * What the file's reader warns of: the old file name, and each deprecated
   * key it read.
   */
  warnings: string[];
  /**
   * The modules a `.ts` configuration loaded, absolute, itself among them,
   * inside the kit root or not (a workspace sibling it imports), installed
   * packages left out; none for JSON. A tool that reloads on a change
   * watches them.
   */
  modules: string[];
}

/**
 * Finds, reads and validates a kit's configuration: the one resolver the
 * build and the preview share.
 *
 * @param kitDirectory - The kit root.
 * @param options - The file a command was given, if any.
 * @returns The configuration, its file, and what to warn of.
 * @throws When no file is found, it fails to read, or it is invalid.
 * @example
 * ```ts
 * const { configuration, warnings } = resolveKitConfiguration(process.cwd(), {
 *   configuration: options.configuration,
 * });
 * ```
 */
export function resolveKitConfiguration(
  kitDirectory: string,
  options: ConfigurationLookupOptions = {},
): ResolvedKitConfiguration {
  const file = findConfigurationFile(kitDirectory, options);
  const { value: parsed, modules } = readConfigurationContents(file);
  // In scaffold-ui-kit.config.json an unknown top-level key is a warning and
  // ignored; in the other files it is an error.
  const problems = validateConfiguration(parsed, {
    unknownTopLevelKeys: file.legacy ? "warning" : "error",
  });
  if (problems.length > 0) {
    throw new Error(
      `${file.name} is invalid:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`,
    );
  }
  // Every reader sees the targets by name, each entry's settings apart;
  // `targetSettings` comes from the entries alone, never from the file,
  // where `scaffold-ui-kit.config.json` would otherwise let it through.
  const { targetSettings: _written, ...written } = parsed as KitConfiguration;
  const authored: KitConfiguration = {
    ...written,
    // `styling` is optional in the file; a kit without it applies none.
    styling: written.styling ?? [],
    ...normalizedTargets((parsed as { targets: unknown[] }).targets),
  };
  // A kit delivered in several stylings reads as its default one at the top
  // level, each styling beside it under `stylings`.
  if (authored.stylings === undefined && options.styling !== undefined) {
    throw new Error(
      `${file.name} delivers the kit in one styling, so there is no styling '${options.styling}' to read; a kit names its stylings under 'stylings'`,
    );
  }
  const configuration =
    authored.stylings === undefined
      ? authored
      : resolveStylings(authored, options.styling);
  const deprecations = normalizeDeprecatedKeys(configuration);
  return {
    kitDirectory: resolve(kitDirectory),
    file,
    configuration,
    ...(configuration.stylings === undefined
      ? {}
      : {
          styling: options.styling ?? defaultStylingOf(configuration),
        }),
    warnings: [
      ...(file.legacy
        ? [
            `${file.name}: warning: the kit configuration is read under its old name, which stops being read in 3.0.0; rename it to ${CONFIGURATION_FILE_NAMES[1]}, or write it as ${CONFIGURATION_FILE_NAMES[0]} with defineKit`,
            ...topLevelKeyProblems(parsed as Record<string, unknown>).map(
              (problem) =>
                `${file.name}: warning: ${problem}; it is ignored here, and an error under ${CONFIGURATION_FILE_NAMES.join(" or ")}`,
            ),
          ]
        : []),
      ...deprecations.map((deprecation) => `${file.name}: ${deprecation}`),
    ],
    modules,
  };
}

/**
 * Reads each deprecated key of a validated configuration into the key that
 * replaced it, and removes it: `stylingStrategy` becomes
 * `stylesheetPlacement`, and the flat `bem*`, `tailwind*` and `svelteMode`
 * keys become options of the `bem`, `tailwind` and `svelte` blocks. The
 * configuration is changed in place, so every reader sees the current form
 * alone.
 *
 * @param configuration - The validated configuration, which validation has
 *   kept from setting an option under both spellings.
 * @returns A warning per key read, without the file name.
 */
function normalizeDeprecatedKeys(configuration: KitConfiguration): string[] {
  const warnings: string[] = [];
  const mutable = configuration as unknown as Record<string, unknown>;
  if (configuration.stylingStrategy !== undefined) {
    configuration.stylesheetPlacement = configuration.stylingStrategy;
    delete mutable.stylingStrategy;
    warnings.push(
      "warning: 'stylingStrategy' is deprecated, is read as 'stylesheetPlacement' and will be removed in 3.0.0; rename the key",
    );
  }
  for (const { block, option, flat } of extensionOptions) {
    const value = flat === undefined ? undefined : mutable[flat];
    if (flat === undefined || value === undefined) {
      continue;
    }
    mutable[block] = {
      ...(mutable[block] as object | undefined),
      [option]: value,
    };
    delete mutable[flat];
    warnings.push(
      `warning: '${flat}' is deprecated, is read as '${block}.${option}' and will be removed in 3.0.0; move it into the '${block}' block`,
    );
  }
  return warnings;
}

/**
 * Loads and validates the kit configuration in a directory.
 *
 * @param kitDirectory - The kit root directory.
 * @param options - The file a command was given, if any.
 * @returns The validated configuration.
 */
export function loadConfiguration(
  kitDirectory: string,
  options: ConfigurationLookupOptions = {},
): KitConfiguration {
  return resolveKitConfiguration(kitDirectory, options).configuration;
}
