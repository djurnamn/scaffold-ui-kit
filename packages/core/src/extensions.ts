import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import {
  sortExtensionsByKind,
  type StylingExtension,
} from "@js-template-engine/core";
import { bem, bemNamingKeys } from "@js-template-engine/extension-bem";
import { cssModules } from "@js-template-engine/extension-css-modules";
import { less } from "@js-template-engine/extension-less";
import { react } from "@js-template-engine/extension-react";
import { sass, type SassOptions } from "@js-template-engine/extension-sass";
import { suit, suitNamingKeys } from "@js-template-engine/extension-suit";
import { svelte } from "@js-template-engine/extension-svelte";
import {
  loadTailwindCompiler,
  tailwind,
  type TailwindCompiler,
} from "@js-template-engine/extension-tailwind";
import { vanillaExtract } from "@js-template-engine/extension-vanilla-extract";
import { vue } from "@js-template-engine/extension-vue";
import type {
  ClassScope,
  Extension,
  StylesheetWriter,
} from "@js-template-engine/types";

import {
  normalizedSource,
  type KitConfiguration,
  type TargetName,
} from "./configuration";

/**
 * The key maps of the first-party naming conventions, given to each of
 * them as sources: a template written with one convention's keys renders
 * under the other with no configuration.
 */
const NAMING_SOURCES = [bemNamingKeys, suitNamingKeys];

/** What a factory of the table below builds its extension from. */
interface ExtensionSources {
  /** The kit configuration, each extension reading its own block. */
  configuration: Pick<
    KitConfiguration,
    "bem" | "suit" | "tailwind" | "naming" | "svelte"
  >;
  /** What the build loaded for the extensions. */
  loaded: LoadedExtensionOptions;
}

/**
 * The one table of first-party extensions: for each configuration key that
 * selects an extension, the factory of each value it takes. A value with no
 * entry (`html`, `css`, `global`) is the engine's own and constructs
 * nothing. Nothing else in a build branches on one of these names.
 */
const EXTENSION_FACTORIES: Readonly<
  Record<
    "styling" | "target" | "stylingLanguage" | "stylingClassScope",
    Readonly<Record<string, (sources: ExtensionSources) => Extension>>
  >
> = {
  styling: {
    bem: ({ configuration }) =>
      bem({
        ...configuration.bem,
        ...configuration.naming,
        sources: NAMING_SOURCES,
      }),
    suit: ({ configuration }) =>
      suit({
        ...configuration.suit,
        ...configuration.naming,
        sources: NAMING_SOURCES,
      }),
    tailwind: ({ configuration, loaded }) => {
      const {
        compiler: _requested,
        plainComposition,
        classSource,
        ...options
      } = configuration.tailwind ?? {};
      // The two options that work through the compiler are the build's,
      // which loads it; a reading of the kit that loads none (its manifest,
      // the classes its templates carry) builds the extension without them.
      return tailwind({
        ...options,
        ...(loaded.tailwindCompiler === undefined
          ? {}
          : {
              compiler: loaded.tailwindCompiler,
              plainComposition,
              classSource,
              themeShared: loaded.tailwindThemeShared === true,
            }),
      });
    },
  },
  target: {
    react: () => react(),
    vue: () => vue(),
    svelte: ({ configuration }) => svelte(configuration.svelte ?? {}),
  },
  stylingLanguage: {
    scss: ({ loaded }) => sass(loaded.sass ?? {}),
    less: () => less(),
    "vanilla-extract": () => vanillaExtract(),
  },
  stylingClassScope: {
    module: () => cssModules(),
  },
};

/** The extension a configuration value selects, if it selects one. */
function constructed(
  key: keyof typeof EXTENSION_FACTORIES,
  value: string,
  sources: ExtensionSources,
): Extension[] {
  const factory = EXTENSION_FACTORIES[key][value];
  return factory === undefined ? [] : [factory(sources)];
}

/**
 * Every scripted target's extension. A kit is built for every target, so
 * its templates are validated against all of them: a name any target's
 * output declares is reserved in every kit component, and each target's own
 * override checks run. Each target's `process()` call reserves their names
 * too (`reserveNamesOf`), so a prop's alias is the same in every target.
 *
 * @returns The React, Vue and Svelte extensions.
 */
export function everyTargetExtension(): Extension[] {
  return [react(), vue(), svelte()];
}

/** The parts of a shared module {@link tailwindThemeShared} reads. */
interface SharedModuleSource {
  source?: unknown;
  copy?: unknown;
  exclude?: unknown;
}

/**
 * Whether a kit-relative file is copied whole by one of the shared modules:
 * one whose `source` is the file, or a directory holding it that does not
 * exclude it, either copying every file (`copy: 'all'`, the default).
 */
function copiedByShared(
  file: string,
  sharedModules: readonly SharedModuleSource[],
): boolean {
  return sharedModules.some((sharedModule) => {
    if (
      typeof sharedModule.source !== "string" ||
      sharedModule.copy === "reached"
    ) {
      return false;
    }
    const source = normalizedSource(sharedModule.source);
    if (source === file) {
      return true;
    }
    if (!file.startsWith(`${source}/`)) {
      return false;
    }
    const inside = file.slice(source.length + 1);
    return !(
      Array.isArray(sharedModule.exclude) &&
      sharedModule.exclude.some(
        (excluded) =>
          typeof excluded === "string" &&
          (normalizedSource(excluded) === inside ||
            inside.startsWith(`${normalizedSource(excluded)}/`)),
      )
    );
  });
}

/**
 * The kit-relative stylesheets a theme stylesheet is made of: itself and
 * every local stylesheet it reaches through `@import`, a file beside the
 * importing one, as the Tailwind compiler resolves it. An import that
 * resolves to no such file names an installed package and is left out; one
 * outside the kit root is returned as it lies, outside every shared module.
 */
function themeStylesheets(kitDirectory: string, theme: string): string[] {
  const found: string[] = [];
  const visit = (file: string): void => {
    if (found.includes(file)) {
      return;
    }
    found.push(file);
    let css: string;
    try {
      css = readFileSync(join(kitDirectory, file), "utf8");
    } catch {
      return;
    }
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, inUrl, quoted] of withoutComments.matchAll(
      /@import\s+(?:url\(\s*["']?([^"')\s]+)["']?\s*\)|["']([^"']+)["'])/g,
    )) {
      const imported = inUrl ?? quoted ?? "";
      const local = normalizedSource(
        posix.join(posix.dirname(file), imported.replace(/\\/g, "/")),
      );
      if (existsSync(join(kitDirectory, local))) {
        visit(local);
      }
    }
  };
  visit(normalizedSource(theme));
  return found;
}

/**
 * Whether the theme stylesheet a kit's `tailwind.compiler` names is shared
 * with the consumer, so the consumer's Tailwind build can load it: the
 * theme and every local stylesheet it imports each lie in a shared module
 * of the styling that `add` copies whole (`copy: 'all'`, the default), as
 * the module that is the file or a directory holding it that does not
 * exclude it. Only then does `convertStyles` write a variable of that
 * theme as its token's utility.
 *
 * @param compiler - The kit configuration's `tailwind.compiler`.
 * @param sharedModules - The styling's shared modules (`add.shared`, or a
 *   styling's own `shared`, with the base stylesheet registered).
 * @param kitDirectory - The kit root the theme and its imports are read
 *   from.
 * @returns Whether the theme is shared.
 * @example
 * tailwindThemeShared({ theme: 'src/styles/theme.css' }, [{ source: 'src/styles' }], kitDirectory); // true
 */
export function tailwindThemeShared(
  compiler: unknown,
  sharedModules: readonly SharedModuleSource[] | undefined,
  kitDirectory: string,
): boolean {
  const theme =
    typeof compiler === "object" && compiler !== null
      ? (compiler as { theme?: unknown }).theme
      : undefined;
  if (typeof theme !== "string") {
    return false;
  }
  return themeStylesheets(kitDirectory, theme).every((file) =>
    copiedByShared(file, sharedModules ?? []),
  );
}

/** What a build loads once and hands to every `process()` call. */
export interface LoadedExtensionOptions {
  /** The compiler `tailwind.compiler` asks for, loaded for the kit. */
  tailwindCompiler?: TailwindCompiler;
  /**
   * Whether the compiler's theme stylesheet is a shared module of the
   * styling ({@link tailwindThemeShared}), so `convertStyles` writes its
   * variables as their tokens' utilities.
   */
  tailwindThemeShared?: boolean;
  /**
   * The load paths and importers the kit's Sass resolves against, absolute;
   * none when left out.
   */
  sass?: SassOptions;
}

/**
 * Loads the Tailwind compiler a kit's `tailwind.compiler` asks for: the
 * `tailwindcss` installed in the kit, with the configured theme stylesheet,
 * `darkSelector` and `preflightReset`. A kit that does not apply Tailwind
 * or leaves `tailwind.compiler` out or false loads none, and so does one
 * that does not convert its utilities to styles, unless `convertStyles`
 * writes the theme's variables as their utilities or `classSource` asks
 * the compiler which classes are utilities.
 *
 * @param kitDirectory - The kit root, which the theme path and the
 *   `tailwindcss` package resolve from.
 * @param configuration - The kit configuration.
 * @returns The compiler, or `undefined` when the kit asks for none.
 * @throws When `tailwindcss` version 4 is not installed, or the theme
 *   stylesheet is missing or does not compile.
 * @example
 * ```ts
 * const tailwindCompiler = await loadKitTailwindCompiler(kitDirectory, configuration);
 * const extensions = buildExtensions('react', configuration, { tailwindCompiler });
 * ```
 */
export async function loadKitTailwindCompiler(
  kitDirectory: string,
  configuration: KitConfiguration,
): Promise<TailwindCompiler | undefined> {
  const options = configuration.tailwind;
  const requested = options?.compiler;
  if (
    !configuration.styling.includes("tailwind") ||
    options === undefined ||
    (options.output !== "styles" &&
      options.convertStyles !== true &&
      (options.classSource === undefined || options.classSource === false)) ||
    requested === undefined ||
    requested === false
  ) {
    return undefined;
  }
  return loadTailwindCompiler({
    base: kitDirectory,
    theme: requested === true ? undefined : requested.theme,
    darkSelector: options.darkSelector,
    ...(requested !== true && requested.preflightReset === true
      ? { preflightReset: true }
      : {}),
  });
}

/**
 * The styling extensions a kit applies, in configuration order - the order
 * their classes are contributed in - each built with its block of the
 * configuration (`bem`, `suit`, `tailwind`), the naming conventions with
 * the kit's `naming` block as well.
 *
 * @param configuration - The kit configuration.
 * @param loaded - What the build loaded for the extensions; without the
 *   Tailwind compiler, utilities convert with the built-in table.
 * @returns The styling extension instances.
 */
export function stylingExtensionsOf(
  configuration: KitConfiguration,
  loaded: LoadedExtensionOptions = {},
): StylingExtension[] {
  return configuration.styling.flatMap(
    (name) =>
      constructed("styling", name, {
        configuration,
        loaded,
      }) as StylingExtension[],
  );
}

/** What an extension brings to a kit's stylesheets, read from its shape. */
type StylesheetExtension = Extension & {
  readonly writer?: StylesheetWriter;
  readonly classScope?: ClassScope;
};

/**
 * The extensions a kit's stylesheets are written with: the one its
 * `stylingLanguage` asks for, the one its `stylingClassScope` asks for,
 * and, where none of them resolves the Sass source of a template, the Sass
 * extension for that alone.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @param sassOptions - The load paths and importers the kit's Sass
 *   resolves against.
 * @returns The extensions, the language's first.
 *
 * @example
 * stylesheetExtensionsOf({ stylingLanguage: 'less', stylingClassScope: 'module' }).map(
 *   (extension) => extension.key
 * );
 * // ['less', 'css-modules', 'sass']
 */
export function stylesheetExtensionsOf(
  configuration: Pick<
    KitConfiguration,
    "stylingLanguage" | "stylingClassScope"
  >,
  sassOptions: SassOptions = {},
): StylesheetExtension[] {
  const sources: ExtensionSources = {
    configuration: {},
    loaded: { sass: sassOptions },
  };
  const extensions: StylesheetExtension[] = [
    ...constructed(
      "stylingLanguage",
      configuration.stylingLanguage ?? "css",
      sources,
    ),
    ...constructed(
      "stylingClassScope",
      configuration.stylingClassScope ?? "global",
      sources,
    ),
  ];
  const source = sass({ ...sassOptions, output: false });
  const claimed = new Set(
    extensions.flatMap((extension) => extension.atRules?.names ?? []),
  );
  return source.atRules.names.some((name) => claimed.has(name))
    ? extensions
    : [...extensions, source];
}

/**
 * The writer of a kit's stylesheets, when an extension writes them; none
 * for a kit in `css`, which the engine writes itself.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @returns The writer, or `undefined`.
 *
 * @example
 * stylesheetWriterOf({ stylingLanguage: 'vanilla-extract' })?.fileExtension;
 * // 'css.ts'
 */
export function stylesheetWriterOf(
  configuration: Pick<
    KitConfiguration,
    "stylingLanguage" | "stylingClassScope"
  >,
): StylesheetWriter | undefined {
  return stylesheetExtensionsOf(configuration).find(
    (extension) => extension.writer !== undefined,
  )?.writer;
}

/**
 * The class scope a kit's components read their classes under, when an
 * extension brings one; none under the global scope.
 *
 * @param configuration - The kit configuration, or one styling's.
 * @returns The class scope, or `undefined`.
 *
 * @example
 * classScopeOf({ stylingClassScope: 'module' })?.name; // 'module'
 */
export function classScopeOf(
  configuration: Pick<
    KitConfiguration,
    "stylingLanguage" | "stylingClassScope"
  >,
): ClassScope | undefined {
  return stylesheetExtensionsOf(configuration).find(
    (extension) => extension.classScope !== undefined,
  )?.classScope;
}

/**
 * Builds the extension list for one target's `process()` call.
 *
 * Each is constructed from the one table of first-party extensions and the
 * list is sorted by kind: styling extensions first, in configuration order,
 * then the target's extension, built with its block of the configuration,
 * and then the extensions the kit's stylesheets are written with. The
 * `html` target renders with no target extension, and without an
 * extension that brings a class scope: it has no build step to resolve a
 * stylesheet whose classes are renamed, so its pages are built in the
 * language and scope the engine writes itself.
 *
 * @param target - The render target.
 * @param configuration - The kit configuration.
 * @param loaded - What the build loaded for the extensions.
 * @returns Extension instances ready for `process()`.
 */
export function buildExtensions(
  target: TargetName,
  configuration: KitConfiguration,
  loaded: LoadedExtensionOptions = {},
): Extension[] {
  const targetExtensions = constructed("target", target, {
    configuration,
    loaded,
  });
  // Output with no target extension is the engine's own, which no build
  // step reads, so it takes no extension that brings a class scope.
  return sortExtensionsByKind<Extension>([
    ...stylingExtensionsOf(configuration, loaded),
    ...targetExtensions,
    ...stylesheetExtensionsOf(configuration, loaded.sass).filter(
      (extension) =>
        targetExtensions.length > 0 || extension.classScope === undefined,
    ),
  ]);
}

/**
 * The peer dependencies one target's output needs, as the extensions it is
 * built with declare them.
 *
 * @param target - The render target.
 * @param configuration - The kit configuration.
 * @returns Each package with its version range; empty for the `html` target.
 */
export function peerDependenciesOf(
  target: TargetName,
  configuration: KitConfiguration,
): Record<string, string> {
  return Object.assign(
    {},
    ...buildExtensions(target, configuration).map(
      (extension) => extension.peerDependencies ?? {},
    ),
  ) as Record<string, string>;
}
