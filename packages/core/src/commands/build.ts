import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  extname,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";

import {
  process as processTemplate,
  validateTemplate,
} from "@js-template-engine/core";
import { SASS_LAYER_ORDER_FILE as LAYER_ORDER_MODULE_FILE } from "@js-template-engine/extension-sass";
import type { StyleLayer, Template } from "@js-template-engine/types";

import {
  baseStylesheetModuleName,
  resolveKitConfiguration,
  stylesheetLinkOf,
  stylesheetPlacementOf,
  withBaseStylesheet,
  type ConfigurationLookupOptions,
  type KitConfiguration,
  type KitStylesheetLink,
  type ResolvedKitConfiguration,
  type TargetName,
} from "../configuration";
import { stylingDeliveriesOf } from "../stylings";
import {
  cascadeOrderOf,
  stylesheetDependenciesOf,
  stylesheetGraphOf,
  type StylesheetGraph,
} from "../stylesheet-dependencies";
import {
  buildStylings,
  stylingSelection,
  type StylingBuild,
} from "./build-stylings";
import {
  hashOf,
  readBuildRecord,
  removeStaleOutput,
  writeBuildRecord,
  type BuildRecord,
} from "../build-record";
import { createDiagnosticLog, type DiagnosticLog } from "../diagnostics";
import {
  driverOfStylesheet,
  writeDriverStylesheet,
} from "../driver-stylesheet";
import { kitSassImporters, type KitSassImporters } from "../package-importer";
import {
  buildExtensions,
  everyTargetExtension,
  loadKitTailwindCompiler,
  tailwindThemeShared,
  stylingExtensionsOf,
  type LoadedExtensionOptions,
} from "../extensions";
import {
  createKitManifest,
  importsOf,
  KIT_MANIFEST_PATH,
  tailwindWritesApply,
  type BuiltComponentFiles,
  type ExportGaps,
  type KitManifest,
} from "../kit-manifest";
import {
  isBareSpecifier,
  packageNameOf,
  packageOfPath,
  readKitLayout,
  readPackageJson,
  targetCommandName,
  writeTargetPackage,
  type KitLayout,
  type KitPackage,
} from "../kit-packages";
import {
  isNamedAsNamingModule,
  NAMING_MODULE_FILE,
  namingModuleDependencyWarning,
  namingModuleImportError,
  namingModuleImportOf,
  namingModuleOf,
} from "../naming-module";
import { importOf } from "../package-exports";
import {
  attachSiblingStylesheet,
  stylesheetStylingOf,
  uncarriedStyleWarnings,
  type SiblingStylesheetOptions,
} from "../sibling-stylesheet";
import {
  hasConsumerCli,
  PER_TARGET_PLACEMENT_CONSUMER_CLI,
  writeConsumerCli,
} from "../scaffold";
import {
  createSvelteWarningCheck,
  type SvelteWarningCheck,
} from "../svelte-warnings";
import {
  compileLinkedStylesheets,
  moduleSpecifier,
  LINKED_DIRECTORY,
  UNLINKED_DIRECTORY,
  writeStylesheetLinks,
  type ScriptedTargetName,
  type StylesheetLinkOutput,
  type TargetStylesheets,
} from "../stylesheet-links";

/** Where a 'both' build writes the compiled stylesheets its targets share. */
const defaultCompiledStylesheetDirectory = join("dist", "stylesheets");

/**
 * The compiled theme stylesheet a kit converting through the Tailwind
 * compiler ships, written into the compiled stylesheet directory.
 */
const TAILWIND_THEME_FILE = "tailwind-theme.css";

/** The shared module the manifest lists that stylesheet as. */
const TAILWIND_THEME_MODULE = "tailwind-theme";

/** What a consumer is told after an add, since no component imports it. */
const TAILWIND_THEME_NOTE = `Load ${TAILWIND_THEME_FILE} once in your app, such as from its entry stylesheet: the components read their theme variables from it.`;

/**
 * What a consumer is told after an add from a kit whose stylesheets hold
 * `@apply` statements: their Tailwind build has to process the copied
 * stylesheets.
 *
 * @param reference - The stylesheet the statements resolve against, as the
 *   kit's `tailwind.reference` names it, or `false` when they name none.
 * @returns The note.
 */
function tailwindApplyNote(reference: string | false): string {
  const lead =
    "The stylesheets of these components hold Tailwind @apply statements, so your build has to run Tailwind (version 4) over them: its Vite plugin and its PostCSS plugin process every CSS file your app imports.";
  return reference === false
    ? `${lead} They name no @reference, so import them into your Tailwind entry stylesheet, or add an @reference to that stylesheet at the top of each.`
    : `${lead} Each ends with @reference "${reference}"; point it at your own Tailwind entry stylesheet where the components should resolve against your theme and custom variants.`;
}

/**
 * What a consumer is told after an add from a kit that keeps the utilities
 * it cannot convert as classes.
 */
const TAILWIND_KEPT_CLASS_NOTE =
  "Most styles of these components are plain CSS, and the utilities the kit could not convert stay Tailwind classes in the markup: where a component carries them, your Tailwind build has to scan the directory you copied it into.";

/** The html target's pages, rendered unlinked under 'both'. */
interface LinkedPages {
  targetDirectory: string;
  pages: string[];
}

/** A scripted target rendered unlinked, awaiting its compiled stylesheets. */
interface LinkedTarget {
  target: ScriptedTargetName;
  targetDirectory: string;
  modules: string[];
  /** The components that failed for the target. */
  failedComponents: Set<string>;
  /** The failed components its indexes keep from the last build. */
  kept: Set<string>;
}
import {
  componentNameFromFilePath,
  listComponentTemplates,
  listDriverFiles,
  loadTemplate,
} from "../template-sources";

/** The extensions of the stylesheets `separate-file` emits or an import names. */
const stylesheetExtensions = [".css", ".scss", ".sass", ".less"];

/**
 * Whether an emitted file is a component's stylesheet: one of the
 * stylesheet languages' files, or a vanilla-extract stylesheet module,
 * `<Name>.css.ts`.
 */
function isStylesheetFile(path: string): boolean {
  return (
    stylesheetExtensions.includes(extname(path)) || path.endsWith(".css.ts")
  );
}

/** The file extension of each scripted target's component file. */
const componentFileExtensions: Record<Exclude<TargetName, "html">, string> = {
  react: ".tsx",
  vue: ".vue",
  svelte: ".svelte",
};

/**
 * Builds a kit: renders every template in `src/components/` once per
 * configured target into `dist/<target>/`, copies any hand-authored
 * drivers from `src/drivers/<target>/` in beside them, and writes a
 * per-target `index.ts` barrel re-exporting both for the scripted
 * targets.
 *
 * Under `stylesheetLink: 'both'` the scripted targets render unlinked and
 * publish each component linked and unlinked: `index.ts` re-exports a
 * linked module per component (see {@link writeStylesheetLinks}) and
 * `unlinked/index.ts` re-exports the modules themselves. The html target
 * renders unlinked too, and each page then links its compiled stylesheet.
 *
 * With `tailwind.compiler` under `tailwind.output: 'styles'`, the kit's
 * `tailwindcss` is loaded once, with the configured theme stylesheet, and
 * converts the utilities for every target; the compiled theme the converted
 * components read is then written to
 * `<compiledStylesheetDirectory>/tailwind-theme.css` (in the styles package
 * of a kit built into packages), for a page to load beside the components,
 * and the manifest lists it as the shared module `tailwind-theme`, with a
 * note telling a consumer to load it.
 *
 * Each build records the files it wrote in
 * `node_modules/.cache/scaffold-ui-kit/build-record.json` and removes what the previous build
 * wrote and this one did not, such as the output of a deleted template.
 * Files the kit put in `dist/` itself, and recorded files changed since, are
 * left alone; a build with a failure removes nothing. Its barrels and
 * stylesheet indexes name this build's modules and, from the last build's, each
 * failed component's whose files are still in place (see
 * {@link withLastEntries}).
 *
 * Warnings go to stderr; written files are listed on stdout. Each template
 * is loaded and validated once, before any target renders it, and one that
 * fails is reported once and rendered for no target. The diagnostics of the
 * renders are printed together once every target has run: one that every
 * target reports, once, and one only some report, labeled with those
 * targets. A template that fails to load, validate or process, or a driver
 * whose destination collides with a generated file, is reported and does
 * not stop the remaining work; any failure makes the process exit
 * non-zero.
 *
 * A kit whose configuration sets `stylings` is built once per styling, each
 * as a kit with that styling alone builds, into `dist/<styling>/<target>/`
 * with its compiled stylesheets in `dist/<styling>/stylesheets/`; a
 * styling that converts through the Tailwind compiler loads its own. The
 * stylings share one manifest and one build record (see
 * {@link buildStylings}).
 *
 * @param kitDirectory - The kit root directory; defaults to the working
 *   directory.
 * @param options - The configuration file to read in place of the one the
 *   kit's `package.json` or root gives.
 */
export async function buildCommand(
  kitDirectory: string = process.cwd(),
  options: ConfigurationLookupOptions = {},
): Promise<void> {
  await buildKit(kitDirectory, options);
}

/**
 * Builds a kit, or, given one, a single styling of a kit delivered in
 * several: the styling's configuration and output directory stand in for
 * the kit's, and its manifest and the files it wrote are handed back for
 * the build of every styling to finish.
 */
async function buildKit(
  kitDirectory: string,
  options: ConfigurationLookupOptions,
  styling?: StylingBuild<LoadedTemplates>,
): Promise<void> {
  let configuration: KitConfiguration;
  let configurationName: string;
  let templatePaths: string[];
  let resolved: ResolvedKitConfiguration;
  try {
    resolved =
      styling?.resolved ?? resolveKitConfiguration(kitDirectory, options);
    configuration = styling?.delivery.configuration ?? resolved.configuration;
    // The base stylesheet is a shared module, copied, owned and imported as
    // every other is; a kit of several stylings registers each styling's.
    if (configuration.stylings === undefined) {
      configuration = withBaseStylesheet(configuration);
    }
    configurationName = resolved.file.name;
    for (const warning of styling === undefined ? resolved.warnings : []) {
      console.error(warning);
    }
    templatePaths = listComponentTemplates(kitDirectory);
  } catch (error) {
    console.error(
      `error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }

  if (templatePaths.length === 0) {
    console.error(
      "error: no component templates found in src/components; add a template and rerun",
    );
    process.exitCode = 1;
    return;
  }

  if (
    styling === undefined &&
    (configuration.scriptingStrategy !== undefined ||
      configuration.scriptingLanguage !== undefined)
  ) {
    console.error(
      `${configurationName}: warning: scriptingStrategy and scriptingLanguage are deprecated, ` +
        "have no effect and will be removed in 3.0.0; the html target writes events as comments and emits no script.",
    );
  }

  if (
    configuration.stylingClassScope === "module" &&
    configuration.targets.includes("html")
  ) {
    console.error(
      `${configurationName}: note: the html target has no build step to resolve CSS Modules, so it is built under the global class scope: ` +
        "its pages and stylesheets carry the class names as written",
    );
  }

  if (configuration.stylingLanguage === "vanilla-extract") {
    console.error(
      `${configurationName}: note: each stylesheet is written as a vanilla-extract module, '<Name>.css.ts', which this build does not compile: ` +
        "a consumer of the kit installs '@vanilla-extract/css' and builds with a vanilla-extract bundler integration, and a package that publishes the modules lists '**/*.css.ts' in its 'sideEffects'" +
        (configuration.targets.includes("html")
          ? "; the html target, which has no build step to resolve a module, is built in css"
          : ""),
    );
  }

  const deprecatedSharedKeys = (configuration.add?.shared ?? []).flatMap(
    (layer, index) =>
      (["destination", "specifier"] as const)
        .filter((key) => layer[key] !== undefined)
        .map((key) => `add.shared[${index}].${key}`),
  );
  if (styling === undefined && deprecatedSharedKeys.length > 0) {
    console.error(
      `${configurationName}: warning: ${deprecatedSharedKeys.join(", ")} ${deprecatedSharedKeys.length === 1 ? "is" : "are"} deprecated, ` +
        `ha${deprecatedSharedKeys.length === 1 ? "s" : "ve"} no effect and will be removed in 3.0.0; a shared module's import comes from package.json exports, and a consumer's settings place it by its 'name'.`,
    );
  }

  // A kit delivered in several stylings builds each in turn, and ends as
  // any build does.
  if (styling === undefined && configuration.stylings !== undefined) {
    const built = await buildStylings<LoadedTemplates>(
      kitDirectory,
      resolved,
      (each) => buildKit(kitDirectory, options, each),
    );
    finishBuild(
      kitDirectory,
      built.writtenPaths,
      readBuildRecord(kitDirectory),
      built.failed,
      [kitDirectory],
      undefined,
      consumerCliMinimumOf(configuration),
    );
    return;
  }
  // Where the targets are built, relative to the kit root.
  const distDirectory = styling?.delivery.distDirectory ?? "dist";

  const { layout, errors: layoutErrors } = readKitLayout(
    kitDirectory,
    configuration,
  );
  if (layoutErrors.length > 0) {
    for (const error of layoutErrors) {
      console.error(error);
    }
    process.exitCode = 1;
    return;
  }
  // The base stylesheet every face and page links has to exist.
  const baseStylesheet =
    configuration.baseStylesheet === undefined
      ? undefined
      : resolve(kitDirectory, configuration.baseStylesheet);
  if (baseStylesheet !== undefined && !existsSync(baseStylesheet)) {
    console.error(
      `${configurationName}: error: ${styling === undefined ? "" : `stylings.${styling.delivery.name}.`}baseStylesheet names '${configuration.baseStylesheet}', which does not exist in the kit`,
    );
    process.exitCode = 1;
    return;
  }
  // Every package directory the build writes into, the kit root first.
  const outputRoots = [
    kitDirectory,
    ...(layout?.packages.slice(1).map((entry) => entry.directory) ?? []),
  ];

  const loadPaths = (configuration.loadPaths ?? []).map((path) =>
    join(kitDirectory, path),
  );
  const sassImporters = kitSassImporters(kitDirectory, outputRoots.slice(1));

  // The Tailwind compiler is loaded once and converts for every target.
  let loadedExtensions: LoadedExtensionOptions;
  try {
    loadedExtensions = {
      tailwindCompiler: await loadKitTailwindCompiler(
        kitDirectory,
        configuration,
      ),
      tailwindThemeShared: tailwindThemeShared(
        configuration.tailwind?.compiler,
        configuration.add?.shared,
        kitDirectory,
      ),
    };
  } catch (error) {
    console.error(
      `${configurationName}: error: tailwind.compiler: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }

  const diagnostics = createDiagnosticLog();
  const svelteWarnings = svelteWarningCheckOf(kitDirectory, configuration);
  // What a template's sibling stylesheet is attached with: the classes this
  // build's styling extensions give the nodes.
  const stylesheets: SiblingStylesheetOptions = {
    extensions: stylingExtensionsOf(configuration, loadedExtensions),
    loadPaths,
    sassImporters,
    layered: stylingLayerOf(configuration) !== undefined,
    stylesheetLanguage: configuration.stylingLanguage,
    stylesheetStyling: stylesheetStylingOf(styling?.delivery),
  };
  let loaded: LoadedTemplates;
  if (styling === undefined) {
    loaded = await loadTemplates(
      kitDirectory,
      templatePaths,
      diagnostics,
      stylesheets,
    );
  } else {
    // The stylings share the templates as authored, loaded once, so a
    // template that fails to load is reported once; each styling attaches
    // the sibling stylesheets of the components it keeps, by its own
    // classes.
    const authored =
      styling.loaded ??
      (await loadTemplates(kitDirectory, templatePaths, diagnostics));
    styling.loaded = authored;
    loaded = await attachStylesheets(
      { ...authored, templates: styling.select(authored.templates) },
      stylesheets,
      diagnostics,
    );
  }
  const templates = loaded.templates;
  let failed = loaded.failed;
  // What each component's stylesheets depend on: the components it renders
  // and the ones it declares.
  const templatesByName = new Map(
    templates.map((entry) => [
      componentNameOf(entry.template, entry.templatePath),
      entry,
    ]),
  );
  const stylesheetGraph = stylesheetGraphOf(
    new Map(
      [...templatesByName].map(([name, entry]) => [name, entry.template]),
    ),
  );
  const driverNames = new Set(
    configuration.targets.flatMap((target) =>
      listDriverFiles(kitDirectory, target)
        .filter((driver) =>
          isDriverModule(target, normalizeRelativePath(driver.relativePath)),
        )
        .map((driver) =>
          basename(driver.relativePath, extname(driver.relativePath)),
        ),
    ),
  );
  for (const [name, dependencies] of stylesheetGraph.declared) {
    for (const [index, dependency] of dependencies.entries()) {
      if (templatesByName.has(dependency) || driverNames.has(dependency)) {
        continue;
      }
      failed = true;
      diagnostics.record(
        templatesByName.get(name)!.label,
        "error",
        `stylesheetDependencies names '${dependency}', which is not a component of the kit (at stylesheetDependencies[${index}])`,
      );
    }
  }
  // The order a stylesheet index takes the sheets in: the base stylesheet,
  // then each component after what it renders and declares.
  // In a kit built into packages the index lies in the styles package,
  // which reaches the base stylesheet only when it holds it: a path into
  // another package leads outside it once installed, and the styles package
  // depends on no other package of the kit to import it by name.
  const baseInStylesPackage =
    baseStylesheet !== undefined &&
    (layout === undefined ||
      packageOfPath(layout.packages, baseStylesheet)?.package ===
        layout.styles);
  if (baseStylesheet !== undefined && !baseInStylesPackage) {
    console.error(
      `${configurationName}: note: baseStylesheet '${configuration.baseStylesheet}' lies outside the styles package, so the stylesheet indexes there leave it out; place it in the styles package to have each index take it first`,
    );
  }
  const indexOrdering: IndexOrdering = {
    graph: stylesheetGraph,
    ...(baseInStylesPackage ? { baseStylesheet } : {}),
  };
  // The components whose template failed to load or validate, so no target
  // rendered them; each target adds the ones that failed to render there.
  const failedEverywhere = new Set(loaded.failedComponents);
  // Per target, the failed components the indexes keep from the last build.
  const keptByTarget = new Map<TargetName, Set<string>>();

  // Every file this build writes, so the output of the previous build that
  // this one no longer produces can be told apart and removed.
  const writtenPaths = styling?.writtenPaths ?? new Set<string>();
  const linkedTargets: LinkedTarget[] = [];
  let linkedPages: LinkedPages | undefined;
  // The key the compiled base stylesheet is linked under: its shared
  // module's name.
  const baseStylesheetKey =
    baseStylesheet === undefined
      ? undefined
      : (baseStylesheetModuleName(configuration) ?? "base");
  // Every target's emitted stylesheets, compiled once all have rendered.
  const stylesheetTargets: TargetStylesheets[] = [];
  // In a kit built into packages, each emitted stylesheet's content per
  // target, by its path, and each target's sheets, all written into the
  // styles package once every target has rendered.
  const emittedSheets = new Map<string, Map<TargetName, string>>();
  const packagedTargets: PackagedStylesheets[] = [];
  // The generated module stating the layer order, which each emitted SCSS
  // sheet loads first: the same under every target and component, written
  // once into every directory the build writes such sheets into, and
  // recorded per target for the manifest.
  let layerOrderModule: string | undefined;
  const layerOrderModulesByTarget = new Map<TargetName, string[]>();
  const writeLayerOrderModule = (
    target: TargetName,
    directory: string,
    content: string,
  ): void => {
    const path = join(directory, LAYER_ORDER_MODULE_FILE);
    if (!writtenPaths.has(path)) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(path, content);
      writtenPaths.add(path);
      console.log(`wrote ${relative(kitDirectory, path)}`);
    }
    const paths = layerOrderModulesByTarget.get(target) ?? [];
    if (!paths.includes(path)) {
      layerOrderModulesByTarget.set(target, [...paths, path]);
    }
  };
  // Each target's components' stylesheet dependencies, by component.
  const stylesheetDependenciesByTarget = new Map<
    TargetName,
    (name: string) => string[]
  >();
  // The module drivers spell the kit's classes with, written under a naming
  // convention into each scripted target's directory whose drivers import it.
  const namingModule = namingModuleOf(configuration);
  const stylingLabel =
    styling === undefined
      ? `the kit's styling (${configuration.styling.join(", ") || "none"})`
      : `the styling '${styling.delivery.name}'`;
  // Each component's files per target, for the kit manifest.
  const builtComponents = new Map<
    string,
    Partial<Record<TargetName, BuiltComponentFiles>>
  >();
  const recordBuilt = (
    name: string,
    target: TargetName,
    files: BuiltComponentFiles,
  ): void => {
    builtComponents.set(name, {
      ...builtComponents.get(name),
      [target]: files,
    });
  };
  // The diagnostics print however the loop ends, so a failure outside a
  // template's own render does not hide the ones gathered before it.
  try {
    for (const target of configuration.targets) {
      const targetPackage =
        target === "html" ? undefined : layout?.targets.get(target);
      const targetDirectory =
        targetPackage === undefined
          ? join(kitDirectory, distDirectory, target)
          : join(targetPackage.directory, "dist");
      const barrelModules: string[] = [];
      // A CSS Modules stylesheet is read by the component that imports it
      // and by nothing else, so no index gathers the target's sheets; nor
      // does one gather a target's styles kept in its components' own files.
      const aggregatesNothing =
        configuration.stylingClassScope === "module" ||
        configuration.stylingLanguage === "vanilla-extract" ||
        stylesheetPlacementOf(configuration, target) !== "separate-file";
      const generatedPaths = new Set<string>();
      const stylesheetPaths: string[] = [];
      // Under 'both' every target renders unlinked: the scripted targets get
      // linked modules, and a static page - which no module imports - links
      // its compiled stylesheet once the build has compiled them all.
      // A target that keeps its styles in its components' own files links
      // as under 'component' (see stylesheetLinkOf).
      const targetLink = stylesheetLinkOf(configuration, target);
      const writesLinks = targetLink === "both" && target !== "html";
      const linksPages = targetLink === "both" && target === "html";
      // Under 'component' each face and page links what precedes its own
      // stylesheet itself; otherwise the build links it, or nothing does.
      const linksInRender = targetLink === "component";
      const pagePaths: string[] = [];
      const failedComponents = new Set(failedEverywhere);
      const kept = new Set<string>();
      keptByTarget.set(target, kept);

      const renders = createTargetRenders({
        target,
        templatesByName,
        graph: stylesheetGraph,
        render: (entry, precedingStylesheets, log, checksSvelte) =>
          renderTemplate(
            entry,
            target,
            configuration,
            loadedExtensions,
            loadPaths,
            sassImporters,
            log,
            checksSvelte ? svelteWarnings : undefined,
            normalizeRelativePath(relative(kitDirectory, targetDirectory)),
            precedingStylesheets,
          ),
        // A face or page links the base stylesheet by its path from the
        // target's directory.
        baseSpecifier:
          linksInRender && baseStylesheet !== undefined
            ? linkSpecifierFrom(target, targetDirectory, baseStylesheet)
            : undefined,
        linksInRender,
      });
      stylesheetDependenciesByTarget.set(target, renders.dependenciesOf);
      // Each generated component's import of the naming module, which its
      // template declares among the target's imports, by template.
      const templateNamingImports: Array<{ label: string; specifier: string }> =
        [];

      for (const { templatePath, label, template } of templates) {
        try {
          const result = renders.resultOf(
            { templatePath, label, template },
            diagnostics,
          );
          // Its files are written all the same, to be read; the component
          // stays in the target's indexes, since this build wrote it.
          failed = failed || !result.compiles;

          for (const file of result.files) {
            if (basename(file.path) === LAYER_ORDER_MODULE_FILE) {
              // Written beside what loads it: the sheets here, or where a
              // kit built into packages places them; a component that keeps
              // its styles in its own style block loads it beside itself,
              // in its target's directory either way.
              layerOrderModule = file.content;
              generatedPaths.add(normalizeRelativePath(file.path));
              if (
                layout === undefined ||
                stylesheetPlacementOf(configuration, target) !== "separate-file"
              ) {
                writeLayerOrderModule(
                  target,
                  join(targetDirectory, dirname(file.path)),
                  file.content,
                );
              }
              continue;
            }
            if (
              layout !== undefined &&
              stylesheetExtensions.includes(extname(file.path))
            ) {
              const sheetPath = normalizeRelativePath(file.path);
              emittedSheets.set(
                sheetPath,
                (emittedSheets.get(sheetPath) ?? new Map()).set(
                  target,
                  file.content,
                ),
              );
              stylesheetPaths.push(sheetPath);
              continue;
            }
            const filePath = join(targetDirectory, file.path);
            mkdirSync(dirname(filePath), { recursive: true });
            writeFileSync(filePath, file.content);
            writtenPaths.add(filePath);
            generatedPaths.add(normalizeRelativePath(file.path));
            if (isStylesheetFile(file.path)) {
              stylesheetPaths.push(normalizeRelativePath(file.path));
            }
            if (extname(file.path) === ".html") {
              pagePaths.push(normalizeRelativePath(file.path));
            } else if (!isStylesheetFile(file.path)) {
              const namingImport = namingModuleImportOf(
                normalizeRelativePath(file.path),
                importsOf(filePath),
              );
              if (namingImport !== undefined) {
                templateNamingImports.push({ label, specifier: namingImport });
              }
            }
            console.log(`wrote ${relative(kitDirectory, filePath)}`);
          }

          const componentModule = componentModuleOf(target, result.files);
          if (componentModule !== undefined) {
            barrelModules.push(componentModule);
          }
          const componentFile =
            componentModule ??
            result.files.find((file) => extname(file.path) === ".html")?.path;
          // The component's own stylesheet, never the layer order module a
          // style block loads beside it.
          const stylesheetFile = result.files.find(
            (file) =>
              isStylesheetFile(file.path) &&
              basename(file.path) !== LAYER_ORDER_MODULE_FILE,
          )?.path;
          if (componentFile !== undefined) {
            // A component is known by the module it renders to, which its
            // template's name gives.
            const name = basename(componentFile, extname(componentFile));
            const dependencies = renders.dependenciesOf(name);
            recordBuilt(name, target, {
              component: join(targetDirectory, componentFile),
              ...(stylesheetFile === undefined
                ? {}
                : { stylesheet: join(targetDirectory, stylesheetFile) }),
              ...(dependencies.length === 0
                ? {}
                : { stylesheetDependencies: dependencies }),
            });
          }
        } catch (error) {
          failed = true;
          failedComponents.add(componentNameFromFilePath(templatePath));
          diagnostics.recordError(label, error, target);
        }
      }

      // Carry hand-authored drivers through into dist beside the generated
      // components they compose. The html target has no drivers (its output
      // is static previews, barrel-less); drivers belong to the scripted
      // targets.
      if (target !== "html") {
        // A stylesheet index lands here for a target with SCSS or CSS
        // sheets, or with a failed component whose last entry it keeps,
        // unless the styles package takes it.
        const writesStylesheetIndex = (extension: IndexedExtension): boolean =>
          layout === undefined &&
          !aggregatesNothing &&
          (stylesheetPaths.some((path) => extname(path) === extension) ||
            (failedComponents.size > 0 &&
              `.${configuration.stylingLanguage ?? "css"}` === extension));
        const namingModulePath = join(targetDirectory, NAMING_MODULE_FILE);
        const namingModuleLabel = normalizeRelativePath(
          relative(kitDirectory, namingModulePath),
        );
        const listedDrivers = listDriverFiles(kitDirectory, target);
        // The drivers of the target, by name, whose stylesheets beside them
        // are theirs.
        const driverModuleNames = new Set(
          listedDrivers
            .map((driver) => normalizeRelativePath(driver.relativePath))
            .filter((relativePath) => isDriverModule(target, relativePath))
            .map((relativePath) =>
              basename(relativePath, extname(relativePath)),
            ),
        );
        // A driver by name, with what its module imports, which says the
        // component its own stylesheet's tokens are written for.
        const stylesheetDriverOf = (name: string) => {
          const module = `${name}${componentFileExtensions[target]}`;
          return {
            name,
            label: `drivers/${target}/${module}`,
            // A type-only or commented-out import renders nothing.
            imports: importsOf(
              join(kitDirectory, "src", "drivers", target, module),
              { runtimeOnly: true },
            ),
          };
        };
        // A hand-written component the styling leaves out is not copied,
        // nor is its own stylesheet.
        const drivers = listedDrivers.filter((driver) => {
          const relativePath = normalizeRelativePath(driver.relativePath);
          const owner =
            isDriverModule(target, relativePath) ||
            driverOfStylesheet(relativePath, driverModuleNames) !== undefined
              ? basename(relativePath, extname(relativePath))
              : undefined;
          return !(
            styling !== undefined &&
            owner !== undefined &&
            styling.excludes(owner)
          );
        });
        // Each driver's import of the naming module, by driver.
        const namingImports = new Map(
          drivers.map((driver) => [
            driver,
            namingModuleImportOf(
              normalizeRelativePath(driver.relativePath),
              importsOf(driver.absolutePath),
            ),
          ]),
        );
        // The module imports use-bem or use-suit, so it is written only
        // where a driver, or a generated component its template has import
        // it, does: a kit that never does gets no file that needs the
        // package.
        const writesNamingModule =
          namingModule.content !== undefined &&
          (templateNamingImports.length > 0 ||
            [...namingImports.values()].some(
              (specifier) => specifier !== undefined,
            ));
        if (writesNamingModule) {
          // './naming' has to lead to the module, so no component may share
          // its name.
          const colliding = [...generatedPaths].filter(isNamedAsNamingModule);
          for (const path of colliding) {
            failed = true;
            console.error(
              `${normalizeRelativePath(relative(kitDirectory, join(targetDirectory, path)))}: error: shares its name with the naming module the build writes at ${namingModuleLabel}, which drivers import as './naming'; rename the component`,
            );
          }
          if (colliding.length === 0) {
            mkdirSync(targetDirectory, { recursive: true });
            writeFileSync(namingModulePath, namingModule.content!);
            writtenPaths.add(namingModulePath);
            console.log(`wrote ${namingModuleLabel}`);
          }
          // A kit built into packages fails where its target packages are
          // written; a single-package kit is told here.
          const missingDependency =
            layout === undefined
              ? namingModuleDependencyWarning(
                  kitDirectory,
                  namingModule.packageName!,
                )
              : undefined;
          if (missingDependency !== undefined) {
            diagnostics.record("package.json", "warning", missingDependency);
          }
        }
        // A kit that keeps a naming module of its own among a target's
        // drivers, under a styling the build writes none for, has the
        // import lead to that one.
        const ownsNamingModule = drivers.some((driver) =>
          isNamedAsNamingModule(normalizeRelativePath(driver.relativePath)),
        );
        // A generated component whose template imports the naming module,
        // under a styling the build writes none for, would import a file
        // that is not there.
        if (namingModule.content === undefined && !ownsNamingModule) {
          for (const { label, specifier } of templateNamingImports) {
            failed = true;
            console.error(
              namingModuleImportError(
                label,
                specifier,
                stylingLabel,
                namingModule.absence,
                "component",
              ),
            );
          }
        }
        for (const driver of drivers) {
          const relativePath = normalizeRelativePath(driver.relativePath);
          if (generatedPaths.has(relativePath)) {
            failed = true;
            console.error(
              `drivers/${target}/${driver.relativePath}: error: collides with generated ${distDirectory}/${target}/${driver.relativePath}; a driver must compose its Visual under a distinct name, never restate it`,
            );
            continue;
          }
          const destinationPath = join(targetDirectory, driver.relativePath);
          const reserved = reservedOutputPath(
            relativePath,
            writesLinks,
            writesStylesheetIndex,
          );
          if (reserved !== undefined) {
            failed = true;
            console.error(
              `drivers/${target}/${driver.relativePath}: error: collides with ${reserved} the build writes at ${normalizeRelativePath(relative(kitDirectory, destinationPath))}; rename the driver`,
            );
            continue;
          }
          if (writesNamingModule && isNamedAsNamingModule(relativePath)) {
            failed = true;
            console.error(
              `drivers/${target}/${driver.relativePath}: error: shares its name with the naming module the build writes at ${namingModuleLabel}, which drivers import as './naming'; rename the driver`,
            );
            continue;
          }
          const namingImport = namingImports.get(driver);
          if (
            namingImport !== undefined &&
            namingModule.content === undefined &&
            !ownsNamingModule
          ) {
            failed = true;
            console.error(
              namingModuleImportError(
                `drivers/${target}/${driver.relativePath}`,
                namingImport,
                stylingLabel,
                namingModule.absence,
              ),
            );
            continue;
          }
          // A driver's own stylesheet is written with its naming tokens
          // spelled in the styling's convention; any other file is copied.
          const stylesheetDriver = driverOfStylesheet(
            relativePath,
            driverModuleNames,
          );
          let content: string | undefined;
          if (stylesheetDriver !== undefined) {
            const written = writeDriverStylesheet(
              `drivers/${target}/${driver.relativePath}`,
              readFileSync(driver.absolutePath, "utf8"),
              stylesheetDriverOf(stylesheetDriver),
              namingModule,
              stylingLabel,
              [...templatesByName].map(([componentName, entry]) => ({
                template: entry.template,
                componentName,
              })),
              stylesheets.extensions,
            );
            if (written.errors.length > 0) {
              failed = true;
              for (const error of written.errors) {
                console.error(error);
              }
              continue;
            }
            content = written.text;
          }
          mkdirSync(dirname(destinationPath), { recursive: true });
          if (content === undefined) {
            copyFileSync(driver.absolutePath, destinationPath);
          } else {
            writeFileSync(destinationPath, content);
          }
          writtenPaths.add(destinationPath);
          console.log(`wrote ${relative(kitDirectory, destinationPath)}`);

          if (isDriverModule(target, relativePath)) {
            barrelModules.push(relativePath);
            recordBuilt(basename(relativePath, extname(relativePath)), target, {
              component: destinationPath,
            });
          }
        }
      }

      if (layout !== undefined) {
        // Placed in the styles package once every target has rendered.
        packagedTargets.push({
          target,
          targetDirectory,
          stylesheets: stylesheetPaths,
          failedComponents,
          kept,
        });
      } else if (!aggregatesNothing) {
        writeIndexOf(
          kitDirectory,
          targetDirectory,
          stylesheetPaths.map((path) => join(targetDirectory, path)),
          failedComponents,
          kept,
          writtenPaths,
          stylingLayerOf(configuration)?.order,
          indexOrdering,
        );
      }

      // Under 'both' the linked modules link the compiled sheets from
      // `linked/`, and the pages from beside them; otherwise the compiled sheets are only
      // for consumers, and one that differs per target lands beside its
      // source.
      if (layout === undefined) {
        stylesheetTargets.push({
          target,
          targetDirectory,
          stylesheets: stylesheetPaths,
          ...(targetLink === "both"
            ? target === "html"
              ? { linkDirectory: targetDirectory }
              : {}
            : {
                linkDirectory: targetDirectory,
                differingDirectory: targetDirectory,
              }),
        });
      }

      if (linksPages) {
        linkedPages = {
          targetDirectory,
          pages: pagePaths,
        };
      }

      if (target === "html" || barrelModules.length === 0) {
        continue;
      }

      if (!writesLinks) {
        const barrelPath = join(targetDirectory, "index.ts");
        writeBarrel(
          kitDirectory,
          barrelPath,
          writtenPaths,
          withLastEntries(
            barrelPath,
            barrelModules.map((modulePath) =>
              barrelEntry(
                target,
                basename(modulePath, extname(modulePath)),
                `./${moduleSpecifier(target, modulePath)}`,
              ),
            ),
            failedComponents,
            kept,
          ),
        );
        continue;
      }

      // The linked modules wait for every target: a stylesheet compiled the
      // same on all of them is written once and linked from each.
      linkedTargets.push({
        target,
        targetDirectory,
        modules: barrelModules,
        failedComponents,
        kept,
      });
    }
  } finally {
    for (const line of diagnostics.lines(configuration.targets)) {
      console.error(
        styling === undefined ? line : `${styling.delivery.name}: ${line}`,
      );
    }
    if (
      configuration.targets.includes("svelte") &&
      svelteWarnings === undefined &&
      styling?.delivery.isDefault !== false
    ) {
      console.error(SVELTE_CHECK_SKIPPED_NOTE);
    }
  }

  // The theme variables and base rules the converted components read, once
  // every target has converted its utilities.
  let manifestConfiguration = configuration;
  // A compiler loaded only to tell which classes are utilities converts
  // nothing, so its build has no theme stylesheet to load.
  const tailwindTheme =
    configuration.tailwind?.output === "styles"
      ? (loadedExtensions.tailwindCompiler?.themeCss() ?? "")
      : "";
  if (tailwindTheme !== "") {
    const themePath = join(
      layout?.styles.directory ?? kitDirectory,
      configuration.compiledStylesheetDirectory ??
        defaultCompiledStylesheetDirectory,
      TAILWIND_THEME_FILE,
    );
    mkdirSync(dirname(themePath), { recursive: true });
    writeFileSync(themePath, tailwindTheme);
    writtenPaths.add(themePath);
    console.log(
      `wrote ${normalizeRelativePath(relative(kitDirectory, themePath))}`,
    );
    // The manifest lists it as a shared module, so a consumer who owns the
    // kit's shared modules gets it with the first component they add.
    manifestConfiguration = {
      ...configuration,
      add: {
        ...configuration.add,
        shared: [
          ...(configuration.add?.shared ?? []),
          {
            name: TAILWIND_THEME_MODULE,
            source: normalizeRelativePath(relative(kitDirectory, themePath)),
          },
        ],
        // Nothing imports the stylesheet, so add says to load it.
        notes: [...(configuration.add?.notes ?? []), TAILWIND_THEME_NOTE],
      },
    };
  }

  // A kit whose output still needs the consumer's Tailwind build says so.
  const tailwindNotes = [
    ...(tailwindWritesApply(configuration)
      ? [tailwindApplyNote(configuration.tailwind?.reference ?? "tailwindcss")]
      : []),
    ...(configuration.styling.includes("tailwind") &&
    configuration.tailwind?.output === "styles" &&
    configuration.tailwind.unconvertible === "keep-class"
      ? [TAILWIND_KEPT_CLASS_NOTE]
      : []),
  ];
  if (tailwindNotes.length > 0) {
    manifestConfiguration = {
      ...manifestConfiguration,
      add: {
        ...manifestConfiguration.add,
        notes: [...(manifestConfiguration.add?.notes ?? []), ...tailwindNotes],
      },
    };
  }

  if (layout !== undefined) {
    const placed = placeStylesheets(
      kitDirectory,
      layout,
      configuration,
      emittedSheets,
      packagedTargets,
      writtenPaths,
      layerOrderModule === undefined
        ? undefined
        : { content: layerOrderModule, write: writeLayerOrderModule },
      indexOrdering,
    );
    stylesheetTargets.push(...placed);
    // Each component's stylesheet is where the styles package holds it.
    for (const entry of placed) {
      for (const perTarget of builtComponents.values()) {
        const built = perTarget[entry.target];
        if (built?.stylesheet === undefined) continue;
        const sheet = normalizeRelativePath(
          relative(entry.targetDirectory, built.stylesheet),
        );
        built.stylesheet = entry.sources?.get(sheet) ?? built.stylesheet;
      }
    }
  }

  const emitsStylesheets = stylesheetTargets.some(
    (entry) => entry.stylesheets.length > 0,
  );
  if (
    emitsStylesheets ||
    linkedTargets.length > 0 ||
    linkedPages !== undefined
  ) {
    // Each component's sheet is compiled for the linked modules, or for a
    // consumer who owns a component and imports the kit's CSS for its
    // stylesheet, which a kit offers by declaring partial ownership. A kit
    // that declares nothing compiles no more than its linked modules need.
    const compilesSheets =
      configuration.stylesheetLink === "both" ||
      configuration.add?.ownership === "partial";
    // Under 'both' the linked modules and pages link the base stylesheet
    // too, compiled as the components' sheets are.
    const compiledTargets =
      configuration.stylesheetLink === "both" && baseStylesheetKey !== undefined
        ? stylesheetTargets.map((entry) =>
            stylesheetLinkOf(configuration, entry.target) !== "both"
              ? entry
              : {
                  ...entry,
                  stylesheets: [
                    ...entry.stylesheets,
                    `${baseStylesheetKey}${extname(baseStylesheet!)}`,
                  ],
                  sources: new Map(entry.sources ?? []).set(
                    `${baseStylesheetKey}${extname(baseStylesheet!)}`,
                    baseStylesheet!,
                  ),
                },
          )
        : stylesheetTargets;
    const compiled = compileLinkedStylesheets({
      targets: compilesSheets
        ? compiledTargets
        : compiledTargets.map((entry) => ({
            ...entry,
            stylesheets: entry.stylesheets.filter(
              (path) => extname(path) === ".css",
            ),
          })),
      loadPaths,
      importers: sassImporters,
      layerOrder: stylingLayerOf(configuration)?.order,
      extensions: stylesheets.extensions,
      sharedDirectory: join(
        layout?.styles.directory ?? kitDirectory,
        configuration.compiledStylesheetDirectory ??
          defaultCompiledStylesheetDirectory,
      ),
      // In a kit built into packages, a linked module imports its stylesheet
      // from the styles package, by the specifier that package publishes it
      // under, and the base stylesheet from the package that holds it.
      ...(layout !== undefined && configuration.stylesheetLink === "both"
        ? {
            linkSpecifier: (path: string) => {
              const found = packageOfPath(layout.packages, path);
              return found === undefined
                ? undefined
                : importOf(
                    found.package.name,
                    found.package.packageJson.exports,
                    found.path,
                  );
            },
          }
        : {}),
    });
    for (const writtenPath of compiled.writtenPaths) {
      writtenPaths.add(writtenPath);
      console.log(`wrote ${relative(kitDirectory, writtenPath)}`);
    }
    for (const error of compiled.errors) {
      failed = true;
      console.error(error);
    }
    if (layout !== undefined && compiled.unlinked.length > 0) {
      failed = true;
      const stylesPackage = join(layout.styles.directory, "package.json");
      const paths = compiled.unlinked.map((path) =>
        normalizeRelativePath(relative(layout.styles.directory, path)),
      );
      const directory = posix.dirname(paths[0]);
      console.error(
        `${normalizeRelativePath(relative(kitDirectory, stylesPackage))}: error: no export reaches ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more` : ""}, which the linked modules import; for example, add "./${directory.replace(/^dist\/?/, "") || "stylesheets"}/*.css": "./${directory}/*.css" to "exports"`,
      );
    }
    for (const linkedTarget of linkedTargets) {
      const linked = writeLinks(
        kitDirectory,
        linkedTarget,
        compiled.links.get(linkedTarget.target) ?? new Map(),
        writtenPaths,
        distDirectory,
        {
          baseKey: baseStylesheetKey,
          dependenciesOf:
            stylesheetDependenciesByTarget.get(linkedTarget.target) ??
            (() => []),
        },
      );
      for (const output of linked) {
        const built = builtComponents.get(output.name)?.[linkedTarget.target];
        if (built !== undefined) {
          built.linked = join(linkedTarget.targetDirectory, output.path);
        }
      }
    }
    if (linkedPages !== undefined) {
      linkPages(
        linkedPages,
        compiled.links.get("html") ?? new Map(),
        baseStylesheetKey,
        stylesheetDependenciesByTarget.get("html") ?? (() => []),
      );
    }
    for (const [target, paths] of compiled.compiledPaths) {
      for (const [moduleKey, css] of paths) {
        const built = builtComponents.get(moduleKey)?.[target];
        if (built !== undefined) {
          built.css = css;
        }
      }
    }
  }

  const previousRecord = readBuildRecord(kitDirectory);

  // The manifest describes a whole build, so a failed one leaves the last
  // good manifest in place. In a kit built into packages, each target's
  // package gets its package.json, its consumer command and a manifest of
  // its own; the kit root gets none.
  if (!failed && layout === undefined) {
    failed = !writeKitManifest(
      kitDirectory,
      manifestConfiguration,
      configurationName,
      templates,
      builtComponents,
      [...new Set([...layerOrderModulesByTarget.values()].flat())],
      writtenPaths,
      undefined,
      styling?.printed,
      styling === undefined
        ? undefined
        : {
            distDirectory,
            collect: (manifest) => {
              styling.manifest = manifest;
            },
            exportGaps: styling.exportGaps,
            checked: () => {
              styling.exportsChecked = true;
            },
          },
    );
  } else if (!failed && layout !== undefined) {
    for (const [target, targetPackage] of layout.targets) {
      const danglingImports = danglingRelativeImportsOf({
        kitDirectory,
        layout,
        targetPackage,
        stylesheets: stylesheetTargets.find((entry) => entry.target === target),
        writtenPaths,
        previousRecord,
        stylesheetLink: configuration.stylesheetLink ?? "component",
      });
      if (danglingImports.length > 0) {
        for (const error of danglingImports) {
          console.error(error);
        }
        failed = true;
        continue;
      }
      const result = writeTargetPackage({
        layout,
        target,
        configuration,
        imports: packageImportsOf(
          kitDirectory,
          targetPackage.directory,
          writtenPaths,
        ),
      });
      for (const error of result.errors) {
        console.error(error);
      }
      if (result.errors.length > 0) {
        failed = true;
        continue;
      }
      targetPackage.packageJson = result.packageJson;
      if (result.written) {
        console.log(
          `wrote ${normalizeRelativePath(relative(kitDirectory, join(targetPackage.directory, "package.json")))}`,
        );
      }
      const directoryLabel = normalizeRelativePath(
        relative(kitDirectory, targetPackage.directory),
      );
      writeConsumerCli(targetPackage.directory, {
        report: (line) => console.log(`${directoryLabel}: ${line}`),
      });
      targetPackage.packageJson = readPackageJson(targetPackage.directory);
    }
    if (!failed) {
      const printed = new Set<string>();
      for (const target of layout.targets.keys()) {
        failed =
          !writeKitManifest(
            kitDirectory,
            manifestConfiguration,
            configurationName,
            templates,
            builtComponents,
            layerOrderModulesByTarget.get(target) ?? [],
            writtenPaths,
            { layout, target },
            printed,
          ) || failed;
      }
    }
  }

  for (const [target, kept] of keptByTarget) {
    if (kept.size > 0) {
      const names = [...kept].join(", ");
      console.error(
        `${distDirectory}/${target}: warning: ${names} failed to build, so ${kept.size === 1 ? "its" : "their"} files from the last build stay, and the target's index files keep naming them until a build succeeds`,
      );
    }
  }

  // One styling of several hands its result back: the stylings share the
  // manifest, the build record and the consumer command.
  if (styling !== undefined) {
    styling.failed = failed;
    return;
  }

  finishBuild(
    kitDirectory,
    writtenPaths,
    previousRecord,
    failed,
    outputRoots,
    layout,
    consumerCliMinimumOf(configuration),
  );
}

/**
 * The lowest consumer CLI release a kit's manifest needs: one that reads
 * each target's placement when, in any styling, the targets place their
 * stylesheets differently and the manifest records
 * `targetStylesheetPlacements`; none otherwise.
 */
function consumerCliMinimumOf(
  configuration: KitConfiguration,
): string | undefined {
  const configurations =
    configuration.stylings === undefined
      ? [configuration]
      : stylingDeliveriesOf(configuration).map(
          (delivery) => delivery.configuration,
        );
  return configurations.some(
    (each) =>
      new Set(each.targets.map((target) => stylesheetPlacementOf(each, target)))
        .size > 1,
  )
    ? PER_TARGET_PLACEMENT_CONSUMER_CLI
    : undefined;
}

/**
 * Ends a build: records the files it wrote, removes what the previous build
 * wrote and this one did not, keeps the kit's consumer command current, and
 * sets a failing exit code for a build that failed.
 *
 * @param kitDirectory - The kit root directory.
 * @param writtenPaths - Every file the build wrote.
 * @param previousRecord - The previous build's record.
 * @param failed - Whether the build failed anywhere.
 * @param outputRoots - Every package directory the build writes into, the
 *   kit root first.
 * @param layout - The layout of a kit built into packages.
 */
function finishBuild(
  kitDirectory: string,
  writtenPaths: Set<string>,
  previousRecord: BuildRecord,
  failed: boolean,
  outputRoots: string[],
  layout?: KitLayout,
  consumerCliMinimum?: string,
): void {
  // A build that failed somewhere may not have written everything it owns -
  // a template that failed to load still has its output from the last good
  // build - so it removes nothing and keeps the previous record's entries.
  if (failed) {
    writeBuildRecord(kitDirectory, writtenPaths, previousRecord);
  } else {
    const stale = removeStaleOutput(
      kitDirectory,
      previousRecord,
      writtenPaths,
      outputRoots,
    );
    for (const path of stale.removed) {
      console.log(`removed ${path}`);
    }
    for (const path of stale.kept) {
      console.error(
        `${path}: warning: no longer built, but changed since the build wrote it; left in place`,
      );
    }
    for (const [directory, paths] of groupedByDirectory(stale.outside)) {
      const files =
        paths.length === 1
          ? `the file the last build wrote there (${paths[0]}) is`
          : `the ${paths.length} files the last build wrote there (${paths[0]} and ${paths.length - 1} more) are`;
      console.error(
        `${directory}: warning: the build no longer writes into this directory, so ${files} left in place and no longer tracked`,
      );
    }
    writeBuildRecord(kitDirectory, writtenPaths);
  }

  // The consumer CLI lives in its own package: keep the kit's shim and its
  // dependency range current, so a kit scaffolded by an earlier release moves
  // to the current CLI. Unchanged files are not rewritten, and a dependency
  // spec the current version satisfies, or one that is the kit's own choice
  // (a pin, a file:, link: or workspace: spec), is kept.
  // A kit built into packages runs its consumer command from each target's
  // package, so the kit root keeps none.
  if (layout === undefined) {
    writeConsumerCli(kitDirectory, {
      report: (line) => console.log(line),
      warn: (line) => console.error(line),
      minimumVersion: consumerCliMinimum,
    });
  } else if (hasConsumerCli(kitDirectory)) {
    console.error(
      `bin/add.mjs: warning: the kit root still has the consumer command, which has no manifest to read now that each target's package runs its own (${[
        ...layout.targets.keys(),
      ]
        .map((target) => targetCommandName(layout.kitName, target))
        .join(
          ", ",
        )}); remove bin/add.mjs and its "bin" entry from the kit root's package.json`,
    );
  }

  if (failed) {
    process.exitCode = 1;
  }
}

/**
 * Writes the kit manifest, or prints why it cannot be written.
 *
 * @returns Whether the manifest was written.
 */
function writeKitManifest(
  kitDirectory: string,
  configuration: KitConfiguration,
  configurationName: string,
  templates: LoadedTemplate[],
  builtComponents: Map<
    string,
    Partial<Record<TargetName, BuiltComponentFiles>>
  >,
  layerOrderModules: string[],
  writtenPaths: Set<string>,
  packages?: { layout: KitLayout; target: ScriptedTargetName },
  printed: Set<string> = new Set(),
  styling?: {
    distDirectory: string;
    collect: (manifest: KitManifest) => void;
    /** Where the styling's missing exports go, reported for every styling. */
    exportGaps: ExportGaps[];
    /** Called once the styling's exports are checked. */
    checked: () => void;
  },
): boolean {
  const parts = new Map<string, string[]>();
  const templateNames = new Set<string>();
  for (const { template } of templates) {
    if (Array.isArray(template)) continue;
    templateNames.add(template.name);
    if (template.parts !== undefined) {
      parts.set(template.name, template.parts);
    }
  }
  // A compound whose root has no template, such as a hand-written
  // component, lists its parts in the configuration instead.
  const configurationErrors: string[] = [];
  for (const [root, rootParts] of Object.entries(configuration.parts ?? {})) {
    if (templateNames.has(root)) {
      configurationErrors.push(
        `${configurationName}: error: parts names '${root}', which has a template; list its parts in the template's parts instead`,
      );
    } else if (!builtComponents.has(root)) {
      configurationErrors.push(
        `${configurationName}: error: parts names '${root}', which is not a component of the kit`,
      );
    } else {
      parts.set(root, rootParts);
    }
  }
  const {
    manifest,
    errors: manifestErrors,
    warnings,
    exportGaps,
  } = createKitManifest({
    kitDirectory,
    configuration,
    configurationName,
    components: builtComponents,
    parts,
    layerOrderModules,
    ...(packages === undefined ? {} : { packages }),
    ...(styling === undefined
      ? {}
      : { distDirectory: styling.distDirectory, deferExportGaps: true }),
  });
  const errors = [...configurationErrors, ...manifestErrors];
  // Each target's manifest of a kit built into packages reports what they
  // share, such as a shared module's gaps, once.
  for (const line of [...warnings, ...errors]) {
    if (printed.has(line)) continue;
    printed.add(line);
    console.error(line);
  }
  styling?.checked();
  if (exportGaps !== undefined) {
    styling?.exportGaps.push(exportGaps);
  }
  if (errors.length > 0 || exportGaps !== undefined) {
    return false;
  }
  // One styling of several: its manifest is joined with the others'.
  if (styling !== undefined) {
    styling.collect(manifest);
    return true;
  }
  const manifestPath = join(
    packages?.layout.targets.get(packages.target)?.directory ?? kitDirectory,
    KIT_MANIFEST_PATH,
  );
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writtenPaths.add(manifestPath);
  console.log(`wrote ${relative(kitDirectory, manifestPath)}`);
  return true;
}

/** A template loaded and validated, ready to render for each target. */
interface LoadedTemplate {
  templatePath: string;
  /** Its path relative to the kit, which its diagnostics are labeled with. */
  label: string;
  template: Template;
}

/** A kit's templates as loaded, and the ones that failed to load. */
interface LoadedTemplates {
  templates: LoadedTemplate[];
  failed: boolean;
  failedComponents: string[];
}

/**
 * Loads and validates each template once, as it is the same for every
 * target: one that fails is reported once, not once per target, and is left
 * out. Each is validated for every scripted target, as a kit builds them
 * all. Two templates whose component names are the same, or differ only by
 * case, would write the same files, so the second is an error.
 *
 * A template with a stylesheet beside it (`card.styles.css` beside
 * `card.ts`) takes that stylesheet's rules onto its nodes here, so every
 * target renders it as a template that carries the styles itself; a
 * stylesheet that cannot be attached is the template's error. Without
 * `stylesheets` the templates are loaded as authored, for a caller that
 * attaches them itself ({@link attachStylesheets}).
 */
async function loadTemplates(
  kitDirectory: string,
  templatePaths: string[],
  diagnostics: DiagnosticLog,
  stylesheets?: SiblingStylesheetOptions,
): Promise<LoadedTemplates> {
  let failed = false;
  const templates: LoadedTemplate[] = [];
  const failedComponents: string[] = [];
  const firstByFoldedName = new Map<string, { name: string; label: string }>();
  for (const templatePath of templatePaths) {
    const label = relative(kitDirectory, templatePath);
    try {
      const authored = await loadTemplate(templatePath);
      validateTemplate(authored, { extensions: everyTargetExtension() });
      const template =
        stylesheets === undefined
          ? authored
          : await attachSiblingStylesheet(authored, templatePath, {
              ...stylesheets,
              onWarning: (message) =>
                diagnostics.record(label, "warning", message),
            });
      const name = componentNameOf(template, templatePath);
      const first = firstByFoldedName.get(name.toLowerCase());
      if (first !== undefined) {
        throw new Error(
          first.name === name
            ? `The component name '${name}' is also ${first.label}'s, and the two would write the same files; give one another name`
            : `The component name '${name}' differs from ${first.label}'s '${first.name}' only by case, and the two would write the same files where file names ignore case; give one another name`,
        );
      }
      firstByFoldedName.set(name.toLowerCase(), { name, label });
      templates.push({ templatePath, label, template });
    } catch (error) {
      failed = true;
      failedComponents.push(componentNameFromFilePath(templatePath));
      diagnostics.recordError(label, error);
    }
  }
  return { templates, failed, failedComponents };
}

/**
 * Attaches each loaded template's sibling stylesheet, by the classes one
 * build's styling extensions give its nodes: what a kit delivered in
 * several stylings does once per styling, over templates loaded once. A
 * stylesheet that cannot be attached, such as one whose rule names a class
 * the styling gives no node, is that template's error, and the template is
 * left out.
 */
async function attachStylesheets(
  authored: LoadedTemplates,
  stylesheets: SiblingStylesheetOptions,
  diagnostics: DiagnosticLog,
): Promise<LoadedTemplates> {
  let failed = authored.failed;
  const failedComponents = [...authored.failedComponents];
  const templates: LoadedTemplate[] = [];
  // A stylesheet written for another styling may name the classes of the
  // components a slot receives, re-spelled through theirs.
  const options: SiblingStylesheetOptions =
    stylesheets.stylesheetStyling === undefined
      ? stylesheets
      : {
          ...stylesheets,
          otherComponents: Object.fromEntries(
            authored.templates.map(({ template, templatePath }) => [
              componentNameOf(template, templatePath),
              template,
            ]),
          ),
        };
  for (const { templatePath, label, template } of authored.templates) {
    try {
      const attached = await attachSiblingStylesheet(template, templatePath, {
        ...options,
        onWarning: (message) => diagnostics.record(label, "warning", message),
      });
      for (const warning of uncarriedStyleWarnings(
        attached,
        componentNameOf(attached, templatePath),
        options,
      )) {
        diagnostics.record(label, "warning", warning);
      }
      templates.push({ templatePath, label, template: attached });
    } catch (error) {
      failed = true;
      failedComponents.push(componentNameFromFilePath(templatePath));
      diagnostics.recordError(label, error);
    }
  }
  return { templates, failed, failedComponents };
}

/** What the build says when the kit builds the Svelte target and has no
 *  Svelte 5 or later to compile its components with. */
const SVELTE_CHECK_SKIPPED_NOTE =
  "note: the Svelte components were not compile-checked, because Svelte 5 or later is not installed in this kit. Install Svelte 5 or later as a devDependency to check them.";

/**
 * The check of the Svelte target's components against the kit's own Svelte
 * compiler, when the kit builds that target and has Svelte 5 or later
 * installed.
 */
function svelteWarningCheckOf(
  kitDirectory: string,
  configuration: KitConfiguration,
): SvelteWarningCheck | undefined {
  return configuration.targets.includes("svelte")
    ? createSvelteWarningCheck(kitDirectory, configuration.svelte?.mode)
    : undefined;
}

/**
 * The name a template's files are written under: the one a component
 * template declares, else its file's name in PascalCase.
 */
function componentNameOf(template: Template, templatePath: string): string {
  const declared =
    !Array.isArray(template) && template.type === "component"
      ? template.name
      : undefined;
  return typeof declared === "string" && declared !== ""
    ? declared
    : componentNameFromFilePath(templatePath);
}

/**
 * Renders a template for one target as the build does, recording the
 * render's warnings. Under `stylesheetLink: 'both'` every target renders
 * unlinked. A failing render throws. For the Svelte target, what the Svelte
 * compiler says of each emitted component is recorded too, with its code and
 * its place in the emitted file: a warning as a warning, and a component it
 * cannot compile as an error, reported through `compiles`. The caller still
 * writes that component's files, so the author can read what failed.
 */
function renderTemplate(
  { templatePath, label, template }: LoadedTemplate,
  target: TargetName,
  configuration: KitConfiguration,
  loadedExtensions: LoadedExtensionOptions,
  loadPaths: string[],
  sassImporters: KitSassImporters,
  diagnostics: DiagnosticLog,
  svelteWarnings?: SvelteWarningCheck,
  outputDirectory = `dist/${target}`,
  precedingStylesheets: string[] = [],
): ReturnType<typeof processTemplate> & { compiles: boolean } {
  const result = processTemplate(template, {
    componentName: componentNameFromFilePath(templatePath),
    // The stylesheet language and the class scope are extensions among
    // them, each built from the kit's configuration.
    extensions: buildExtensions(target, configuration, {
      ...loadedExtensions,
      sass: { loadPaths, importers: sassImporters },
    }),
    // A kit is built for every target, so each target's build reserves
    // every target's names and gives a prop the same alias.
    reserveNamesOf: everyTargetExtension(),
    styling: {
      placement: stylesheetPlacementOf(configuration, target),
      nesting: configuration.stylingNesting ?? "flat",
      stylesheetLink: ((link) => (link === "both" ? "none" : link))(
        stylesheetLinkOf(configuration, target),
      ),
      layer: stylingLayerOf(configuration),
      ...(precedingStylesheets.length === 0 ? {} : { precedingStylesheets }),
    },
  });
  for (const warning of result.warnings) {
    const location =
      warning.nodePath === undefined || warning.nodePath === ""
        ? ""
        : ` (at ${warning.nodePath})`;
    diagnostics.record(
      label,
      warning.kind === "note" ? "note" : "warning",
      `${warning.message}${location}`,
      target,
    );
  }
  let compiles = true;
  if (target === "svelte" && svelteWarnings !== undefined) {
    for (const file of result.files) {
      if (extname(file.path) !== ".svelte") {
        continue;
      }
      const emittedPath = `${outputDirectory}/${normalizeRelativePath(file.path)}`;
      for (const warning of svelteWarnings(file.content, file.path)) {
        const position =
          warning.line === undefined
            ? ""
            : `:${warning.line}${warning.column === undefined ? "" : `:${warning.column}`}`;
        diagnostics.record(
          label,
          warning.severity,
          `${warning.code}: ${warning.message} (at ${emittedPath}${position})`,
          target,
        );
        compiles = compiles && warning.severity !== "error";
      }
    }
  }
  return { ...result, compiles };
}

/** One template's render for a target, as the build wrote it. */
type RenderResult = ReturnType<typeof renderTemplate>;

/** What {@link createTargetRenders} needs. */
interface TargetRendersInput {
  target: TargetName;
  /** Each component's loaded template, by component name. */
  templatesByName: ReadonlyMap<string, LoadedTemplate>;
  graph: StylesheetGraph;
  /**
   * Renders a template with the stylesheets it links ahead of its own,
   * recording its diagnostics in the log, and its Svelte compiler checks
   * when asked.
   */
  render: (
    entry: LoadedTemplate,
    precedingStylesheets: string[],
    log: DiagnosticLog,
    checksSvelte: boolean,
  ) => RenderResult;
  /** The specifier a face or page links the base stylesheet by. */
  baseSpecifier: string | undefined;
  /** Whether the faces and pages link what precedes their own stylesheet. */
  linksInRender: boolean;
}

/** A target's renders, each made once, in the order the links need. */
interface TargetRenders {
  /**
   * A template's render, its diagnostics recorded into the build's log now,
   * so they keep the templates' order whatever order they rendered in.
   *
   * @throws The render's error.
   */
  resultOf: (entry: LoadedTemplate, diagnostics: DiagnosticLog) => RenderResult;
  /** The components whose stylesheets a component links ahead of its own. */
  dependenciesOf: (name: string) => string[];
}

/**
 * Renders a target's templates as their stylesheet links need: a component
 * links the stylesheets of the components it depends on that have one,
 * so each of those renders first. A component in a cycle is rendered once
 * more without its links, to tell whether it has a stylesheet. Each render's
 * diagnostics wait in a buffer until {@link TargetRenders.resultOf} asks
 * for it.
 */
function createTargetRenders(input: TargetRendersInput): TargetRenders {
  const { target, templatesByName, graph } = input;
  const renders = new Map<
    string,
    {
      result?: RenderResult;
      error?: unknown;
      replay: (log: DiagnosticLog) => void;
    }
  >();
  // Each component's emitted stylesheet, relative to the target directory,
  // or `undefined` for one with none.
  const sheets = new Map<string, string | undefined>();
  const dependencies = new Map<string, string[]>();
  const rendering = new Set<string>();

  const sheetOfResult = (result: RenderResult): string | undefined =>
    result.files.find(
      (file) =>
        isStylesheetFile(file.path) &&
        basename(file.path) !== LAYER_ORDER_MODULE_FILE,
    )?.path;

  const sheetOf = (name: string): string | undefined => {
    if (sheets.has(name)) return sheets.get(name);
    const entry = templatesByName.get(name);
    if (entry === undefined) return undefined;
    if (rendering.has(name)) {
      // A cycle leads back here: whether it has a stylesheet does not
      // depend on what it links.
      try {
        const provisional = input.render(
          entry,
          [],
          bufferedDiagnosticLog().log,
          false,
        );
        sheets.set(name, sheetOfResult(provisional));
      } catch {
        sheets.set(name, undefined);
      }
      return sheets.get(name);
    }
    renderOf(name);
    return sheets.get(name);
  };

  const dependenciesOf = (name: string): string[] => {
    const known = dependencies.get(name);
    if (known !== undefined) return known;
    const resolved = stylesheetDependenciesOf(name, graph, {
      followComposed: target === "html",
      hasStylesheet: (component) => sheetOf(component) !== undefined,
    });
    dependencies.set(name, resolved);
    return resolved;
  };

  const renderOf = (name: string): void => {
    if (renders.has(name)) return;
    const entry = templatesByName.get(name)!;
    rendering.add(name);
    const preceding = input.linksInRender
      ? [
          ...(input.baseSpecifier === undefined ? [] : [input.baseSpecifier]),
          ...dependenciesOf(name).map((dependency) =>
            dependencySpecifier(target, sheetOf(dependency)!),
          ),
        ]
      : [];
    const buffered = bufferedDiagnosticLog();
    try {
      const result = input.render(entry, preceding, buffered.log, true);
      renders.set(name, { result, replay: buffered.replay });
      sheets.set(name, sheetOfResult(result));
    } catch (error) {
      renders.set(name, { error, replay: buffered.replay });
      sheets.set(name, undefined);
    }
    rendering.delete(name);
  };

  return {
    resultOf(entry, diagnostics) {
      const name = componentNameOf(entry.template, entry.templatePath);
      renderOf(name);
      const rendered = renders.get(name)!;
      rendered.replay(diagnostics);
      if (rendered.result === undefined) throw rendered.error;
      return rendered.result;
    },
    dependenciesOf(name) {
      return templatesByName.has(name) ? dependenciesOf(name) : [];
    },
  };
}

/**
 * A log that holds what is recorded in it, for a caller to record into
 * another log later, in its own order.
 */
function bufferedDiagnosticLog(): {
  log: DiagnosticLog;
  replay: (into: DiagnosticLog) => void;
} {
  const recorded: Array<(into: DiagnosticLog) => void> = [];
  const log: DiagnosticLog = {
    record: (...entry) => {
      recorded.push((into) => into.record(...entry));
    },
    recordError: (...entry) => {
      recorded.push((into) => into.recordError(...entry));
    },
    lines: () => [],
    entries: () => [],
  };
  return {
    log,
    replay: (into) => {
      for (const record of recorded) record(into);
    },
  };
}

/**
 * The specifier a face or page links another component's stylesheet by, in
 * the target's form for its own: the file's name on the html target, a
 * `./`-prefixed path on a scripted one, without the `.ts` of a stylesheet
 * that is a script module.
 */
function dependencySpecifier(target: TargetName, sheet: string): string {
  const path = normalizeRelativePath(sheet);
  if (target === "html") return path;
  const specifier = path.endsWith(".css.ts") ? path.slice(0, -3) : path;
  return specifier.startsWith(".") ? specifier : `./${specifier}`;
}

/**
 * The specifier a file in a target's directory links a file elsewhere in
 * the kit by: its relative path, `./`-prefixed on a scripted target.
 */
function linkSpecifierFrom(
  target: TargetName,
  fromDirectory: string,
  file: string,
): string {
  const path = normalizeRelativePath(relative(fromDirectory, file));
  if (target === "html") return path;
  return path.startsWith(".") ? path : `./${path}`;
}

/** What building a kit's components reports, without the build. */
export interface KitDiagnostics {
  /** What fails the build: the configuration, or a template that fails to
   *  load, validate or render for a target. */
  errors: string[];
  /** What the build warns of. */
  warnings: string[];
}

/**
 * Reports what `scaffold-ui-kit build` reports for a kit's components,
 * writing no output: each template in `src/components/` is loaded, validated and rendered for every
 * configured target the way the build renders it. Each line names the
 * template by its path in the kit, labeled with the targets that report it
 * when not all of them do, as the build prints it. It covers validation,
 * rendering and the Svelte compiler's warnings for the Svelte target's
 * components; a driver colliding with a generated file and the stylesheets
 * compiled under `stylesheetLink: 'both'` are the build's alone.
 *
 * @param kitDirectory - The kit root directory, absolute or relative to the
 *   working directory.
 * @param options - The configuration file to read in place of the one the
 *   kit's `package.json` or root gives.
 * @returns The errors and the warnings, one line each.
 * @example
 * ```ts
 * const { errors } = await diagnoseKit(process.cwd());
 * if (errors.length > 0) process.exitCode = 1;
 * ```
 */
export async function diagnoseKit(
  kitDirectory: string,
  options: ConfigurationLookupOptions = {},
): Promise<KitDiagnostics> {
  // Template paths are imported by path, which a relative one is not.
  kitDirectory = resolve(kitDirectory);
  let resolvedConfiguration: KitConfiguration;
  let templatePaths: string[];
  try {
    resolvedConfiguration = resolveKitConfiguration(
      kitDirectory,
      options,
    ).configuration;
    templatePaths = listComponentTemplates(kitDirectory);
  } catch (error) {
    return {
      errors: [error instanceof Error ? error.message : String(error)],
      warnings: [],
    };
  }
  // A kit delivered in several stylings is diagnosed once per styling, each
  // line named with its styling.
  const deliveries = stylingDeliveriesOf(resolvedConfiguration);
  // The templates as authored, loaded once: what fails here is reported
  // once, whichever styling it would have been built for.
  const loading = createDiagnosticLog();
  const authored = await loadTemplates(kitDirectory, templatePaths, loading);
  const found: KitDiagnostics = { errors: [], warnings: [] };
  // A note asks nothing of the author, so a check leaves it out.
  for (const entry of loading.entries(resolvedConfiguration.targets)) {
    if (entry.severity !== "note") {
      (entry.severity === "error" ? found.errors : found.warnings).push(
        entry.line,
      );
    }
  }
  if (deliveries.length === 0) {
    const whole = await diagnoseStyling(
      kitDirectory,
      resolvedConfiguration,
      authored,
    );
    return {
      errors: [...found.errors, ...whole.errors],
      warnings: [...found.warnings, ...whole.warnings],
    };
  }
  for (const delivery of deliveries) {
    const each = await diagnoseStyling(
      kitDirectory,
      delivery.configuration,
      authored,
      delivery.distDirectory,
      // What the styling leaves out is not rendered, a compound's parts
      // with their root.
      stylingSelection(delivery, "scaffold-ui-kit").select,
      stylesheetStylingOf(delivery),
    );
    found.errors.push(
      ...each.errors.map((line) => `${delivery.name}: ${line}`),
    );
    found.warnings.push(
      ...each.warnings.map((line) => `${delivery.name}: ${line}`),
    );
  }
  return found;
}

/**
 * Diagnoses a kit's templates under one configuration: the kit's own, or
 * one styling's of a kit delivered in several, built into its directory.
 */
async function diagnoseStyling(
  kitDirectory: string,
  configuration: KitConfiguration,
  authored: LoadedTemplates,
  distDirectory = "dist",
  select: (templates: LoadedTemplate[]) => LoadedTemplate[] = (templates) =>
    templates,
  stylesheetStyling?: SiblingStylesheetOptions["stylesheetStyling"],
): Promise<KitDiagnostics> {
  const loadPaths = (configuration.loadPaths ?? []).map((path) =>
    join(kitDirectory, path),
  );
  const sassImporters = kitSassImporters(
    kitDirectory,
    Object.entries(configuration.packages ?? {}).map(([, entry]) =>
      resolve(kitDirectory, entry.directory),
    ),
  );
  let loadedExtensions: LoadedExtensionOptions;
  try {
    loadedExtensions = {
      tailwindCompiler: await loadKitTailwindCompiler(
        kitDirectory,
        configuration,
      ),
      tailwindThemeShared: tailwindThemeShared(
        configuration.tailwind?.compiler,
        configuration.add?.shared,
        kitDirectory,
      ),
    };
  } catch (error) {
    return {
      errors: [
        `tailwind.compiler: ${error instanceof Error ? error.message : String(error)}`,
      ],
      warnings: [],
    };
  }
  const diagnostics = createDiagnosticLog();
  const svelteWarnings = svelteWarningCheckOf(kitDirectory, configuration);
  const loaded = await attachStylesheets(
    {
      ...authored,
      templates: select(authored.templates),
    },
    {
      extensions: stylingExtensionsOf(configuration, loadedExtensions),
      loadPaths,
      sassImporters,
      layered: stylingLayerOf(configuration) !== undefined,
      stylesheetLanguage: configuration.stylingLanguage,
      stylesheetStyling,
    },
    diagnostics,
  );
  const templates = loaded.templates;
  for (const target of configuration.targets) {
    for (const loaded of templates) {
      try {
        renderTemplate(
          loaded,
          target,
          configuration,
          loadedExtensions,
          loadPaths,
          sassImporters,
          diagnostics,
          svelteWarnings,
          targetOutputDirectory(
            kitDirectory,
            configuration,
            target,
            distDirectory,
          ),
        );
      } catch (error) {
        diagnostics.recordError(loaded.label, error, target);
      }
    }
  }
  const entries = diagnostics.entries(configuration.targets);
  return {
    errors: entries
      .filter((entry) => entry.severity === "error")
      .map((entry) => entry.line),
    warnings: entries
      .filter((entry) => entry.severity === "warning")
      .map((entry) => entry.line),
  };
}

/**
 * Links each html page to its compiled stylesheet, in the form and at the
 * place the engine links a separate-file stylesheet: a `<link>` opening the
 * page.
 */
function linkPages(
  linkedPages: LinkedPages,
  stylesheetLinks: Map<string, string>,
  baseKey: string | undefined,
  dependenciesOf: (name: string) => string[],
): void {
  for (const page of linkedPages.pages) {
    const name = page.slice(0, -extname(page).length);
    // The base stylesheet, the sheets of what it depends on, then its own:
    // one run of links, as a linked page writes them.
    const hrefs = [
      ...(baseKey === undefined ? [] : [baseKey]),
      ...dependenciesOf(basename(name)),
      name,
    ]
      .map((key) => stylesheetLinks.get(key))
      .filter((specifier): specifier is string => specifier !== undefined)
      .map((specifier) => specifier.replace(/^\.\//, ""));
    if (hrefs.length === 0) {
      continue;
    }
    const pagePath = join(linkedPages.targetDirectory, page);
    const links = hrefs.map((href) => `<link rel="stylesheet" href="${href}">`);
    writeFileSync(
      pagePath,
      `${links.join("\n")}\n\n${readFileSync(pagePath, "utf8")}`,
    );
  }
}

/**
 * Writes a target's linked modules and its two barrels: `index.ts`
 * exporting the linked modules and `unlinked/index.ts` exporting the
 * modules themselves.
 *
 * @returns The linked modules written.
 */
function writeLinks(
  kitDirectory: string,
  { target, targetDirectory, modules, failedComponents, kept }: LinkedTarget,
  stylesheetLinks: Map<string, string>,
  writtenPaths: Set<string>,
  distDirectory = "dist",
  preceding?: {
    baseKey: string | undefined;
    dependenciesOf: (name: string) => string[];
  },
): StylesheetLinkOutput[] {
  const links = writeStylesheetLinks({
    target,
    targetDirectory,
    modules,
    stylesheetLinks,
    ...(preceding === undefined
      ? {}
      : {
          baseKey: preceding.baseKey,
          dependenciesOf: preceding.dependenciesOf,
        }),
  });
  for (const writtenPath of links.writtenPaths) {
    writtenPaths.add(writtenPath);
    console.log(`wrote ${relative(kitDirectory, writtenPath)}`);
  }
  for (const warning of links.warnings) {
    console.error(`${distDirectory}/${target}/${warning}`);
  }
  const linkedBarrel = join(targetDirectory, "index.ts");
  writeBarrel(
    kitDirectory,
    linkedBarrel,
    writtenPaths,
    withLastEntries(
      linkedBarrel,
      links.linked.map((output) =>
        barrelEntry(
          target,
          output.name,
          `./${output.path.replace(/\.ts$/, "")}`,
        ),
      ),
      failedComponents,
      kept,
    ),
  );
  const unlinkedBarrel = join(targetDirectory, UNLINKED_DIRECTORY, "index.ts");
  writeBarrel(
    kitDirectory,
    unlinkedBarrel,
    writtenPaths,
    withLastEntries(
      unlinkedBarrel,
      modules.map((modulePath) =>
        barrelEntry(
          target,
          basename(modulePath, extname(modulePath)),
          `../${moduleSpecifier(target, modulePath)}`,
        ),
      ),
      failedComponents,
      kept,
    ),
  );
  return links.linked;
}

/** The relative module specifier an index line names, if any. */
function specifierOf(line: string): string | undefined {
  return /(['"])(\.{1,2}\/[^'"]+)\1/.exec(line)?.[2];
}

/**
 * An index's entries - a barrel's `export` entries, `_index.scss`'s
 * `@use` lines or `_index.css`'s `@import` lines - followed by the last build's entries for the components
 * that failed this time, from the index on disk. A failed build removes
 * nothing, so a failed component's last good files stay; its entry stays
 * beside them, so what imports it through the index still resolves. An
 * entry is kept only while the file it imports exists (see
 * {@link importedFiles}), and never twice. The
 * kept components are added to `kept`, for the build's report.
 *
 * @param indexPath - The index's path.
 * @param entries - This build's entries.
 * @param failedComponents - The components that failed for the target.
 * @param kept - The kept components, added to.
 * @returns This build's entries, then the kept ones.
 */
function withLastEntries(
  indexPath: string,
  entries: string[],
  failedComponents: ReadonlySet<string>,
  kept: Set<string>,
): string[] {
  if (failedComponents.size === 0 || !existsSync(indexPath)) {
    return entries;
  }
  const current = new Set(
    entries.flatMap((entry) => entry.split("\n").map(specifierOf)),
  );
  const keptLines = new Map<string, string[]>();
  for (const line of readFileSync(indexPath, "utf8").split("\n")) {
    const specifier = specifierOf(line);
    if (specifier === undefined || current.has(specifier)) {
      continue;
    }
    const name = basename(specifier).split(".")[0];
    const exists = importedFiles(indexPath, specifier).some((file) =>
      existsSync(file),
    );
    if (!failedComponents.has(name) || !exists) {
      continue;
    }
    keptLines.set(specifier, [...(keptLines.get(specifier) ?? []), line]);
    kept.add(name);
  }
  return [
    ...entries,
    ...[...keptLines.values()].map((lines) => lines.join("\n")),
  ];
}

/**
 * The files an index entry's specifier can resolve to, the ones the index
 * actually imports: for `_index.scss` the sheet or its `_`-prefixed
 * partial; for `_index.css` the sheet named; for a barrel the module itself - the file named, when the
 * specifier carries an extension (`.vue`, `.svelte`), else its `.tsx` or
 * `.ts` - never a stylesheet of the same name.
 */
function importedFiles(indexPath: string, specifier: string): string[] {
  const file = join(dirname(indexPath), specifier);
  if (extname(indexPath) === ".scss") {
    const stem = file.endsWith(".scss") ? file.slice(0, -".scss".length) : file;
    return [`${stem}.scss`, join(dirname(stem), `_${basename(stem)}.scss`)];
  }
  return extname(specifier) === "" ? [`${file}.tsx`, `${file}.ts`] : [file];
}

/**
 * The cascade layer the kit's emitted stylesheet rules are wrapped in. The
 * configuration accepts a bare layer name as shorthand for the object form.
 *
 * @param configuration - The kit configuration.
 * @returns The layer, or `undefined` when the kit configures none.
 */
function stylingLayerOf(
  configuration: KitConfiguration,
): StyleLayer | undefined {
  const layer = configuration.stylingLayer;
  if (layer === undefined) {
    return undefined;
  }
  return typeof layer === "string" ? { name: layer } : layer;
}

/**
 * The rendered component module among a template's output files, relative
 * to the target directory: the file with the target's component extension.
 * The `html` target has none.
 */
function componentModuleOf(
  target: TargetName,
  files: Array<{ path: string }>,
): string | undefined {
  if (target === "html") {
    return undefined;
  }
  const extension = componentFileExtensions[target];
  return files.find((file) => extname(file.path) === extension)?.path;
}

/**
 * What the build itself writes at a path in a scripted target's directory,
 * where a driver of that name would be overwritten: the barrel, the
 * stylesheet index when the build writes one there, and under
 * `stylesheetLink: 'both'` the linked modules and the unlinked barrel.
 *
 * @param relativePath - The path, relative to the target directory, with
 *   forward slashes.
 * @param writesLinks - Whether this build writes the linked modules.
 * @param writesStylesheetIndex - Whether this build writes the target's
 *   stylesheet index of the sheets of an extension into the target
 *   directory.
 * @returns A description of the file the build writes there, or `undefined`
 *   when the path is free.
 */
function reservedOutputPath(
  relativePath: string,
  writesLinks: boolean,
  writesStylesheetIndex: (extension: IndexedExtension) => boolean,
): string | undefined {
  if (relativePath === "index.ts") {
    return "the target's index";
  }
  if (
    indexedExtensions.some(
      (extension) =>
        writesStylesheetIndex(extension) &&
        relativePath === STYLESHEET_INDEX_FILES[extension],
    )
  ) {
    return "the target's stylesheet index";
  }
  if (writesLinks) {
    if (relativePath === `${UNLINKED_DIRECTORY}/index.ts`) {
      return "the target's unlinked index";
    }
    if (relativePath.startsWith(`${LINKED_DIRECTORY}/`)) {
      return "the linked modules";
    }
  }
  return undefined;
}

/**
 * Record keys grouped by the directory they lie in beside or above the kit
 * root: the leading `../` segments and the next one, such as `../vue`.
 */
function groupedByDirectory(keys: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const directory = /^((?:\.\.\/)*[^/]+)/.exec(key)?.[1] ?? key;
    groups.set(directory, [...(groups.get(directory) ?? []), key]);
  }
  return groups;
}

/**
 * Where a target's output is written, relative to the kit root, with forward
 * slashes: `dist/<target>`, or the `dist` directory of the target's package
 * in a kit built into packages.
 */
function targetOutputDirectory(
  kitDirectory: string,
  configuration: KitConfiguration,
  target: TargetName,
  distDirectory = "dist",
): string {
  const entry =
    target === "html" ? undefined : configuration.packages?.[target];
  return entry === undefined
    ? `${distDirectory}/${target}`
    : normalizeRelativePath(
        relative(
          kitDirectory,
          join(resolve(kitDirectory, entry.directory), "dist"),
        ),
      );
}

/**
 * Whether a driver is a top-level module of the target, which the barrel
 * re-exports. Helpers, types, and files in subdirectories are
 * imported by the driver rather than re-exported from the kit.
 */
function isDriverModule(target: TargetName, relativePath: string): boolean {
  return (
    target !== "html" &&
    dirname(relativePath) === "." &&
    extname(relativePath) === componentFileExtensions[target]
  );
}

/**
 * The barrel `export` entry re-exporting one module - a generated
 * component, a driver, or a linked module of either - with its full module
 * surface, so an `export type` / `export interface` it declares is
 * importable from the barrel beside the component.
 *
 * React components are named exports, so `export * from` alone covers
 * them. An SFC module's component is its default export - which a star
 * export never forwards - so the SFC targets pair a named default re-export
 * with the star line; at runtime the star line is a no-op (a compiled SFC's
 * runtime surface is its default export), it exists for the type checker.
 *
 * @param target - The scripted target.
 * @param name - The name the component is exported under.
 * @param specifier - The module specifier, relative to the barrel.
 */
function barrelEntry(
  target: ScriptedTargetName,
  name: string,
  specifier: string,
): string {
  return target === "react"
    ? `export * from '${specifier}';`
    : `export { default as ${name} } from '${specifier}';\nexport * from '${specifier}';`;
}

/** Writes a barrel of `export` entries, records it, and reports it. */
function writeBarrel(
  kitDirectory: string,
  barrelPath: string,
  writtenPaths: Set<string>,
  entries: string[],
): void {
  mkdirSync(dirname(barrelPath), { recursive: true });
  writeFileSync(barrelPath, `${entries.join("\n")}\n`);
  writtenPaths.add(barrelPath);
  console.log(`wrote ${relative(kitDirectory, barrelPath)}`);
}

/**
 * The generated index of a target's component sheets, by the language of the
 * sheets it gathers: an SCSS kit's sheets are `@use`d by `_index.scss`, a CSS
 * kit's `@import`ed by `_index.css`. The leading underscore keeps each clear
 * of every component's file name.
 */
const STYLESHEET_INDEX_FILES = {
  ".scss": "_index.scss",
  ".css": "_index.css",
} as const;

/** The language of the sheets a stylesheet index gathers, by extension. */
type IndexedExtension = keyof typeof STYLESHEET_INDEX_FILES;

/** Every extension a stylesheet index is written for. */
const indexedExtensions = Object.keys(
  STYLESHEET_INDEX_FILES,
) as IndexedExtension[];

/**
 * Writes the index of a target's component sheets beside them, for each
 * language among them. `_index.scss` is a `@use` of every SCSS sheet, so a
 * kit's own stylesheet takes them all with `@use "<path to dist>/<target>"`
 * (Sass resolves a directory to its `_index.scss`). `_index.css` is an
 * `@import` of every CSS sheet, so a page without a build links them all
 * with one `<link>`, and a bundler inlines them in the same order. Each
 * index takes the sheets in cascade order, as a page links them: the kit's
 * base stylesheet first, when it is in the index's language, then each
 * component after the components it renders and the ones it declares
 * stylesheet dependencies on, alphabetical order deciding the rest. Each sheet carries its own layer, so
 * neither index wraps anything; under a `stylingLayer` with an `order`,
 * `_index.css` states the order ahead of its imports, where the CSS grammar
 * allows a layer statement, so the order holds before any sheet loads.
 * Nothing is written for a language with no sheets.
 *
 * A kit built into packages writes each target's index into the styles
 * package, beside the sheets that differ for the target, naming the sheets
 * every target shares from their directory.
 *
 * @param kitDirectory - The kit root, for the log line.
 * @param indexDirectory - The directory the index is written into.
 * @param stylesheets - The stylesheets the target emitted, absolute.
 * @param writtenPaths - The build's written files, the index joining them.
 * @param layerOrder - The kit's declared layer order, if any.
 */
function writeStylesheetIndex(
  kitDirectory: string,
  indexDirectory: string,
  stylesheets: string[],
  writtenPaths: Set<string>,
  layerOrder: readonly string[] | undefined,
  ordering?: IndexOrdering,
): void {
  for (const extension of indexedExtensions) {
    const componentSheets = inCascadeOrder(
      [
        ...new Set(
          stylesheets
            .filter((path) => extname(path) === extension)
            .map((path) => indexSpecifier(indexDirectory, path, extension)),
        ),
      ],
      ordering?.graph,
    );
    const base = ordering?.baseStylesheet;
    const sheets =
      componentSheets.length > 0 &&
      base !== undefined &&
      extname(base) === extension
        ? [indexSpecifier(indexDirectory, base, extension), ...componentSheets]
        : componentSheets;
    if (sheets.length === 0) {
      continue;
    }
    const lines =
      extension === ".scss"
        ? [
            "// Generated by scaffold-ui-kit build - do not edit.",
            "// Every component stylesheet of this target, for a stylesheet that takes them all.",
            "",
            // The namespace only has to be unique; nothing reads the
            // sheets' members.
            ...sheets.map(
              (sheet) =>
                `@use "${sheet}" as ${sheet
                  .replace(/^(\.\.?\/)+/, "")
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")};`,
            ),
          ]
        : [
            "/* Generated by scaffold-ui-kit build - do not edit.",
            " * Every component stylesheet of this target, for a page that links them all. */",
            "",
            ...(layerOrder !== undefined && layerOrder.length > 0
              ? [`@layer ${layerOrder.join(", ")};`]
              : []),
            ...sheets.map((sheet) => `@import "${sheet}";`),
          ];
    const indexPath = join(indexDirectory, STYLESHEET_INDEX_FILES[extension]);
    mkdirSync(indexDirectory, { recursive: true });
    writeFileSync(indexPath, [...lines, ""].join("\n"));
    writtenPaths.add(indexPath);
    console.log(`wrote ${relative(kitDirectory, indexPath)}`);
  }
}

/** What a stylesheet index orders its sheets by. */
interface IndexOrdering {
  /** What each component's stylesheets depend on. */
  graph: StylesheetGraph;
  /**
   * The kit's base stylesheet, absolute, when the index can reach it from
   * where it lies.
   */
  baseStylesheet?: string;
}

/**
 * An index's component sheet specifiers in cascade order: each component
 * after the components it renders and declares, by the component a sheet's
 * file is named after, and alphabetical order deciding the rest. Without a
 * graph, alphabetical alone.
 */
function inCascadeOrder(
  specifiers: string[],
  graph: StylesheetGraph | undefined,
): string[] {
  const sorted = [...specifiers].sort();
  if (graph === undefined) {
    return sorted;
  }
  const componentOf = (specifier: string): string =>
    posix.basename(specifier).split(".")[0];
  const order = cascadeOrderOf([...new Set(sorted.map(componentOf))], graph);
  const position = new Map(order.map((name, index) => [name, index]));
  return sorted.sort(
    (left, right) =>
      position.get(componentOf(left))! - position.get(componentOf(right))! ||
      (left < right ? -1 : left > right ? 1 : 0),
  );
}

/**
 * A stylesheet's specifier from an index's directory: without `.scss` in
 * `_index.scss`, with `.css` in `_index.css`.
 */
function indexSpecifier(
  indexDirectory: string,
  sheetPath: string,
  extension: IndexedExtension,
): string {
  const relativePath = normalizeRelativePath(
    relative(indexDirectory, sheetPath),
  );
  const specifier =
    extension === ".scss"
      ? relativePath.slice(0, -".scss".length)
      : relativePath;
  return specifier.startsWith(".") ? specifier : `./${specifier}`;
}

/**
 * Writes a target's stylesheet indexes, keeping the last build's entry for
 * each component that failed this time, as the barrels keep its module.
 */
function writeIndexOf(
  kitDirectory: string,
  indexDirectory: string,
  stylesheets: string[],
  failedComponents: ReadonlySet<string>,
  kept: Set<string>,
  writtenPaths: Set<string>,
  layerOrder: readonly string[] | undefined,
  ordering?: IndexOrdering,
): void {
  const keptSheets = indexedExtensions.flatMap((extension) => {
    const indexPath = join(indexDirectory, STYLESHEET_INDEX_FILES[extension]);
    const ownEntries = stylesheets
      .filter((path) => extname(path) === extension)
      .map(
        (path) =>
          `${extension === ".scss" ? "@use" : "@import"} "${indexSpecifier(indexDirectory, path, extension)}"`,
      );
    return withLastEntries(indexPath, ownEntries, failedComponents, kept)
      .slice(ownEntries.length)
      .map((line) =>
        join(
          indexDirectory,
          `${specifierOf(line)}${extension === ".scss" ? ".scss" : ""}`,
        ),
      );
  });
  writeStylesheetIndex(
    kitDirectory,
    indexDirectory,
    [...stylesheets, ...keptSheets],
    writtenPaths,
    layerOrder,
    ordering,
  );
}

/** One target's emitted stylesheets in a kit built into packages. */
interface PackagedStylesheets {
  target: TargetName;
  /** The target's build directory, in its package. */
  targetDirectory: string;
  /** The emitted stylesheets, relative to the target directory. */
  stylesheets: string[];
  failedComponents: Set<string>;
  kept: Set<string>;
}

/**
 * Writes every emitted stylesheet of a kit built into packages into its
 * styles package: a sheet every target emitted the same is written once, to
 * the compiled stylesheet directory beside its compiled CSS; one that
 * differs between targets is written to the target's own directory,
 * `dist/<target>/`, where its compiled CSS goes too. Each target's
 * stylesheet index (`_index.scss` or `_index.css`) is written into its own
 * directory, and the layer order
 * module, when the sheets load one, into every directory an SCSS sheet is
 * written to.
 *
 * @returns Each target's stylesheets, with where each was written, for
 *   compiling.
 */
function placeStylesheets(
  kitDirectory: string,
  layout: KitLayout,
  configuration: KitConfiguration,
  emittedSheets: Map<string, Map<TargetName, string>>,
  targets: PackagedStylesheets[],
  writtenPaths: Set<string>,
  layerOrderModule?: {
    content: string;
    write: (target: TargetName, directory: string, content: string) => void;
  },
  ordering?: IndexOrdering,
): TargetStylesheets[] {
  const sharedDirectory = join(
    layout.styles.directory,
    configuration.compiledStylesheetDirectory ??
      defaultCompiledStylesheetDirectory,
  );
  const ownDirectoryOf = (target: TargetName): string =>
    join(layout.styles.directory, "dist", target);
  const sources = new Map<TargetName, Map<string, string>>();
  for (const [sheet, perTarget] of emittedSheets) {
    const shared = new Set(perTarget.values()).size === 1;
    for (const [target, content] of perTarget) {
      const destination = shared
        ? join(sharedDirectory, sheet)
        : join(ownDirectoryOf(target), sheet);
      if (!writtenPaths.has(destination)) {
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, content);
        writtenPaths.add(destination);
        console.log(
          `wrote ${normalizeRelativePath(relative(kitDirectory, destination))}`,
        );
      }
      sources.set(
        target,
        (sources.get(target) ?? new Map()).set(sheet, destination),
      );
      // An SCSS sheet loads the order module from its own directory.
      if (layerOrderModule !== undefined && extname(sheet) === ".scss") {
        layerOrderModule.write(
          target,
          dirname(destination),
          layerOrderModule.content,
        );
      }
    }
  }
  return targets.map((entry) => {
    const targetSources = sources.get(entry.target) ?? new Map();
    writeIndexOf(
      kitDirectory,
      ownDirectoryOf(entry.target),
      entry.stylesheets.map(
        (sheet) =>
          targetSources.get(sheet) ?? join(entry.targetDirectory, sheet),
      ),
      entry.failedComponents,
      entry.kept,
      writtenPaths,
      stylingLayerOf(configuration)?.order,
      ordering,
    );
    return {
      target: entry.target,
      targetDirectory: entry.targetDirectory,
      stylesheets: entry.stylesheets,
      sources: targetSources,
      differingDirectory: ownDirectoryOf(entry.target),
    };
  });
}

/**
 * The packages a target package's built files import by bare specifier,
 * each with the first file that imports it, relative to the kit root.
 */
function packageImportsOf(
  kitDirectory: string,
  packageDirectory: string,
  writtenPaths: Set<string>,
): Map<string, string> {
  const imports = new Map<string, string>();
  for (const path of [...writtenPaths].sort()) {
    if (packageOfPath([{ directory: packageDirectory }], path) === undefined) {
      continue;
    }
    // A type-only import is erased from the compiled module, so it adds no
    // dependency.
    for (const specifier of importsOf(path, { runtimeOnly: true })) {
      if (!isBareSpecifier(specifier)) continue;
      const name = packageNameOf(specifier);
      if (!imports.has(name)) {
        imports.set(name, normalizeRelativePath(relative(kitDirectory, path)));
      }
    }
  }
  return imports;
}

/** What a relative specifier may leave off, as a bundler fills it in. */
const impliedImportEndings = [
  ".ts",
  ".tsx",
  ".d.ts",
  ".mts",
  ".js",
  ".jsx",
  ".mjs",
  ".vue",
  ".svelte",
  ".json",
  ".css",
  ".scss",
  ".sass",
  "/index.ts",
  "/index.tsx",
  "/index.d.ts",
  "/index.mts",
  "/index.js",
  "/index.jsx",
];

/**
 * The partial forms Sass also tries for a `@use`, `@forward` or `@import`:
 * `_tokens.scss` beside the path, and `tokens/_index.scss` under it.
 */
function sassPartialForms(location: string): string[] {
  const directory = dirname(location);
  const name = basename(location, extname(location));
  return [".scss", ".sass", ".css"].flatMap((extension) => [
    join(directory, `_${name}${extension}`),
    join(directory, name, `_index${extension}`),
    join(directory, name, `index${extension}`),
  ]);
}

/** The path without its extension. */
function withoutExtension(path: string): string {
  return path.slice(0, path.length - extname(path).length);
}

/** What {@link danglingRelativeImportsOf} needs. */
interface DanglingImportsInput {
  kitDirectory: string;
  layout: KitLayout;
  /** The target's package, whose built files are read. */
  targetPackage: KitPackage;
  /** Where the build placed the target's stylesheets. */
  stylesheets?: TargetStylesheets;
  writtenPaths: Set<string>;
  /**
   * The previous build's files: one this build did not write is removed,
   * unless it has changed since.
   */
  previousRecord: Map<string, string>;
  /** How the kit links its stylesheets. */
  stylesheetLink: KitStylesheetLink;
}

/**
 * The errors for each relative import in a target package's built files
 * that leads to nothing inside that package. A package is published alone,
 * so such an import fails in a consumer's bundler however the kit's own
 * directories lie. A stylesheet is not rewritten through the styles
 * package: a target's modules are built unlinked, and an import of the sheet
 * in one would load it for a consumer who chose the unlinked export.
 */
function danglingRelativeImportsOf(input: DanglingImportsInput): string[] {
  const { kitDirectory, layout, targetPackage, stylesheets } = input;
  const holds = (path: string): boolean => {
    if (packageOfPath([targetPackage], path) === undefined) return false;
    if (input.writtenPaths.has(path)) return true;
    if (!existsSync(path) || !statSync(path).isFile()) return false;
    // What the last build wrote is removed after this one, as written.
    const recorded = input.previousRecord.get(
      normalizeRelativePath(relative(kitDirectory, path)),
    );
    return recorded === undefined || hashOf(path) !== recorded;
  };
  const errors: string[] = [];
  for (const path of [...input.writtenPaths].sort()) {
    if (
      packageOfPath([targetPackage], path) === undefined ||
      stylesheetExtensions.includes(extname(path))
    ) {
      continue;
    }
    const importer = normalizeRelativePath(relative(kitDirectory, path));
    const sassSpecifiers = new Set(importsOf(path, { sassOnly: true }));
    for (const specifier of importsOf(path)) {
      if (!/^\.\.?(\/|$)/.test(specifier)) continue;
      const location = resolve(dirname(path), specifier.replace(/[?#].*$/, ""));
      // A TypeScript module may be imported by the name it compiles to.
      const candidates = [
        location,
        location.replace(/\.(m?)js(x?)$/, ".$1ts$2"),
        location.replace(/\.js$/, ".tsx"),
        location.replace(/\.js$/, ".d.ts"),
        ...impliedImportEndings.map((ending) => `${location}${ending}`),
        ...(sassSpecifiers.has(specifier) ? sassPartialForms(location) : []),
      ];
      if (candidates.some(holds)) continue;

      const moved =
        stylesheets === undefined ||
        !stylesheetExtensions.includes(extname(location))
          ? undefined
          : [...(stylesheets.sources?.entries() ?? [])].find(
              ([sheet]) =>
                withoutExtension(sheet) ===
                withoutExtension(
                  normalizeRelativePath(
                    relative(stylesheets.targetDirectory, location),
                  ),
                ),
            )?.[1];
      if (moved === undefined) {
        errors.push(
          `${importer}: error: imports '${specifier}', which leads to no file in the package ${targetPackage.name}, and a package is published alone; point it at a file the package holds, or import it from a package by name`,
        );
        continue;
      }
      if (input.stylesheetLink === "both") {
        errors.push(
          `${importer}: error: imports '${specifier}', a stylesheet the build writes into the styles package ${layout.styles.name}, so nothing is there to import; remove the import, as the linked module brings the stylesheet`,
        );
        continue;
      }
      const published = importOf(
        layout.styles.name,
        layout.styles.packageJson.exports,
        normalizeRelativePath(
          relative(
            layout.styles.directory,
            `${withoutExtension(moved)}${extname(location)}`,
          ),
        ),
      );
      errors.push(
        `${importer}: error: imports '${specifier}', a stylesheet the build writes into the styles package ${layout.styles.name}, so nothing is there to import; remove the import, or ${published === undefined ? "add an export of the styles package that reaches it and import it by that" : `import it as '${published}'`}`,
      );
    }
  }
  return errors;
}

/**
 * Normalizes a path to forward slashes so generated and copied paths
 * compare equal regardless of the platform's path separator.
 */
function normalizeRelativePath(path: string): string {
  return path.split(sep).join("/");
}
