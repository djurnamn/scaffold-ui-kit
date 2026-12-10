import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";

import type { NameCasing, NamingRoot } from "@js-template-engine/core";
import { isTargetExtension } from "@js-template-engine/core";
import type { StylesheetPlacement } from "@js-template-engine/types";

import {
  baseStylesheetModuleName,
  sharedModuleNames,
  stylesheetLinkOf,
  stylesheetPlacementOf,
  type AddOwnership,
  type BemMode,
  type KitConfiguration,
  type KitStylesheetLink,
  type SharedModule,
  type SharedModuleCopy,
  type StylingName,
  type SvelteMode,
  type TailwindOutput,
  type TargetName,
} from "./configuration";
import {
  classScopeOf,
  everyTargetExtension,
  stylingExtensionsOf,
} from "./extensions";
import {
  directoryImportOf,
  everyTargetOf,
  importOf,
  type PackageExports,
} from "./package-exports";
import { kitExportsOf } from "./kit-exports";
import { packageOfPath, type KitLayout } from "./kit-packages";
import {
  resolveRelativeImport,
  type ScriptedTargetName,
} from "./stylesheet-links";

/** The manifest format this release writes. */
export const KIT_MANIFEST_FORMAT = 1;

/** Where the build writes the kit manifest, relative to the kit root. */
export const KIT_MANIFEST_PATH = "dist/scaffold-ui-kit-manifest.json";

/**
 * What a kit package hands its consumer command: every component with its
 * built files per target and the specifiers the package publishes them
 * under, and the shared modules the components import. `scaffold-ui-kit
 * build` writes it to {@link KIT_MANIFEST_PATH}; the consumer command reads
 * it and the kit's `package.json`, and nothing else of the kit's.
 *
 * Every path is relative to the kit root, with `/`. A file's `import` is
 * the bare specifier the kit's `package.json` `exports` publish it under,
 * such as `my-ui-kit/react/Button` or `my-ui-kit/styles`; a consumer tool
 * that writes a stylesheet's `@use` of it adds the `pkg:` scheme itself.
 *
 * Under `ownership: 'partial'` every piece a consumer can leave in the
 * package - each scripted target's component module and compiled
 * stylesheet, and each shared module's modules and stylesheets - has an
 * `import`. A piece without one is always copied with the piece that
 * imports it; a shared module's other files, such as fonts and images,
 * travel with the stylesheets that reference them. Under
 * `ownership: 'full'` a consumer copies every piece of a component.
 */
export interface KitManifest {
  /** The manifest format, {@link KIT_MANIFEST_FORMAT}. */
  format: typeof KIT_MANIFEST_FORMAT;
  /** The tool and version that wrote the manifest. */
  generator: { name: string; version: string };
  /**
   * The kit's name and version: the kit package's, from its `package.json`;
   * for a kit built into several packages, the kit's name and the version
   * every package shares.
   */
  kit: { name: string; version?: string };
  /**
   * For a kit built into several packages, the name of each: the kit root's
   * package of shared modules, the styles package, and each target's. The
   * manifest lies in its target's package and names the target alone.
   */
  packages?: KitManifestPackages;
  /** The targets every component is built for. */
  targets: TargetName[];
  /**
   * The stylings the components are built with, in application order: each
   * styling extension's name and the kind of class it contributes.
   */
  styling: KitManifestStyling[];
  /** The BEM extension's options, every default filled; `bem` in `styling`. */
  bem?: KitManifestBem;
  /**
   * The SUIT CSS extension's options, every default filled; `suit` in
   * `styling`.
   */
  suit?: KitManifestSuit;
  /**
   * What every naming convention of the kit receives, `root` filled with
   * its default; present when `bem` or `suit` is in `styling`.
   */
  naming?: KitManifestNaming;
  /**
   * The Tailwind extension's options, every default filled; `tailwind` in
   * `styling`.
   */
  tailwind?: KitManifestTailwind;
  /** The Svelte extension's options, every default filled; `svelte` in `targets`. */
  svelte?: KitManifestSvelte;
  /** How each component links its stylesheet (the kit configuration's). */
  stylesheetLink: KitStylesheetLink;
  /**
   * The stylesheet language the build emitted. Under `'vanilla-extract'`
   * each stylesheet is a TypeScript module, `<Name>.css.ts`, which a
   * consumer's vanilla-extract build extracts the CSS of.
   */
  stylingLanguage: "css" | "scss" | "less" | "vanilla-extract";
  /** How the build wrote nested styles in a `css` kit. */
  stylingNesting: "flat" | "native";
  /**
   * Whether the build wrote stylesheets whose classes are global names or
   * CSS Modules stylesheets (`<Name>.module.css`), whose classes each
   * component reads from the stylesheet it imports.
   */
  stylingClassScope: "global" | "module";
  /**
   * How a component links a stylesheet whose classes it reads from the
   * link, as the class scope describes it: the binding a script imports the
   * classes as, and the attribute a style block takes. Absent under the
   * global scope, whose components link a stylesheet for its side effect.
   * `add` writes a copy's link in this form, and makes no copy without one.
   */
  classScopeLink?: {
    binding?: { form: "default" | "namespace"; name: string };
    styleBlockAttribute?: string;
  };
  /**
   * Where the build placed each component's stylesheet. When the targets'
   * placements differ, {@link targetStylesheetPlacements} gives each one's,
   * and this is the first target's.
   */
  stylesheetPlacement: StylesheetPlacement;
  /**
   * Each target's placement, by target, recorded when the targets'
   * placements differ, such as `{ react: 'separate-file', vue: 'in-file' }`.
   * A reader takes a target's placement from here when it is present, and
   * from {@link stylesheetPlacement} otherwise.
   */
  targetStylesheetPlacements?: Partial<Record<TargetName, StylesheetPlacement>>;
  /**
   * The Sass load paths the kit's stylesheets compile against, relative to
   * the kit root, which a copied stylesheet may still need; one in another
   * package of the kit names that package.
   */
  loadPaths: Array<string | KitManifestLoadPath>;
  /** The file name of a consumer's settings for the kit. */
  consumerConfiguration: string;
  /** How consumers may own the components (see the kit configuration). */
  ownership: AddOwnership;
  /** Lines the consumer command prints after a successful `add`. */
  notes: string[];
  /**
   * The cascade layer the components' rules are wrapped in, the layer
   * order, and the layer a copied stylesheet moves its rules to. Absent
   * when the kit wraps its rules in no layer.
   */
  stylingLayer?: KitManifestStylingLayer;
  /** The components, generated and hand-written, by name. */
  components: Record<string, KitManifestComponent>;
  /** The shared modules, in configuration order. */
  shared: KitManifestSharedModule[];
  /**
   * The kit's base stylesheet, which every component's face and page links
   * ahead of its own stylesheet: the shared module it belongs to, by name,
   * and its file among the module's files, relative to the root of the
   * module's package - the module itself, or a file of a directory module.
   * A consumer copies or imports it with the first component they add.
   * Absent when the kit has none.
   */
  baseStylesheet?: KitManifestBaseStylesheet;
  /**
   * For a kit delivered in several stylings, the name of the default one,
   * which the manifest's own keys describe.
   */
  defaultStyling?: string;
  /**
   * For a kit delivered in several stylings, each by name, in the kit's
   * order. The default styling's entry is empty, since the manifest's own
   * keys describe it; every other entry holds, for its styling, the keys of
   * {@link KitManifestStylingDelivery}, which stand in place of the
   * manifest's own. A component a styling leaves out is absent from that
   * styling's `components`.
   */
  stylings?: Record<string, Partial<KitManifestStylingDelivery>>;
  /**
   * For a kit delivered in several stylings, the keys of the manifest that
   * are one styling's: a reader takes each of them from the styling's entry
   * of `stylings` alone, where a key the entry leaves out is absent for
   * that styling, and every other key from the manifest itself.
   */
  stylingKeys?: string[];
}

/**
 * The keys of a {@link KitManifest} that describe the kit whichever styling
 * is read. Every other key is one styling's, so a key the manifest gains is
 * recorded per styling unless it is listed here.
 */
export const KIT_MANIFEST_KIT_KEYS = [
  "format",
  "generator",
  "kit",
  "packages",
  "targets",
  "svelte",
  "consumerConfiguration",
  "defaultStyling",
  "stylings",
  "stylingKeys",
] as const satisfies readonly (keyof KitManifest)[];

/**
 * What a {@link KitManifest} records per styling of a kit delivered in
 * several: every key but the kit's own ({@link KIT_MANIFEST_KIT_KEYS}).
 */
export type KitManifestStylingDelivery = Omit<
  KitManifest,
  (typeof KIT_MANIFEST_KIT_KEYS)[number]
>;

/** The cascade layer a {@link KitManifest}'s components are styled in. */
export interface KitManifestStylingLayer {
  /** The layer the components' rules are wrapped in. */
  name: string;
  /** The full layer order the stylesheets declare, when the kit states one. */
  order?: string[];
  /** The layer a copied stylesheet moves its rules to, when the kit names one. */
  owned?: string;
  /**
   * In an `scss` kit with an `order`, the generated module holding the
   * order statement, which every emitted stylesheet loads first so the
   * statement compiles ahead of what the stylesheet's other modules emit:
   * one in each directory the build writes stylesheets into, each loaded by
   * the stylesheets beside it. A copied stylesheet needs a copy of it.
   */
  orderModules?: KitManifestFile[];
}

/** One styling a {@link KitManifest}'s components are built with. */
export interface KitManifestStyling {
  /** The styling extension's name. */
  name: StylingName;
  /**
   * The kind of class the extension contributes: `'semantic'` classes name
   * what an element is, and a stylesheet selects on them; `'utility'`
   * classes each apply one declaration.
   */
  classKind: "semantic" | "utility";
}

/** The BEM extension's options as a {@link KitManifest} records them. */
export interface KitManifestBem {
  /** The separator between block and element. */
  elementSeparator: string;
  /** The separator before a modifier. */
  modifierSeparator: string;
  /**
   * How a state is written: as a modifier of its node, or as a class of
   * its own.
   */
  state: "modifier" | "class";
  /** What a state's class starts with; present under `state: 'class'`. */
  statePrefix?: string;
  /** The case of each part of a name. */
  casing: Record<"block" | "element" | "modifier" | "state", NameCasing>;
  /** Whether classes are literal strings or `bem(...)` calls. */
  mode: BemMode;
  /** The package `bem(...)` is imported from under `'runtime'`. */
  importSource: string;
}

/** The SUIT CSS extension's options as a {@link KitManifest} records them. */
export interface KitManifestSuit {
  /** The case of each part of a name. */
  casing: Record<
    "componentName" | "descendantName" | "modifier" | "state",
    NameCasing
  >;
}

/** What every naming convention of a kit receives, as a {@link KitManifest} records it. */
export interface KitManifestNaming {
  /** The word put in front of every component's name, when the kit sets one. */
  namespace?: string;
  /** When a component's root element is named without a name of its own. */
  root: NamingRoot;
}

/** The Tailwind extension's options as a {@link KitManifest} records them. */
export interface KitManifestTailwind {
  /**
   * Whether the utilities pass through as classes, are converted to styles,
   * or are written as `@apply` statements in the components' stylesheets.
   */
  output: TailwindOutput;
  /** The selector `dark:` utilities follow under `output: 'styles'`, when set. */
  darkSelector?: string;
  /** Whether authored styles are converted into utility classes. */
  convertStyles: boolean;
  /**
   * The stylesheet the components' `@apply` statements resolve against, as
   * their `@reference` names it, or `false` when they name none. Recorded
   * when the kit writes `@apply` statements: under `output: 'apply'` or
   * `unconvertible: 'apply'`.
   */
  reference?: string | false;
  /**
   * What happens to a utility `output: 'styles'` cannot convert, recorded
   * when it is not an error: it stays a class, or is written as an `@apply`
   * statement. Either way the components need a Tailwind build.
   */
  unconvertible?: "keep-class" | "apply";
  /**
   * Recorded as `'keep-style'` when a style `convertStyles` cannot write as
   * utilities stays a stylesheet rule.
   */
  unconvertedStyles?: "keep-style";
  /**
   * The function the built components pass class sources through, recorded
   * when the kit sets one: the module they import it from and its name. A
   * project the components are copied into needs that module.
   */
  classMerge?: { importSource: string; name: string };
  /**
   * What the kit's utilities were compiled with, recorded when the kit
   * converts through the installed `tailwindcss`, reads its styles' theme
   * variables through it, or asks it which classes are utilities: the
   * theme stylesheet's kit-relative path when it has
   * one, and whether each element carries a reset from Tailwind's
   * preflight.
   */
  compiler?: { theme?: string; preflightReset?: boolean };
  /**
   * Recorded as `true` when composed utilities are written as plain
   * declarations where they sit in one rule.
   */
  plainComposition?: true;
  /**
   * Recorded when utilities are read from class strings: `true`, or the
   * classes that stay the kit's own.
   */
  classSource?: true | { except: string[] };
}

/** The Svelte extension's options as a {@link KitManifest} records them. */
export interface KitManifestSvelte {
  /** The Svelte dialect the components are written in. */
  mode: SvelteMode;
}

/** The packages of a kit built into several, by what each holds. */
export interface KitManifestPackages {
  /** The kit root's package: the shared modules the components import. */
  kit: string;
  /** The package of the component stylesheets. */
  styles: string;
  /** Each target's package. */
  targets: Partial<Record<TargetName, string>>;
}

/** A Sass load path in another package of the kit. */
export interface KitManifestLoadPath {
  /** The package the directory lies in. */
  package: string;
  /** The directory, relative to that package's root. */
  path: string;
}

/** One component of a {@link KitManifest}. */
export interface KitManifestComponent {
  /** The name in kebab case, such as `'dialog-trigger'`. */
  kebabName: string;
  /** A compound root's parts, by component name. */
  parts?: string[];
  /** The compound a part belongs to. */
  partOf?: string;
  /** The component's built files, per target it is built for. */
  files: Partial<Record<TargetName, KitManifestTargetFiles>>;
}

/** A component's built files for one target. */
export interface KitManifestTargetFiles {
  /** The component module, or the html target's page. */
  component: KitManifestFile;
  /** The stylesheet the build emitted beside it, when it emitted one. */
  stylesheet?: KitManifestFile;
  /**
   * The stylesheet compiled to CSS, for a consumer who owns the component
   * and not its stylesheet; the stylesheet itself in a `css` kit. An `scss`
   * kit's build compiles it under `stylesheetLink: 'both'` or a declared
   * `ownership: 'partial'`.
   */
  css?: KitManifestFile;
  /** Under `stylesheetLink: 'both'`, the component's linked module. */
  linked?: KitManifestFile;
  /**
   * The components whose stylesheets this one links ahead of its own after
   * the kit's base stylesheet, by name, in cascade order: on the html
   * target the components its page renders and the ones its template
   * declares, on a scripted target the declared ones, each with what it
   * depends on, and only those with a stylesheet. Absent when there are
   * none. A consumer who copies the component copies their stylesheets, or
   * imports them from the package, and links them in this order.
   */
  stylesheetDependencies?: string[];
  /**
   * The files the component reaches through relative imports that are no
   * component's own pieces, such as a hand-written driver's helper modules,
   * each imports first. A consumer who copies the component copies them.
   */
  helpers?: KitManifestFile[];
}

/** One built or shared file of a {@link KitManifest}. */
export interface KitManifestFile {
  /**
   * The package the file lies in, when it is another package of the kit
   * than the one holding the manifest.
   */
  package?: string;
  /** The file, relative to the root of its package. */
  path: string;
  /** The specifier the package publishes the file under, when it does. */
  import?: string;
  /**
   * The specifiers the file imports, as written: module imports, sass
   * `@use`, `@forward` and `@import`, a stylesheet's `url(...)` references
   * to files in the kit (relative paths, without a query or fragment), and
   * an html page's stylesheet links.
   */
  imports: string[];
}

/** The base stylesheet of a {@link KitManifest}. */
export interface KitManifestBaseStylesheet {
  /** The name of the shared module the stylesheet belongs to. */
  module: string;
  /** The stylesheet, relative to the root of the module's package. */
  path: string;
}

/** One shared module of a {@link KitManifest}. */
export interface KitManifestSharedModule {
  /** The name a consumer's settings place and own the module by. */
  name: string;
  /**
   * The package the module lies in, when it is another package of the kit
   * than the one holding the manifest; its files lie there too.
   */
  package?: string;
  /** The file or directory, relative to the root of its package. */
  source: string;
  /**
   * The bare specifier the package publishes the module under, when one
   * names it whole: the file's own, or for a directory the one its modules
   * are imported below (a pattern export) or its index module's. A
   * directory exported file by file has none; its files carry theirs.
   */
  import?: string;
  /** What a consumer who owns the module copies. */
  copy: SharedModuleCopy;
  /** The module's files, those the configuration excludes left out. */
  files: KitManifestFile[];
}

/** One component's built files for one target, as the build saw them. */
export interface BuiltComponentFiles {
  /** The component module or page, absolute. */
  component: string;
  /** The emitted stylesheet, absolute. */
  stylesheet?: string;
  /** The compiled stylesheet, absolute. */
  css?: string;
  /** The linked module, absolute. */
  linked?: string;
  /** The components whose stylesheets it links ahead of its own, in order. */
  stylesheetDependencies?: string[];
}

/** What {@link createKitManifest} needs from the build. */
export interface KitManifestInput {
  kitDirectory: string;
  configuration: KitConfiguration;
  /** The configuration's file, as warnings name it; `scaffold-ui-kit.ts` by default. */
  configurationName?: string;
  /** Each component's files per target, keyed by component name. */
  components: Map<string, Partial<Record<TargetName, BuiltComponentFiles>>>;
  /**
   * Each compound root's parts, keyed by component name: a template's
   * `parts`, or the configuration's for a root with no template.
   */
  parts: Map<string, string[]>;
  /**
   * The layer order modules the build wrote for the manifest's targets,
   * absolute: in an `scss` kit with a `stylingLayer.order`, one in each
   * directory it wrote component stylesheets into.
   */
  layerOrderModules?: string[];
  /**
   * For a kit built into several packages, its layout and the target whose
   * package the manifest is written into.
   */
  packages?: { layout: KitLayout; target: ScriptedTargetName };
  /**
   * Where the targets were built, relative to the kit root: `dist`, or one
   * styling's directory in a kit delivered in several.
   */
  distDirectory?: string;
  /**
   * Hands the pieces no export reaches back as
   * {@link KitManifestResult.exportGaps} instead of reporting them as
   * errors, for a build of several stylings to report every styling's
   * together with {@link exportGapErrors}.
   */
  deferExportGaps?: boolean;
}

/** Pieces no export of one `package.json` reaches, and an export that would. */
export interface ExportGap {
  /** The `package.json`, relative to the kit root. */
  label: string;
  /** An export that reaches the pieces, as its key and its value. */
  suggestion: [string, string];
  /** The pieces, relative to the package. */
  paths: string[];
}

/**
 * What a declared `add.ownership: 'partial'` finds missing from a kit's
 * exports, for one build of its components.
 */
export interface ExportGaps {
  /** The `package.json` holding the manifest, relative to the kit root. */
  label: string;
  /** Its package's name. */
  packageName: string;
  /** Its directory, absolute. */
  directory: string;
  /** Its `exports`, as written. */
  exportsField: PackageExports;
  /** The pieces no export reaches, by the export that would. */
  gaps: ExportGap[];
  /**
   * Each target's pieces in the kit root package, and the entries the
   * scaffolder publishes them under; none for a kit built into packages.
   */
  targets: Array<{ pieces: string[]; exports: Record<string, string> }>;
}

/** The manifest, or the problems that keep the build from writing it. */
export interface KitManifestResult {
  manifest: KitManifest;
  errors: string[];
  /** What the build warns of without failing. */
  warnings: string[];
  /**
   * Under {@link KitManifestInput.deferExportGaps}, the pieces no export
   * reaches, which fail the build as errors do.
   */
  exportGaps?: ExportGaps;
}

/** The fields of a kit's `package.json` the manifest reads. */
interface KitPackage {
  name?: string;
  version?: string;
  exports?: PackageExports;
  files?: unknown;
}

/**
 * The manifest's record of how a component links a stylesheet it reads its
 * classes from, taken from the class scope's description; nothing under a
 * scope that binds no classes.
 */
function classScopeLinkOf(
  configuration: KitConfiguration,
): Pick<KitManifest, "classScopeLink"> {
  // The scope a stylesheet language brings is described the same way as
  // one the kit selects. Its links are read as the targets write them: the
  // import a script binds, and the attribute of the scoped style block a
  // target declares for it.
  const links = classScopeOf(configuration)?.links ?? [];
  const binding = links.find((link) => link.kind === "binding");
  const blocks = links.flatMap((link) =>
    link.kind === "scoped-block" ? [link.block] : [],
  );
  const styleBlock = everyTargetExtension()
    .filter(isTargetExtension)
    .flatMap((target) =>
      blocks.flatMap(
        (block) => target.stylesheetLinks?.scopedBlocks?.[block] ?? [],
      ),
    )[0];
  if (binding === undefined && styleBlock === undefined) {
    return {};
  }
  return {
    classScopeLink: {
      ...(binding === undefined
        ? {}
        : { binding: { form: binding.form, name: binding.name } }),
      ...(styleBlock === undefined
        ? {}
        : { styleBlockAttribute: styleBlock.attribute }),
    },
  };
}

/**
 * Builds the kit manifest from what the build wrote, and settles how the
 * kit's consumers may own its components.
 *
 * A declared `ownership` is recorded as declared; a declared `'partial'`
 * with a piece no export reaches is an error per suggested export. Left
 * out, the manifest records `'partial'` only when every piece a consumer can
 * leave in the package has an `import`, and `'full'` otherwise, warning of
 * each gap. Also reported as errors: a part that names no component of the
 * kit, belongs to two compounds or has parts of its own, and, under a
 * declared ownership, a `package.json` `files` that leaves the manifest out
 * (a warning otherwise), and likewise a `files` that leaves out a shared
 * module, which the consumer command copies from the published package. A
 * shared module whose source does not exist is a warning and left out.
 *
 * @param input - The kit, its configuration, and the build's components.
 * @returns The manifest, the errors and the warnings; the manifest is
 *   written only when there are no errors.
 */
export function createKitManifest(input: KitManifestInput): KitManifestResult {
  const { kitDirectory, configuration } = input;
  const configurationName = input.configurationName ?? "scaffold-ui-kit.ts";
  const errors: string[] = [];
  const warnings: string[] = [];
  const kitPackage = readKitPackage(kitDirectory);
  const layout = input.packages?.layout;
  // The packages a file may lie in, and the one holding the manifest.
  const packages: ManifestPackage[] =
    layout === undefined
      ? [
          {
            name: kitPackage.name ?? configuration.name,
            directory: resolve(kitDirectory),
            packageJson: kitPackage,
          },
        ]
      : layout.packages;
  const own: ManifestPackage =
    layout === undefined
      ? packages[0]
      : layout.targets.get(input.packages!.target)!;
  const kitName = layout === undefined ? own.name : layout.kitName;
  const manifestTargets =
    layout === undefined
      ? configuration.targets
      : [input.packages!.target as TargetName];
  // A component of a CSS Modules kit reads its classes from its own
  // stylesheet, so the two are copied together: the kit is built for full
  // ownership.
  const declared =
    configuration.add?.ownership ??
    (configuration.stylingClassScope === "module" ||
    configuration.stylingLanguage === "vanilla-extract"
      ? "full"
      : undefined);
  // A target that keeps its styles in its components' own files publishes
  // them as under 'component'.
  const linksBothOn = (target: TargetName): boolean =>
    stylesheetLinkOf(configuration, target) === "both";
  const packageJsonLabel = (entry: ManifestPackage): string =>
    toPosixPath(relative(kitDirectory, join(entry.directory, "package.json")));
  // A file's package and path there; one outside every package is an error.
  const locate = (
    path: string,
  ): { package: ManifestPackage; path: string } | undefined => {
    const found = packageOfPath(packages, path);
    if (found === undefined) {
      errors.push(
        `${toPosixPath(relative(kitDirectory, path))}: error: lies outside the kit root and every package of the kit, so no package publishes it`,
      );
    }
    return found;
  };
  // The files of other packages the manifest points at, for the check
  // that their packages publish them.
  const referenced = new Map<ManifestPackage, Set<string>>();
  const describeIn = (
    found: { package: ManifestPackage; path: string },
    absolutePath: string,
    importable: boolean,
  ): KitManifestFile => {
    const specifier = importable
      ? importOf(
          found.package.name,
          found.package.packageJson.exports,
          found.path,
        )
      : undefined;
    if (found.package !== own) {
      referenced.set(
        found.package,
        (referenced.get(found.package) ?? new Set()).add(found.path),
      );
    }
    return {
      ...(found.package === own ? {} : { package: found.package.name }),
      path: found.path,
      ...(specifier === undefined ? {} : { import: specifier }),
      imports: importsOf(absolutePath),
    };
  };
  // The leavable pieces no export reaches, grouped by the package.json
  // that would publish them and an export that would.
  const gaps = new Map<string, ExportGap>();
  const recordGap = (
    entry: ManifestPackage,
    path: string,
    suggestion: [string, string],
  ): void => {
    const label = packageJsonLabel(entry);
    const key = `${label}\u0000${suggestion.join("\u0000")}`;
    const gap = gaps.get(key) ?? { label, suggestion, paths: [] };
    if (!gap.paths.includes(path)) gap.paths.push(path);
    gaps.set(key, gap);
  };
  // The pieces of each target the kit root package holds, and the
  // directories its compiled stylesheets were written into.
  const rootPieces = new Map<TargetName, string[]>();
  const stylesheetDirectories = new Map<TargetName, Set<string>>();
  const packageNamed = (name: string | undefined): ManifestPackage =>
    packages.find((entry) => entry.name === name) ?? own;
  // Component stylesheets the build did not compile for consumers.
  const uncompiled = new Set<string>();

  const membership = compoundMembership(
    input.parts,
    new Set(input.components.keys()),
  );
  errors.push(...membership.errors);

  // Every component's own pieces, per target, so a helper is told apart.
  const piecesOf = new Map<TargetName, Set<string>>();
  for (const perTarget of input.components.values()) {
    for (const [target, built] of Object.entries(perTarget) as Array<
      [TargetName, BuiltComponentFiles | undefined]
    >) {
      if (built === undefined) continue;
      const pieces = piecesOf.get(target) ?? new Set<string>();
      for (const path of [
        built.component,
        built.stylesheet,
        built.css,
        built.linked,
      ]) {
        if (path !== undefined) pieces.add(resolve(path));
      }
      piecesOf.set(target, pieces);
    }
  }

  const components: Record<string, KitManifestComponent> = {};
  for (const name of [...input.components.keys()].sort()) {
    const perTarget = input.components.get(name)!;
    const files: Partial<Record<TargetName, KitManifestTargetFiles>> = {};
    for (const target of manifestTargets) {
      const built = perTarget[target];
      if (built === undefined) {
        continue;
      }
      let located = true;
      const describe = (path: string): KitManifestFile => {
        const found = locate(path);
        if (found === undefined) {
          located = false;
          return { path: toPosixPath(path), imports: [] };
        }
        return describeIn(found, path, target !== "html");
      };
      const entry: KitManifestTargetFiles = {
        component: describe(built.component),
      };
      if (built.stylesheet !== undefined) {
        entry.stylesheet = describe(built.stylesheet);
      }
      if (built.css !== undefined) {
        entry.css = describe(built.css);
      }
      if (built.linked !== undefined) {
        entry.linked = describe(built.linked);
      }
      if (
        built.stylesheetDependencies !== undefined &&
        built.stylesheetDependencies.length > 0
      ) {
        entry.stylesheetDependencies = [...built.stylesheetDependencies];
      }
      const helpers = helpersOf(
        built.component,
        layout === undefined
          ? join(kitDirectory, input.distDirectory ?? "dist", target)
          : join(own.directory, "dist"),
        piecesOf.get(target) ?? new Set(),
      ).map((path) => describe(path));
      if (helpers.length > 0) {
        entry.helpers = helpers;
      }
      // A consumer imports from the package what they leave in it; the html
      // target has no module to import, so its consumers copy everything.
      if (target !== "html" && located) {
        const componentPackage = packageNamed(entry.component.package);
        const componentExport = suggestedExport(
          entry.component.path,
          target,
          linksBothOn(target) && layout === undefined,
        );
        if (layout === undefined) {
          const pieces = rootPieces.get(target) ?? [];
          pieces.push(entry.component.path);
          if (entry.css !== undefined) {
            pieces.push(entry.css.path);
            const directories =
              stylesheetDirectories.get(target) ?? new Set<string>();
            directories.add(posix.dirname(entry.css.path));
            stylesheetDirectories.set(target, directories);
          }
          rootPieces.set(target, pieces);
        }
        if (entry.component.import === undefined) {
          recordGap(componentPackage, entry.component.path, componentExport);
        }
        if (entry.css !== undefined && entry.css.import === undefined) {
          // An SFC target's export of its directory reaches a sheet beside
          // the component too.
          const besideSingleFileComponent =
            (target === "vue" || target === "svelte") &&
            entry.css.package === entry.component.package &&
            posix.dirname(entry.css.path) ===
              posix.dirname(entry.component.path);
          recordGap(
            packageNamed(entry.css.package),
            entry.css.path,
            besideSingleFileComponent
              ? componentExport
              : suggestedExport(
                  entry.css.path,
                  target,
                  linksBothOn(target) && layout === undefined,
                ),
          );
        } else if (entry.stylesheet !== undefined && entry.css === undefined) {
          uncompiled.add(entry.stylesheet.path);
        }
      }
      files[target] = entry;
    }
    components[name] = {
      kebabName: kebabCase(name),
      ...(membership.parts.has(name)
        ? { parts: membership.parts.get(name) }
        : {}),
      ...(membership.partOf.has(name)
        ? { partOf: membership.partOf.get(name) }
        : {}),
      files,
    };
  }

  const authoredModules = configuration.add?.shared ?? [];
  const namings = sharedModuleNames(authoredModules);
  const shared: KitManifestSharedModule[] = [];
  // The shared modules a package's "files" would leave unpublished.
  const unpublished: Array<{
    holder: ManifestPackage;
    name: string;
    source: string;
  }> = [];
  authoredModules.forEach((sharedModule, index) => {
    const sourcePath = join(kitDirectory, sharedModule.source);
    if (!existsSync(sourcePath)) {
      warnings.push(
        `${configurationName}: warning: add.shared[${index}] names '${sharedModule.source}', which does not exist in the kit; it is left out of the manifest`,
      );
      return;
    }
    const found = packageOfPath(packages, sourcePath);
    if (found === undefined) {
      errors.push(
        `${configurationName}: error: add.shared[${index}] names '${sharedModule.source}', which lies outside the kit root and every package of the kit`,
      );
      return;
    }
    const naming = namings[index];
    if (naming.collided !== undefined) {
      warnings.push(
        `${configurationName}: warning: add.shared[${index}] takes the name '${naming.name}', since another shared module is named '${naming.collided}'; give it a 'name' of its own`,
      );
    }
    const { entry, isDirectory, unreached } = describeSharedModule(
      found.package,
      found.package === own ? undefined : found.package.name,
      { ...sharedModule, source: found.path },
      naming.name,
    );
    if (found.package !== own) {
      referenced.set(
        found.package,
        new Set([
          ...(referenced.get(found.package) ?? []),
          ...entry.files.map((file) => file.path),
        ]),
      );
    }
    const suggestion = suggestedSharedExport(
      entry.name,
      entry.source,
      isDirectory,
      entry.files.map((file) => file.path),
    );
    for (const path of unreached) {
      recordGap(found.package, path, suggestion);
    }
    // The consumer command copies the module from the published package,
    // which holds it only when "files" does. Another package's files are
    // checked with everything else the manifest points at there.
    const listedFiles = found.package.packageJson.files;
    if (
      found.package === own &&
      Array.isArray(listedFiles) &&
      entry.files.some((file) => !isCoveredByFiles(listedFiles, file.path))
    ) {
      unpublished.push({
        holder: found.package,
        name: entry.name,
        source: entry.source,
      });
    }
    shared.push(entry);
  });
  for (const { holder, name, source } of unpublished) {
    warnings.push(
      `${packageJsonLabel(holder)}: warning: "files" leaves out ${source}, the shared module '${name}', so the published package does not hold what the kit's consumer command copies; add ${JSON.stringify(source)} to "files"`,
    );
  }

  // Every leavable piece has an import, or the consumers copy them all.
  const ownership: AddOwnership =
    declared ?? (gaps.size === 0 && uncompiled.size === 0 ? "partial" : "full");
  const failsOnGaps = declared === "partial";
  let exportGaps: ExportGaps | undefined;
  if (failsOnGaps && gaps.size > 0) {
    // Each target's pieces in the kit root and the entries the scaffolder
    // publishes them under; a kit built into packages has the build write
    // its target packages' exports, so only the gaps are named.
    const distDirectory = input.distDirectory ?? "dist";
    const styling = distDirectory.replace(/^dist\/?/, "");
    exportGaps = {
      label: packageJsonLabel(own),
      packageName: own.name,
      directory: own.directory,
      exportsField: own.packageJson.exports,
      gaps: [...gaps.values()],
      targets: [...rootPieces].map(([target, pieces]) => {
        const directories = stylesheetDirectories.get(target);
        return {
          pieces,
          exports: kitExportsOf({
            targets: [target],
            linksBoth: linksBothOn(target),
            // Only stylesheets written beside the components are reached
            // through the target's own entry; others, such as a shared
            // compiled directory, take the export suggested for them.
            stylesheets:
              directories !== undefined &&
              [...directories].every(
                (directory) => directory === `${distDirectory}/${target}`,
              ),
            ...(styling === "" ? {} : { styling }),
          }),
        };
      }),
    };
    if (!input.deferExportGaps) {
      errors.push(...exportGapErrors([exportGaps]));
    }
  } else if (declared === undefined) {
    for (const { label, suggestion, paths } of gaps.values()) {
      warnings.push(
        `${label}: warning: no export reaches ${listedPaths(paths)}; for example, add ${formatExport(suggestion)} to "exports"`,
      );
    }
  }
  if (declared === undefined && uncompiled.size > 0) {
    const paths = [...uncompiled];
    warnings.push(
      `${configurationName}: warning: ${paths.length} component stylesheet${paths.length === 1 ? " is" : "s are"} not compiled to CSS for consumers (${paths.slice(0, 3).join(", ")}${paths.length > 3 ? " and more" : ""}); the build compiles them under stylesheetLink "both" or a declared add.ownership of "partial"`,
    );
  }
  if (declared === undefined && (gaps.size > 0 || uncompiled.size > 0)) {
    warnings.push(
      'package.json: note: not every piece a consumer could leave in the package is exported, so the manifest records ownership "full" and the kit\'s consumers copy every piece of a component. Export each piece and set add.ownership to "partial" to let a consumer own part of one, or set "full" to say so and silence these warnings.',
    );
  }

  // A consumer who owns only a stylesheet imports the component from the
  // package; a component that links its own stylesheet loads the kit's
  // sheet beside their copy.
  const linksOwnStylesheet =
    (configuration.stylesheetLink ?? "component") === "component";
  const hasLinkedStylesheets = Object.values(components).some((component) =>
    Object.entries(component.files).some(
      ([target, files]) => target !== "html" && files?.stylesheet !== undefined,
    ),
  );
  if (ownership === "partial" && linksOwnStylesheet && hasLinkedStylesheets) {
    // A kit that declares no ownership is told why the manifest records
    // partial, and how to choose full instead.
    const inferred = declared === undefined;
    warnings.push(
      `${configurationName}: warning: ${inferred ? 'every piece is exported, so the manifest records add.ownership "partial"; ' : ""}under add.ownership "partial" with stylesheetLink "component", a consumer who owns only a component's stylesheet imports the component from the package, which loads the kit's stylesheet too, beside their copy${configuration.stylingLayer !== undefined && typeof configuration.stylingLayer !== "string" && configuration.stylingLayer.owned !== undefined ? " (the copy's rules win in the owned layer, but both load)" : ""}; set stylesheetLink to "both" so the package offers the component unlinked${inferred ? ', or set add.ownership to "full" to have a consumer copy a component with its stylesheet' : ""}`,
    );
  }

  if (
    Array.isArray(own.packageJson.files) &&
    !isCoveredByFiles(own.packageJson.files, KIT_MANIFEST_PATH)
  ) {
    (declared === undefined ? warnings : errors).push(
      `${packageJsonLabel(own)}: ${declared === undefined ? "warning" : "error"}: "files" leaves out ${KIT_MANIFEST_PATH}, which the kit's consumer command reads; add "dist"`,
    );
  }
  // A file another package holds is published only if its "files" has it.
  for (const [entry, paths] of referenced) {
    const listedFiles = entry.packageJson.files;
    if (!Array.isArray(listedFiles)) continue;
    const left = [...paths].filter(
      (path) => !isCoveredByFiles(listedFiles, path),
    );
    if (left.length === 0) continue;
    (declared === undefined ? warnings : errors).push(
      `${packageJsonLabel(entry)}: ${declared === undefined ? "warning" : "error"}: "files" leaves out ${left.slice(0, 3).join(", ")}${left.length > 3 ? ` and ${left.length - 3} more` : ""}, which the components and their consumer command use; add ${left.length === 1 ? "it" : "them"} or a directory above`,
    );
  }

  const loadPaths = (configuration.loadPaths ?? []).map(
    (path): string | KitManifestLoadPath => {
      const normalized = posix
        .normalize(path.replace(/\\/g, "/"))
        .replace(/\/+$/, "");
      if (layout === undefined) {
        return normalized;
      }
      const found = packageOfPath(
        packages,
        join(kitDirectory, normalized, ".load-path"),
      );
      if (found === undefined) {
        errors.push(
          `${configurationName}: error: loadPaths names '${path}', which lies outside the kit root and every package of the kit`,
        );
        return normalized;
      }
      const directory = posix.dirname(found.path);
      return found.package === own
        ? directory
        : { package: found.package.name, path: directory };
    },
  );

  const layer = configuration.stylingLayer;
  const orderModules = (input.layerOrderModules ?? []).flatMap((path) => {
    const found = locate(path);
    return found === undefined ? [] : [describeIn(found, path, true)];
  });
  const stylingLayer: KitManifestStylingLayer | undefined =
    layer === undefined
      ? undefined
      : typeof layer === "string"
        ? { name: layer }
        : {
            name: layer.name,
            ...(layer.order === undefined ? {} : { order: layer.order }),
            ...(layer.owned === undefined ? {} : { owned: layer.owned }),
            ...(orderModules.length === 0 ? {} : { orderModules }),
          };

  return {
    manifest: {
      format: KIT_MANIFEST_FORMAT,
      generator: { name: "scaffold-ui-kit", version: ownVersion() },
      kit: {
        name: kitName,
        ...(kitPackage.version === undefined
          ? {}
          : { version: kitPackage.version }),
      },
      ...(layout === undefined
        ? {}
        : {
            packages: {
              kit: layout.kit.name,
              styles: layout.styles.name,
              targets: Object.fromEntries(
                [...layout.targets].map(([target, entry]) => [
                  target,
                  entry.name,
                ]),
              ),
            },
          }),
      targets: [...manifestTargets],
      styling: stylingExtensionsOf(configuration).map((extension) => ({
        name: extension.key as StylingName,
        classKind: extension.classKind,
      })),
      ...extensionBlocksOf(configuration, manifestTargets),
      stylesheetLink: configuration.stylesheetLink ?? "component",
      stylingLanguage: configuration.stylingLanguage ?? "css",
      stylingNesting: configuration.stylingNesting ?? "flat",
      stylingClassScope: configuration.stylingClassScope ?? "global",
      ...classScopeLinkOf(configuration),
      ...stylesheetPlacementEntries(configuration, manifestTargets),
      loadPaths,
      consumerConfiguration:
        configuration.add?.consumerConfiguration ??
        defaultConsumerConfiguration(kitName),
      ownership,
      notes: configuration.add?.notes ?? [],
      ...(stylingLayer === undefined ? {} : { stylingLayer }),
      components,
      shared,
      ...baseStylesheetEntry(kitDirectory, configuration, shared, packages),
    },
    errors,
    warnings,
    ...(input.deferExportGaps && exportGaps !== undefined
      ? { exportGaps }
      : {}),
  };
}

/**
 * The manifest's `stylesheetPlacement`, and under it each target's when the
 * targets' placements differ: the placement they share, or else the first
 * target's.
 */
function stylesheetPlacementEntries(
  configuration: KitConfiguration,
  targets: readonly TargetName[],
): Pick<KitManifest, "stylesheetPlacement" | "targetStylesheetPlacements"> {
  const placements = targets.map(
    (target) => [target, stylesheetPlacementOf(configuration, target)] as const,
  );
  const distinct = new Set(placements.map(([, placement]) => placement));
  if (distinct.size <= 1) {
    return {
      stylesheetPlacement:
        placements[0]?.[1] ?? stylesheetPlacementOf(configuration, "html"),
    };
  }
  return {
    stylesheetPlacement: placements[0][1],
    targetStylesheetPlacements: Object.fromEntries(placements),
  };
}

/**
 * The manifest's `baseStylesheet`: the shared module the kit's base
 * stylesheet belongs to and its file there, when the manifest lists that
 * module with the file.
 */
function baseStylesheetEntry(
  kitDirectory: string,
  configuration: KitConfiguration,
  shared: readonly KitManifestSharedModule[],
  packages: readonly ManifestPackage[],
): Pick<KitManifest, "baseStylesheet"> {
  const name = baseStylesheetModuleName(configuration);
  if (name === undefined || configuration.baseStylesheet === undefined) {
    return {};
  }
  const found = packageOfPath(
    packages,
    join(kitDirectory, configuration.baseStylesheet),
  );
  const sharedModule = shared.find((entry) => entry.name === name);
  const file = sharedModule?.files.find((entry) => entry.path === found?.path);
  return file === undefined
    ? {}
    : { baseStylesheet: { module: name, path: file.path } };
}

/**
 * The options of the `tailwind` block that work through the installed
 * `tailwindcss`, as the manifest records them: `compiler` where the build
 * loads one, `plainComposition` where it applies and `classSource` when
 * set. A kit that sets none of them records nothing.
 */
function manifestCompilerOptions(
  tailwind: NonNullable<KitConfiguration["tailwind"]>,
): Pick<KitManifestTailwind, "compiler" | "plainComposition" | "classSource"> {
  const converts = (tailwind.output ?? "classes") === "styles";
  const reads =
    tailwind.classSource !== undefined && tailwind.classSource !== false;
  const requested = tailwind.compiler;
  const loads =
    requested !== undefined &&
    requested !== false &&
    (converts || reads || tailwind.convertStyles === true);
  return {
    ...(loads
      ? {
          compiler: {
            ...(requested !== true && requested.theme !== undefined
              ? { theme: requested.theme }
              : {}),
            ...(requested !== true && requested.preflightReset === true
              ? { preflightReset: true }
              : {}),
          },
        }
      : {}),
    ...(loads && converts && tailwind.plainComposition === true
      ? { plainComposition: true as const }
      : {}),
    ...(loads && reads
      ? {
          classSource:
            typeof tailwind.classSource === "object" &&
            (tailwind.classSource.except ?? []).length > 0
              ? { except: [...(tailwind.classSource.except ?? [])] }
              : (true as const),
        }
      : {}),
  };
}

/**
 * Whether a kit's Tailwind extension writes `@apply` statements into the
 * components' stylesheets: under `output: 'apply'`, and under
 * `output: 'styles'` with `unconvertible: 'apply'`.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @returns Whether the built stylesheets can hold `@apply` statements.
 */
export function tailwindWritesApply(configuration: KitConfiguration): boolean {
  const tailwind = configuration.tailwind ?? {};
  return (
    configuration.styling.includes("tailwind") &&
    (tailwind.output === "apply" ||
      (tailwind.output === "styles" && tailwind.unconvertible === "apply"))
  );
}

/**
 * The per-extension blocks the manifest records, for the extensions in use:
 * `bem`, `suit` and `tailwind` when the kit applies them, `naming` when it
 * applies a naming convention, `svelte` when the
 * manifest's targets include it, each option filled with the default its
 * extension takes when the configuration leaves it out.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @param targets - The targets the manifest describes.
 * @returns The blocks.
 */
export function extensionBlocksOf(
  configuration: KitConfiguration,
  targets: readonly TargetName[],
): Pick<KitManifest, "bem" | "suit" | "naming" | "tailwind" | "svelte"> {
  const blocks: Pick<
    KitManifest,
    "bem" | "suit" | "naming" | "tailwind" | "svelte"
  > = {};
  if (configuration.styling.includes("bem")) {
    const bem = configuration.bem ?? {};
    blocks.bem = {
      elementSeparator: bem.elementSeparator ?? "__",
      modifierSeparator: bem.modifierSeparator ?? "--",
      state: bem.state ?? "modifier",
      ...(bem.state === "class"
        ? { statePrefix: bem.statePrefix ?? "is-" }
        : {}),
      casing: {
        block: bem.casing?.block ?? "kebab",
        element: bem.casing?.element ?? "kebab",
        modifier: bem.casing?.modifier ?? "kebab",
        state: bem.casing?.state ?? "kebab",
      },
      mode: bem.mode ?? "literal",
      importSource: bem.importSource ?? "use-bem",
    };
  }
  if (configuration.styling.includes("suit")) {
    const casing = configuration.suit?.casing;
    blocks.suit = {
      casing: {
        componentName: casing?.componentName ?? "pascal",
        descendantName: casing?.descendantName ?? "camel",
        modifier: casing?.modifier ?? "camel",
        state: casing?.state ?? "camel",
      },
    };
  }
  if (
    configuration.styling.includes("bem") ||
    configuration.styling.includes("suit")
  ) {
    const naming = configuration.naming ?? {};
    blocks.naming = {
      ...(naming.namespace === undefined
        ? {}
        : { namespace: naming.namespace }),
      root: naming.root ?? "named-components",
    };
  }
  if (configuration.styling.includes("tailwind")) {
    const tailwind = configuration.tailwind ?? {};
    blocks.tailwind = {
      output: tailwind.output ?? "classes",
      ...(tailwind.darkSelector === undefined
        ? {}
        : { darkSelector: tailwind.darkSelector }),
      convertStyles: tailwind.convertStyles ?? false,
      ...(tailwindWritesApply(configuration)
        ? { reference: tailwind.reference ?? "tailwindcss" }
        : {}),
      ...((tailwind.output ?? "classes") === "styles" &&
      tailwind.unconvertible !== undefined &&
      tailwind.unconvertible !== "error"
        ? { unconvertible: tailwind.unconvertible }
        : {}),
      ...(tailwind.convertStyles === true &&
      tailwind.unconvertedStyles === "keep-style"
        ? { unconvertedStyles: "keep-style" as const }
        : {}),
      ...(tailwind.classMerge === undefined
        ? {}
        : {
            classMerge: {
              importSource: tailwind.classMerge.importSource,
              name: tailwind.classMerge.name,
            },
          }),
      ...manifestCompilerOptions(tailwind),
    };
  }
  if (targets.includes("svelte")) {
    blocks.svelte = { mode: configuration.svelte?.mode ?? "legacy" };
  }
  return blocks;
}

/**
 * Each shared module of a kit as the manifest records it, with the
 * specifier the kit's `package.json` `exports` publish it under, for a tool
 * that reads a kit's shared modules from its source, such as its preview. A
 * module whose source does not exist is described all the same, with no
 * files.
 *
 * A kit built into several packages passes their directories: a module in
 * one of them is described from that package, its `source` and files
 * relative to its root, and names the package.
 *
 * @param kitDirectory - The kit root.
 * @param sharedModules - The kit configuration's `add.shared`.
 * @param packageDirectories - The kit's other packages' directories.
 * @returns The shared modules, in order.
 */
export function sharedModulesOf(
  kitDirectory: string,
  sharedModules: SharedModule[],
  packageDirectories: readonly string[] = [],
): KitManifestSharedModule[] {
  const packages: ManifestPackage[] = [kitDirectory, ...packageDirectories].map(
    (directory) => {
      const packageJson = readKitPackage(directory);
      return {
        name: packageJson.name ?? "",
        directory: resolve(directory),
        packageJson,
      };
    },
  );
  const namings = sharedModuleNames(sharedModules);
  return sharedModules.map((sharedModule, index) => {
    const found = packageOfPath(
      packages,
      join(kitDirectory, sharedModule.source),
    );
    const holder = found?.package ?? packages[0];
    return describeSharedModule(
      holder,
      holder === packages[0] ? undefined : holder.name,
      found === undefined
        ? sharedModule
        : { ...sharedModule, source: found.path },
      namings[index].name,
    ).entry;
  });
}

/** A package a manifest's files may lie in. */
interface ManifestPackage {
  name: string;
  /** Absolute. */
  directory: string;
  packageJson: KitPackage;
}

/**
 * A shared module's manifest entry, whether its source is a directory, and
 * the files a consumer who leaves the module in the package could not
 * import: none when a pattern export or an exact export names the module
 * whole, else every file without an `import` of its own.
 *
 * @param holder - The package the module lies in.
 * @param recordedPackage - The holder's name when it is not the package holding
 *   the manifest, which the entry records.
 * @param sharedModule - The module, its `source` relative to the holder's
 *   root (the kit root's `source` is resolved from the kit root).
 * @param name - The module's name.
 */
function describeSharedModule(
  holder: ManifestPackage,
  recordedPackage: string | undefined,
  sharedModule: SharedModule,
  name: string,
): {
  entry: KitManifestSharedModule;
  isDirectory: boolean;
  unreached: string[];
} {
  const packageDirectory = holder.directory;
  const exportsField = holder.packageJson.exports;
  const packageName = holder.name;
  const toKitPath = (path: string): string =>
    relative(packageDirectory, path).split(sep).join("/");
  const sourcePath = resolve(packageDirectory, sharedModule.source);
  const source = toKitPath(sourcePath);
  const exclude = sharedModule.exclude ?? [];
  const exists = existsSync(sourcePath);
  const isDirectory = exists && statSync(sourcePath).isDirectory();
  const moduleFiles = (
    isDirectory ? filesUnder(sourcePath) : exists ? [sourcePath] : []
  )
    .map(toKitPath)
    .filter(
      (path) =>
        !exclude.some((excluded) => {
          const excludedPath = posix.join(source, excluded);
          return path === excludedPath || path.startsWith(`${excludedPath}/`);
        }),
    );
  const specifier = isDirectory
    ? directoryImportOf(packageName, exportsField, source, moduleFiles)
    : importOf(packageName, exportsField, source);
  const files = moduleFiles.map((path) => {
    const fileImport = importOf(packageName, exportsField, path);
    return {
      path,
      ...(fileImport === undefined ? {} : { import: fileImport }),
      imports: importsOf(join(packageDirectory, path)),
    };
  });
  return {
    isDirectory,
    // Only a module or a stylesheet is imported on its own; a font or an
    // image travels with the stylesheets that reference it.
    unreached: files
      .filter((file) => file.import === undefined && isImportable(file.path))
      .map((file) => file.path),
    entry: {
      name,
      ...(recordedPackage === undefined ? {} : { package: recordedPackage }),
      source,
      ...(specifier === undefined ? {} : { import: specifier }),
      copy: sharedModule.copy ?? "all",
      files,
    },
  };
}

/**
 * The files a component reaches through relative imports, and a CSS
 * file's bare import of a file beside it, that are no component's own
 * piece, followed transitively, each before the files it imports are
 * followed: a hand-written driver's helper modules.
 *
 * @param componentPath - The component module, absolute.
 * @param targetDirectory - The directory the target's modules are built
 *   into, absolute; a helper lies inside it.
 * @param pieces - Every component's own pieces, absolute.
 * @returns The helpers, absolute.
 */
function helpersOf(
  componentPath: string,
  targetDirectory: string,
  pieces: Set<string>,
): string[] {
  const fromTarget = relative(targetDirectory, componentPath);
  if (fromTarget.startsWith("..") || isAbsolute(fromTarget)) {
    return [];
  }
  const helpers: string[] = [];
  const seen = new Set<string>([resolve(componentPath)]);
  const visit = (path: string): void => {
    for (const specifier of importsOf(path)) {
      // A CSS file's bare `@import "tokens.css"` is a URL relative to the
      // file, as CSS reads it: it names the file beside it when there is
      // one, and a package otherwise.
      const relativeForm = /^\.\.?\//.test(specifier)
        ? specifier
        : extname(path) === ".css" &&
            specifier.endsWith(".css") &&
            !specifier.startsWith("/") &&
            !/^[a-z][a-z0-9+.-]*:/i.test(specifier)
          ? `./${specifier}`
          : undefined;
      if (relativeForm === undefined) continue;
      const resolved = resolveRelativeImport(
        targetDirectory,
        toPosixPath(relative(targetDirectory, path)),
        relativeForm,
      );
      if (resolved === undefined) continue;
      const resolvedPath = resolve(targetDirectory, resolved);
      if (seen.has(resolvedPath) || pieces.has(resolvedPath)) continue;
      seen.add(resolvedPath);
      helpers.push(resolvedPath);
      visit(resolvedPath);
    }
  };
  visit(resolve(componentPath));
  return helpers;
}

/** A path in forward slashes. */
function toPosixPath(path: string): string {
  return path.split(sep).join("/");
}

/** The version of scaffold-ui-kit writing the manifest. */
function ownVersion(): string {
  try {
    const { version } = JSON.parse(
      readFileSync(join(__dirname, "..", "package.json"), "utf8"),
    ) as { version?: string };
    return version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/**
 * The default name of a consumer's settings file: the package name with its
 * scope joined by a hyphen, `.json` added.
 *
 * @param packageName - The kit package's name.
 * @returns The file name, such as `'acme-ui.json'` for `'@acme/ui'`.
 */
export function defaultConsumerConfiguration(packageName: string): string {
  return `${packageName.replace(/^@/, "").replace("/", "-")}.json`;
}

/** Each part's compound and each compound's parts. */
function compoundMembership(
  parts: Map<string, string[]>,
  componentNames: Set<string>,
): {
  parts: Map<string, string[]>;
  partOf: Map<string, string>;
  errors: string[];
} {
  const errors: string[] = [];
  const partOf = new Map<string, string>();
  const recorded = new Map<string, string[]>();
  for (const [root, rootParts] of parts) {
    const kept: string[] = [];
    for (const part of rootParts) {
      if (!componentNames.has(part)) {
        errors.push(
          `${root}: error: parts names '${part}', which is not a component of the kit`,
        );
        continue;
      }
      const owner = partOf.get(part);
      if (owner !== undefined) {
        errors.push(
          `${root}: error: parts names '${part}', which is already a part of '${owner}'; a part belongs to one compound`,
        );
        continue;
      }
      partOf.set(part, root);
      kept.push(part);
    }
    if (kept.length > 0) {
      recorded.set(root, kept);
    }
  }
  for (const [part, root] of partOf) {
    if (recorded.has(part)) {
      errors.push(
        `${part}: error: is a part of '${root}' and lists parts of its own; list them on '${root}' instead`,
      );
    }
  }
  return { parts: recorded, partOf, errors };
}

/** `DialogTrigger` → `dialog-trigger`. */
function kebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

/**
 * An export that would reach a built file and its siblings, as its key and
 * its target: the module's directory without `dist/`, with the extension a
 * consumer leaves off (a `.ts`/`.tsx` module) dropped from the key, and a
 * stylesheet's kept. Under `stylesheetLink: 'both'` a scripted target's
 * component module, rendered unlinked, is suggested under an `/unlinked/`
 * subpath, beside the linked module the target's barrel exports.
 */
function suggestedExport(
  path: string,
  target: TargetName,
  linksBoth: boolean,
): [string, string] {
  const directory = posix.dirname(path);
  const extension = extname(path);
  let keyDirectory = directory.replace(/^dist(\/|$)/, "");
  const isModule = [".ts", ".tsx", ".vue", ".svelte"].includes(extension);
  // A target's directory, at the root of `dist` or below a styling's.
  if (
    linksBoth &&
    isModule &&
    (keyDirectory === target || keyDirectory.endsWith(`/${target}`))
  ) {
    keyDirectory = `${keyDirectory}/unlinked`;
  }
  const keyBase = keyDirectory === "" ? "." : `./${keyDirectory}`;
  if (extension === ".ts" || extension === ".tsx") {
    return [`${keyBase}/*`, `./${directory}/*${extension}`];
  }
  if (extension === ".vue" || extension === ".svelte") {
    return [`${keyBase}/*`, `./${directory}/*`];
  }
  return [`${keyBase}/*${extension}`, `./${directory}/*${extension}`];
}

/** The export that would reach a shared module, as its key and its target. */
function suggestedSharedExport(
  name: string,
  source: string,
  isDirectory: boolean,
  files: string[],
): [string, string] {
  if (!isDirectory) {
    return [`./${name}${extname(source)}`, `./${source}`];
  }
  const extensions = new Set(files.map((file) => extname(file)));
  const extension = extensions.size === 1 ? [...extensions][0] : "";
  return [
    `./${name}/*`,
    `./${source}/*${extension === ".ts" || extension === ".js" ? extension : ""}`,
  ];
}

/** An `exports` entry as it is written in `package.json`. */
function formatExport([key, target]: [string, string]): string {
  return `${JSON.stringify(key)}: ${JSON.stringify(target)}`;
}

/** The first three paths, and how many more. */
function listedPaths(paths: string[]): string {
  return paths.length > 3
    ? `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`
    : paths.join(", ");
}

/**
 * Whether an `exports` value leads to a file the package holds: a target
 * that names one, or a pattern one matches. Directories named
 * `node_modules` are not searched.
 */
function reachesAFile(directory: string, value: unknown): boolean {
  return everyTargetOf(value).some((target) => {
    const [prefix, suffix, ...rest] = target.split("*");
    if (suffix === undefined) {
      return existsSync(join(directory, target));
    }
    if (rest.length > 0) return false;
    // The pattern's files lie under the directory its prefix ends in.
    const base = join(directory, posix.dirname(`${prefix}x`));
    if (!existsSync(base) || !statSync(base).isDirectory()) return false;
    return filesUnder(base, ["node_modules"]).some((path) => {
      const relativePath = toPosixPath(relative(directory, path));
      return (
        relativePath.length >= prefix.length + suffix.length + 1 &&
        relativePath.startsWith(prefix) &&
        relativePath.endsWith(suffix)
      );
    });
  });
}

/**
 * The entries a kit root's `exports` is missing, as one block that reaches
 * every piece once pasted: for a target none of whose pieces the exports
 * reach, every entry the scaffolder writes for it, and then the suggestion
 * of each gap still unreached. An entry the kit has under the same key is
 * replaced only when its value leads to no file; a working one is kept.
 * `undefined` when no such block reaches every piece, or for an `exports`
 * that is not a map of subpaths, which a pasted entry cannot join.
 */
function missingExports(
  list: ExportGaps[],
  gaps: ExportGap[],
): { entries: Record<string, string>; replaced: string[] } | undefined {
  const { exportsField, packageName, directory } = list[0];
  if (
    exportsField !== undefined &&
    (typeof exportsField !== "object" ||
      exportsField === null ||
      Array.isArray(exportsField) ||
      !Object.keys(exportsField).every((key) => key.startsWith(".")))
  ) {
    return undefined;
  }
  const current = (exportsField ?? {}) as Record<string, unknown>;
  const reached = (exports: Record<string, unknown>, path: string): boolean =>
    importOf(packageName, exports, path) !== undefined;
  const entries: Record<string, string> = {};
  const replaced: string[] = [];
  const add = (key: string, target: string): void => {
    if (current[key] === target || entries[key] !== undefined) return;
    const has = Object.prototype.hasOwnProperty.call(current, key);
    if (has && reachesAFile(directory, current[key])) return;
    entries[key] = target;
    if (has) replaced.push(key);
  };
  const targets = list.flatMap((each) => each.targets);
  for (const { pieces, exports } of targets) {
    if (pieces.every((path) => !reached(current, path))) {
      for (const [key, target] of Object.entries(exports)) add(key, target);
    }
  }
  for (const gap of gaps) {
    const merged = { ...current, ...entries };
    if (gap.paths.some((path) => !reached(merged, path))) {
      add(...gap.suggestion);
    }
  }
  // Pasted, the block reaches every piece, those reached before included.
  const merged = { ...current, ...entries };
  const pieces = [
    ...targets.flatMap((each) => each.pieces),
    ...gaps.flatMap((gap) => gap.paths),
  ];
  if (!pieces.every((path) => reached(merged, path))) return undefined;
  return { entries, replaced };
}

/**
 * The errors a declared `add.ownership: 'partial'` reports for the pieces
 * no export reaches, from one build of a kit's components or from each
 * styling's of a kit delivered in several. When the kit root's
 * `package.json` lacks more than one entry, they are reported together:
 * one error naming the pieces, followed by every missing entry, ready to
 * paste into `exports`. A styling and target the exports reach nothing of
 * gets every entry the scaffolder writes for it; any other gap gets the
 * export suggested for it. An entry the kit has that leads to a file is
 * never replaced. One missing entry, a gap no such block closes, or a gap
 * in a package of a kit built into packages, is reported per export that
 * would reach it.
 *
 * @param list - What each build found missing, for one kit.
 * @param failedStylings - The stylings of a kit of several whose builds
 *   failed before their exports were checked, named in the report.
 * @returns The errors, the note on partial ownership last; none when
 *   nothing is missing.
 * @example
 * ```ts
 * for (const line of exportGapErrors(gapsOfEachStyling)) console.error(line);
 * ```
 */
export function exportGapErrors(
  list: ExportGaps[],
  failedStylings: string[] = [],
): string[] {
  // The gaps of every build, one per package.json and export.
  const merged = new Map<string, ExportGap>();
  for (const { gaps } of list) {
    for (const gap of gaps) {
      const key = `${gap.label}\u0000${gap.suggestion.join("\u0000")}`;
      const known = merged.get(key);
      if (known === undefined) {
        merged.set(key, { ...gap, paths: [...gap.paths] });
      } else {
        for (const path of gap.paths) {
          if (!known.paths.includes(path)) known.paths.push(path);
        }
      }
    }
  }
  if (merged.size === 0) return [];
  const gaps = [...merged.values()];
  const perExport = (each: ExportGap[]): string[] =>
    each.map(
      ({ label, suggestion, paths }) =>
        `${label}: error: no export reaches ${listedPaths(paths)}; for example, add ${formatExport(suggestion)} to "exports"`,
    );
  const root = list[0];
  const rootGaps = gaps.filter((gap) => gap.label === root.label);
  const missing = list.every((each) => each.targets.length === 0)
    ? undefined
    : missingExports(list, rootGaps);
  const leftOut =
    failedStylings.length === 0
      ? undefined
      : `the ${failedStylings.map((name) => `'${name}'`).join(", ")} styling${failedStylings.length === 1 ? "" : "s"} failed to build before ${failedStylings.length === 1 ? "its" : "their"} exports were checked, so ${failedStylings.length === 1 ? "it is" : "they are"} not covered here`;
  const errors: string[] = [];
  if (missing === undefined || Object.keys(missing.entries).length < 2) {
    errors.push(...perExport(gaps));
    if (leftOut !== undefined) {
      errors.push(`${root.label}: note: ${leftOut}`);
    }
  } else {
    const paths = [...new Set(rootGaps.flatMap((gap) => gap.paths))];
    const named = paths.slice(0, 3);
    const listed =
      named.length === 1
        ? named[0]
        : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
    const unreached =
      paths.length > 3 ? `${paths.length} pieces, such as ${listed}` : listed;
    const entries = Object.entries(missing.entries);
    const replaced =
      missing.replaced.length === 0
        ? ""
        : `, in place of its ${missing.replaced.map((key) => JSON.stringify(key)).join(", ")}, which lead${missing.replaced.length === 1 ? "s" : ""} to no file`;
    errors.push(
      [
        `${root.label}: error: no export reaches ${unreached}; add these ${entries.length} entries to "exports"${replaced}:`,
        ...entries.map(
          (entry, index) =>
            `  ${formatExport(entry)}${index < entries.length - 1 ? "," : ""}`,
        ),
      ].join("\n"),
    );
    if (leftOut !== undefined) {
      errors.push(`${root.label}: note: ${leftOut}`);
    }
    errors.push(...perExport(gaps.filter((gap) => gap.label !== root.label)));
  }
  errors.push(
    'package.json: note: under add.ownership "partial" a consumer who copies only part of a component imports the rest from the package, by its exports. A kit that exports nothing per piece builds only for full ownership: set add.ownership to "full" to have its consumers copy every piece instead.',
  );
  return errors;
}

/** Every file under a directory, absolute, sorted, skipping directories by name. */
function filesUnder(directory: string, skipped: string[] = []): string[] {
  const files: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort(
      (first, second) => first.name.localeCompare(second.name),
    )) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        if (skipped.includes(entry.name)) continue;
        visit(path);
      } else if (entry.isFile()) {
        files.push(path);
      }
    }
  };
  visit(directory);
  return files;
}

/** The files a consumer imports on their own: modules and stylesheets. */
const importableExtensions = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".vue",
  ".svelte",
  ".scss",
  ".sass",
  ".less",
  ".css",
];

/** Whether a file is a module or a stylesheet, as opposed to an asset. */
function isImportable(path: string): boolean {
  return importableExtensions.includes(extname(path));
}

/** What {@link importsOf} reads. */
export interface ImportsOfOptions {
  /**
   * Leaves out the imports and re-exports that only bring in types -
   * `import type`, `export type`, and a braced list whose every name is
   * marked `type` - and those in a comment of a module, which the compiled
   * module does not load.
   */
  runtimeOnly?: boolean;
  /** Reads only the `@use`, `@forward` and `@import` rules. */
  sassOnly?: boolean;
}

/**
 * Whether an import or re-export statement brings in only types: `import
 * type ...`, `export type ...`, or `import { type A, type B }` and `export {
 * type A }` with every name marked `type` and no default import.
 */
function isTypeOnlyStatement(statement: string): boolean {
  const head = statement.trimStart();
  if (/^(?:import|export)\s+type\b(?!\s*,)(?!\s+from\b)/.test(head)) {
    return true;
  }
  const braced = /^(?:import|export)\s*\{([^}]*)\}\s*from\b/.exec(head);
  if (braced === null) {
    return false;
  }
  const names = braced[1]
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  return names.length > 0 && names.every(isTypeOnlySpecifier);
}

/**
 * Whether one name in a braced import or export list is marked `type`:
 * `type A`, `type A as B`, `type type as t`, `type as` (the type named
 * `as`) and `type as as t`. In `type as t` the `type` is the binding's own
 * name, renamed `t`, and brings in a value.
 */
function isTypeOnlySpecifier(name: string): boolean {
  const words = name.split(/\s+/);
  if (words[0] !== "type" || words.length < 2) {
    return false;
  }
  return !(words[1] === "as" && words.length === 3);
}

/**
 * A module's text with each `//` and `/* *\/` comment written as spaces,
 * its line breaks kept, so a commented-out import is not read. Strings and
 * template literals are passed over whole, so a `//` or `/*` in one is no
 * comment.
 */
function withoutScriptComments(content: string): string {
  let written = "";
  let i = 0;
  const spaces = (from: number, to: number): string =>
    content.slice(from, to).replace(/[^\n]/g, " ");
  while (i < content.length) {
    const character = content[i];
    const next = content[i + 1];
    if (character === "/" && next === "*") {
      const close = content.indexOf("*/", i + 2);
      const end = close === -1 ? content.length : close + 2;
      written += spaces(i, end);
      i = end;
      continue;
    }
    if (character === "/" && next === "/") {
      const close = content.indexOf("\n", i);
      const end = close === -1 ? content.length : close;
      written += spaces(i, end);
      i = end;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      let end = i + 1;
      while (end < content.length && content[end] !== character) {
        end += content[end] === "\\" ? 2 : 1;
      }
      end = Math.min(end + 1, content.length);
      written += content.slice(i, end);
      i = end;
      continue;
    }
    written += character;
    i += 1;
  }
  return written;
}

/**
 * The specifiers a file imports, as written, each once, in order. A
 * stylesheet's `url(...)` references count when they are relative paths to
 * files that exist, such as a font beside it.
 *
 * @param path - The file's path.
 * @param options - Whether to leave out the imports that bring in only
 *   types.
 */
export function importsOf(
  path: string,
  options: ImportsOfOptions = {},
): string[] {
  const extension = extname(path);
  const patterns: RegExp[] = [];
  const sassOnly = options.sassOnly === true;
  const code = [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".vue",
    ".svelte",
  ];
  const styles = [".scss", ".sass", ".less", ".css", ".vue", ".svelte"];
  if (code.includes(extension) && !sassOnly) {
    patterns.push(
      /^[ \t]*import\s+[^;'"]*?\bfrom\s*(['"])([^'"]+)\1/gm,
      /^[ \t]*export\s+(?:\*|type\s+\*|\{[^}]*\}|type\s+\{[^}]*\})\s*(?:as\s+\w+\s+)?from\s*(['"])([^'"]+)\1/gm,
      /^[ \t]*import\s*(['"])([^'"]+)\1/gm,
      /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    );
  }
  if (styles.includes(extension)) {
    patterns.push(/^[ \t]*@(?:use|forward|import)\s+(['"])([^'"]+)\1/gm);
  }
  if (extension === ".html" && !sassOnly) {
    patterns.push(/<link\b[^>]*\bhref=(["'])([^"']+)\1/g);
  }
  // Only a file whose imports are read is read: a shared module may hold
  // fonts and images.
  if (patterns.length === 0 || !existsSync(path)) {
    return [];
  }
  const content = readFileSync(path, "utf8");
  const found: Array<{ index: number; specifier: string }> = [];
  // A commented-out import of a module loads nothing.
  const read =
    options.runtimeOnly !== true || !code.includes(extension)
      ? content
      : extension === ".vue" || extension === ".svelte"
        ? content.replace(
            /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g,
            (_, open: string, script: string, close: string) =>
              `${open}${withoutScriptComments(script)}${close}`,
          )
        : withoutScriptComments(content);
  for (const pattern of patterns) {
    for (const match of read.matchAll(pattern)) {
      if (options.runtimeOnly === true && isTypeOnlyStatement(match[0])) {
        continue;
      }
      found.push({ index: match.index ?? 0, specifier: match[2] });
    }
  }
  if (styles.includes(extension) && !sassOnly) {
    for (const match of content.matchAll(
      /\burl\(\s*(['"]?)([^'")\s]+)\1\s*\)/g,
    )) {
      // A relative path, its query and fragment left off; not a data URL,
      // an absolute URL, a root path or a fragment.
      const reference = match[2].replace(/[?#].*$/, "");
      if (
        reference === "" ||
        /^[a-z][a-z0-9+.-]*:/i.test(match[2]) ||
        /^[/#]/.test(match[2])
      ) {
        continue;
      }
      const referenced = join(dirname(path), reference);
      if (existsSync(referenced) && statSync(referenced).isFile()) {
        found.push({ index: match.index ?? 0, specifier: reference });
      }
    }
  }
  return [
    ...new Set(
      found
        .sort((first, second) => first.index - second.index)
        .map((entry) => entry.specifier),
    ),
  ];
}

/**
 * Whether a `package.json` `files` list publishes a path: an entry naming
 * it or a directory above it, or a glob matching either.
 */
function isCoveredByFiles(entries: unknown[], path: string): boolean {
  const candidates = path
    .split("/")
    .map((_, index, parts) => parts.slice(0, index + 1).join("/"));
  return entries.some((entry) => {
    if (typeof entry !== "string" || entry.startsWith("!")) {
      return false;
    }
    const normalized = entry.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!/[*?]/.test(normalized)) {
      return candidates.includes(normalized);
    }
    const pattern = new RegExp(
      `^${normalized
        .split("**")
        .map((part) =>
          part
            .split("*")
            .map((piece) =>
              piece.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\?/g, "[^/]"),
            )
            .join("[^/]*"),
        )
        .join(".*")}$`,
    );
    return candidates.some((candidate) => pattern.test(candidate));
  });
}

function readKitPackage(kitDirectory: string): KitPackage {
  const packagePath = join(kitDirectory, "package.json");
  if (!existsSync(packagePath)) {
    return {};
  }
  try {
    return JSON.parse(readFileSync(packagePath, "utf8")) as KitPackage;
  } catch {
    return {};
  }
}
