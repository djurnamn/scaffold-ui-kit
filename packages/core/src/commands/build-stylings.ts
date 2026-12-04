import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";

import type { Template } from "@js-template-engine/types";

import type { ResolvedKitConfiguration } from "../configuration";
import {
  exportGapErrors,
  KIT_MANIFEST_KIT_KEYS,
  KIT_MANIFEST_PATH,
  type ExportGaps,
  type KitManifest,
} from "../kit-manifest";
import { stylingDeliveriesOf, type StylingDelivery } from "../stylings";
import { componentNameFromFilePath } from "../template-sources";

/**
 * One styling's build of a kit delivered in several: what the build of a
 * kit reads in place of its own configuration and output directory, what
 * the stylings share, and where the build leaves its result.
 */
export interface StylingBuild<Loaded = unknown> {
  /** The styling: its name, configuration and output directory. */
  delivery: StylingDelivery;
  /** The kit's configuration as resolved, whose file the messages name. */
  resolved: ResolvedKitConfiguration;
  /** Every file the stylings' builds wrote, together. */
  writtenPaths: Set<string>;
  /** The manifest lines already printed, each printed once. */
  printed: Set<string>;
  /**
   * What each styling's build found missing from the kit's exports,
   * reported once for every styling after the last is built.
   */
  exportGaps: ExportGaps[];
  /** Whether the styling's build got as far as checking its exports. */
  exportsChecked: boolean;
  /** The kit's templates, loaded by the first styling's build for them all. */
  loaded?: Loaded;
  /**
   * The templates the styling builds: those it does not leave out.
   *
   * @param templates - The kit's templates.
   * @returns The templates of the components the styling keeps.
   */
  select<Entry extends { templatePath: string; template: Template }>(
    templates: Entry[],
  ): Entry[];
  /**
   * Whether the styling leaves a component out, asked of each hand-written
   * component by name.
   */
  excludes(name: string): boolean;
  /** Whether the styling's build failed; set by the build. */
  failed: boolean;
  /** The styling's manifest, set by a build that did not fail. */
  manifest?: KitManifest;
}

/** What building every styling of a kit comes to. */
export interface StylingsBuildResult {
  /** Whether any styling's build failed. */
  failed: boolean;
  /** Every file the builds wrote. */
  writtenPaths: Set<string>;
}

/**
 * The name a template's component is built under: the one a component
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
 * Joins the manifests of a kit's stylings into the one the kit ships: the
 * default styling's, as a kit with that styling alone would have it, naming
 * the default, and under `stylings` every other styling's own keys, each
 * key of its manifest that is not the kit's. `stylingKeys` lists those
 * keys, so a reader needs no list of its own. A consumer command that
 * reads one styling reads the default one.
 *
 * @param manifests - Each styling's manifest, in the kit's order.
 * @param defaultStyling - The default styling's name; the first when left
 *   out.
 * @returns The kit's manifest.
 */
export function joinStylingManifests(
  manifests: Array<{ name: string; manifest: KitManifest }>,
  defaultStyling: string = manifests[0].name,
): KitManifest {
  const kitKeys: readonly string[] = KIT_MANIFEST_KIT_KEYS;
  const ownKeysOf = (manifest: KitManifest): Array<[string, unknown]> =>
    Object.entries(manifest).filter(
      ([key, value]) => !kitKeys.includes(key) && value !== undefined,
    );
  const first =
    manifests.find(({ name }) => name === defaultStyling) ?? manifests[0];
  return {
    ...first.manifest,
    defaultStyling: first.name,
    stylings: Object.fromEntries(
      manifests.map(({ name, manifest }) => [
        name,
        name === first.name ? {} : Object.fromEntries(ownKeysOf(manifest)),
      ]),
    ),
    stylingKeys: [
      ...new Set(
        manifests.flatMap(({ manifest }) =>
          ownKeysOf(manifest).map(([key]) => key),
        ),
      ),
    ],
  };
}

/** What a styling leaves out of a kit's components, as a build finds it. */
export interface StylingSelection {
  /**
   * The components the styling leaves out: those its `exclude` names, and
   * the parts of a compound root among them, once `select` has run.
   */
  excluded: Set<string>;
  /** Every component name the selection was asked about. */
  seen: Set<string>;
  /** What is wrong with the styling's `exclude`, one line each. */
  problems: string[];
  /**
   * The templates the styling builds: those it does not leave out.
   *
   * @param templates - The kit's templates.
   * @returns The templates of the components the styling keeps.
   */
  select<Entry extends { templatePath: string; template: Template }>(
    templates: Entry[],
  ): Entry[];
  /**
   * Whether the styling leaves a component out, asked of each hand-written
   * component by name.
   */
  excludes(name: string): boolean;
}

/**
 * Reads a styling's `exclude` against a kit's templates: a compound's root
 * takes its parts with it, whether the template or the configuration's
 * `parts` lists them, and a part excluded while its root is kept is a
 * problem.
 *
 * @param delivery - The styling.
 * @param configurationName - The configuration's file, as problems name it.
 * @returns The selection.
 */
export function stylingSelection(
  delivery: StylingDelivery,
  configurationName: string,
): StylingSelection {
  const label = `stylings.${delivery.name}.exclude`;
  const excluded = new Set(delivery.exclude);
  const seen = new Set<string>();
  const problems: string[] = [];
  return {
    excluded,
    seen,
    problems,
    select(templates) {
      const partsOf = new Map<string, string[]>(
        Object.entries(delivery.configuration.parts ?? {}),
      );
      for (const { template, templatePath } of templates) {
        const name = componentNameOf(template, templatePath);
        seen.add(name);
        if (!Array.isArray(template) && template.parts !== undefined) {
          partsOf.set(name, template.parts);
        }
      }
      for (const [root, parts] of partsOf) {
        for (const part of parts) {
          if (excluded.has(root)) {
            excluded.add(part);
          } else if (excluded.has(part)) {
            problems.push(
              `${configurationName}: error: ${label} names '${part}', a part of '${root}', which the styling keeps; exclude '${root}', which takes its parts with it`,
            );
          }
        }
      }
      return templates.filter(
        ({ template, templatePath }) =>
          !excluded.has(componentNameOf(template, templatePath)),
      );
    },
    excludes(name) {
      seen.add(name);
      return excluded.has(name);
    },
  };
}

/**
 * The components of a styling's manifest that import a component the
 * styling leaves out, each with the one it imports.
 */
function importersOfExcluded(
  manifest: KitManifest,
  excluded: ReadonlySet<string>,
): Array<{ component: string; imports: string }> {
  const found: Array<{ component: string; imports: string }> = [];
  for (const [name, component] of Object.entries(manifest.components)) {
    const specifiers = new Set(
      Object.values(component.files).flatMap((files) =>
        [files.component, ...(files.helpers ?? [])].flatMap(
          (file) => file.imports,
        ),
      ),
    );
    for (const specifier of specifiers) {
      if (!/^\.\.?\//.test(specifier)) continue;
      const imported = basename(specifier, extname(specifier));
      if (excluded.has(imported)) {
        found.push({ component: name, imports: imported });
      }
    }
  }
  return found;
}

/**
 * Builds a kit delivered in several stylings: each styling in turn, as a
 * kit with that styling alone builds, into `dist/<styling>/`, and then the
 * one manifest that describes them all, at the path a kit with one styling
 * writes its own.
 *
 * A component a styling's `exclude` names is not built for that styling
 * and is absent from its indexes and its part of the manifest; each build
 * says which components each styling leaves out. Reported as errors: an
 * excluded name that is no component of the kit, a part excluded while its
 * compound's root is kept, a component every styling leaves out, and a
 * component a styling keeps that imports one it leaves out. A build that
 * fails for any styling writes no manifest.
 *
 * @param kitDirectory - The kit root directory.
 * @param resolved - The kit's configuration, `stylings` set.
 * @param build - Builds one styling.
 * @returns Whether a build failed, and every file written.
 */
export async function buildStylings<Loaded>(
  kitDirectory: string,
  resolved: ResolvedKitConfiguration,
  build: (styling: StylingBuild<Loaded>) => Promise<void>,
): Promise<StylingsBuildResult> {
  const configurationName = resolved.file.name;
  const deliveries = stylingDeliveriesOf(resolved.configuration);
  const writtenPaths = new Set<string>();
  const printed = new Set<string>();
  const exportGaps: ExportGaps[] = [];
  // The stylings whose builds failed before their exports were checked.
  const unchecked: string[] = [];
  const manifests: Array<{ name: string; manifest: KitManifest }> = [];
  const excludedByStyling = new Map<string, Set<string>>();
  const componentNames = new Set<string>();
  let loaded: Loaded | undefined;
  let failed = false;

  for (const delivery of deliveries) {
    const label = `stylings.${delivery.name}.exclude`;
    const selection = stylingSelection(delivery, configurationName);
    const { excluded, seen, problems } = selection;
    const styling: StylingBuild<Loaded> = {
      delivery,
      resolved,
      writtenPaths,
      printed,
      exportGaps,
      exportsChecked: false,
      loaded,
      failed: false,
      select: selection.select,
      excludes: selection.excludes,
    };
    await build(styling);
    loaded = styling.loaded;
    if (!styling.exportsChecked) {
      unchecked.push(delivery.name);
    }
    for (const name of seen) componentNames.add(name);
    excludedByStyling.set(delivery.name, excluded);

    for (const name of delivery.exclude) {
      if (!seen.has(name)) {
        problems.push(
          `${configurationName}: error: ${label} names '${name}', which is not a component of the kit`,
        );
      }
    }
    if (styling.manifest !== undefined) {
      for (const { component, imports } of importersOfExcluded(
        styling.manifest,
        excluded,
      )) {
        problems.push(
          `${configurationName}: error: ${label} names '${imports}', which '${component}' imports in the same styling; exclude '${component}' too, or keep '${imports}'`,
        );
      }
    }
    for (const problem of new Set(problems)) console.error(problem);
    if (excluded.size > 0) {
      const names = [...excluded].filter((name) => seen.has(name)).sort();
      if (names.length > 0) {
        console.error(
          `${delivery.distDirectory}: note: the '${delivery.name}' styling leaves out ${names.join(", ")}, as ${label} says`,
        );
      }
    }
    failed = failed || styling.failed || problems.length > 0;
    if (styling.manifest !== undefined) {
      manifests.push({ name: delivery.name, manifest: styling.manifest });
    }
  }

  // Every styling's missing exports, as one block to paste.
  for (const line of exportGapErrors(exportGaps, unchecked)) {
    failed = true;
    console.error(line);
  }

  for (const name of [...componentNames].sort()) {
    if ([...excludedByStyling.values()].every((names) => names.has(name))) {
      failed = true;
      console.error(
        `${configurationName}: error: every styling leaves out '${name}'; a component is built for at least one styling`,
      );
    }
  }

  // The manifest describes a whole build, so a failed one leaves the last
  // good manifest in place.
  if (!failed && manifests.length === deliveries.length) {
    const manifestPath = join(kitDirectory, KIT_MANIFEST_PATH);
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(
      manifestPath,
      `${JSON.stringify(joinStylingManifests(manifests, deliveries.find((delivery) => delivery.isDefault)?.name), null, 2)}\n`,
    );
    writtenPaths.add(manifestPath);
    console.log(`wrote ${relative(kitDirectory, manifestPath)}`);
  } else {
    failed = true;
  }
  return { failed, writtenPaths };
}
