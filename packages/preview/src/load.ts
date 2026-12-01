// Load what the generator and the check both read from a kit: every source's
// components (globbed templates plus resolved manual specs),
// each paired with its story file. One loader, so the check sees exactly what
// generation renders.

import { resolve } from "node:path";
import { attachSiblingStylesheet } from "scaffold-ui-kit";
import { stylingExtensions } from "./emit/html-source.js";
import { enumerateComponents } from "./enumerate.js";
import { loadedStylingOf } from "./kit-styling.js";
import { resolveManualComponent } from "./props-from.js";
import { loadStory } from "./story.js";
import {
  paneWidthsProblem,
  type PreviewContext,
  type ResolvedSource,
} from "./context.js";
import type {
  EnumeratedComponent,
  ManualComponentSpecification,
  PreviewPaneWidth,
  Story,
} from "./lib/types.js";

/** The pane widths the kit offers and what is wrong with them. */
export interface KitPaneWidths {
  /** The widths: the preview block's `paneWidths`, else none (the
   *  preview's own). */
  paneWidths?: PreviewPaneWidth[];
  /** What makes the kit's widths unusable. */
  errors: string[];
}

/**
 * The pane widths a kit offers: its preview block's `paneWidths`, which a
 * kit can derive from its own breakpoints.
 *
 * @param context - The kit's preview context.
 * @returns The widths and the errors.
 */
export function kitPaneWidths(context: PreviewContext): KitPaneWidths {
  const paneWidths = context.configuration.paneWidths;
  if (paneWidths === undefined) return { errors: [] };
  const problem = paneWidthsProblem(paneWidths, "preview.paneWidths");
  return problem ? { errors: [problem] } : { paneWidths, errors: [] };
}

/** A source's manual specs: the module's default export. */
type ManualModule = { default?: () => ManualComponentSpecification[] };

/** One component with its source and story file. */
export interface LoadedComponent {
  component: EnumeratedComponent;
  story: Story | undefined;
  source: ResolvedSource;
}

export interface LoadedKit {
  /** Every source's components, each source sorted by name, sources in order. */
  components: LoadedComponent[];
  /**
   * Each compound part, by name, with the root that lists it: in its
   * template's `parts`, or, for a root with no template, in the kit
   * configuration's. A listed part is not standalone, whatever its story
   * file says.
   */
  parts: Map<string, string>;
  /**
   * The components the styling shown leaves out, a compound's parts with
   * their root: none is among `components`, and a story file named after
   * one is not read, unless the kit was loaded with `listExcluded`.
   */
  excluded: Set<string>;
}

/** How `loadKit` treats what the styling shown leaves out. */
export interface LoadKitOptions {
  /**
   * Whether the components the styling shown leaves out are listed among
   * `components` all the same, each with its story file, as a preview that
   * offers every styling of the kit lists them; `excluded` still names
   * them. None takes its sibling stylesheet, which may be written against
   * another styling's classes. Off by default.
   */
  listExcluded?: boolean;
  /**
   * Whether each template takes the styles of the stylesheet beside it
   * (the default). Without them the components and their stories load as
   * they are, for a reader that needs no styles, such as one listing the
   * stories of a styling whose stylesheets do not attach.
   */
  siblingStylesheets?: boolean;
}

/**
 * Gives each template the styles of the stylesheet beside it
 * (`card.styles.css` beside `card.ts`), as the kit's build does before it
 * renders the template, so the html source reads the template the build
 * reads.
 */
async function withSiblingStylesheets(
  components: EnumeratedComponent[],
  templatesDirectory: string,
  context: Pick<
    PreviewContext,
    "styling" | "sassLoadPathsAbsolute" | "kitRoot" | "stylesheetStyling"
  >,
): Promise<EnumeratedComponent[]> {
  // With the compiler the kit's build loads, so a class the build reads as
  // a utility is one here too.
  const extensions = stylingExtensions(await loadedStylingOf(context));
  // A stylesheet written for another styling is read in its classes, and
  // may name the classes of the components a slot receives.
  const written = context.stylesheetStyling;
  const writtenFor =
    written === undefined
      ? {}
      : {
          stylesheetStyling: {
            name: written.name,
            extensions: stylingExtensions(written.styling),
          },
          otherComponents: Object.fromEntries(
            components.flatMap((component) =>
              component.template === undefined
                ? []
                : [[component.name, component.template]],
            ),
          ),
        };
  return Promise.all(
    components.map(async (component) =>
      component.template === undefined
        ? component
        : {
            ...component,
            template: await attachSiblingStylesheet(
              component.template,
              resolve(templatesDirectory, component.file),
              {
                extensions,
                loadPaths: context.sassLoadPathsAbsolute,
                ...writtenFor,
              },
            ),
          },
    ),
  );
}

/**
 * Loads every source's components and story files.
 *
 * @param context - The kit's preview context.
 * @param options - Whether what the styling shown leaves out is listed.
 * @returns The components, the compound parts and what the styling leaves out.
 */
export async function loadKit(
  context: PreviewContext,
  options: LoadKitOptions = {},
): Promise<LoadedKit> {
  const { sources, importModule } = context;
  const { listExcluded = false, siblingStylesheets = true } = options;

  // Every source's templates first, so a manual component's `propsFrom` can
  // build on a template from any source - its own source's first.
  const templatesBySource = new Map<ResolvedSource, EnumeratedComponent[]>();
  for (const source of sources) {
    templatesBySource.set(
      source,
      source.templatesDirectoryAbsolute
        ? await enumerateComponents(
            source.templatesDirectoryAbsolute,
            importModule,
          )
        : [],
    );
  }

  // A compound's root names its parts, in its template or, with no template,
  // in the kit configuration; none is standalone, as a story file's
  // `standalone: false` also marks one.
  const parts = new Map<string, string>();
  for (const [root, rootParts] of Object.entries(context.parts ?? {})) {
    for (const part of rootParts) parts.set(part, root);
  }
  for (const templates of templatesBySource.values()) {
    for (const { name, template } of templates) {
      if (template && !Array.isArray(template)) {
        for (const part of template.parts ?? []) parts.set(part, name);
      }
    }
  }

  // What the styling shown leaves out is not listed, a compound's parts
  // going with their root.
  const excluded = new Set(context.excludedComponents ?? []);
  for (const [part, root] of parts) {
    if (excluded.has(root)) excluded.add(part);
  }

  // Each template the styling keeps takes its sibling stylesheet, by the
  // classes the styling shown gives its nodes; one it leaves out may be
  // written against another styling's classes, and is not read.
  for (const source of sources) {
    if (!source.templatesDirectoryAbsolute) continue;
    const enumerated = templatesBySource.get(source) ?? [];
    const keptTemplates = enumerated.filter(
      (component) => !excluded.has(component.name),
    );
    const kept = siblingStylesheets
      ? await withSiblingStylesheets(
          keptTemplates,
          source.templatesDirectoryAbsolute,
          context,
        )
      : keptTemplates;
    templatesBySource.set(
      source,
      listExcluded
        ? [
            ...kept,
            ...enumerated.filter((component) => excluded.has(component.name)),
          ]
        : kept,
    );
  }

  const components: LoadedComponent[] = [];
  for (const source of sources) {
    const templates = templatesBySource.get(source) ?? [];
    const visibleTemplates = [
      ...templates,
      ...sources
        .filter((other) => other !== source)
        .flatMap((other) => templatesBySource.get(other) ?? []),
    ];
    const manual = source.manualModuleAbsolute
      ? ((await importModule(source.manualModuleAbsolute)) as ManualModule)
      : undefined;
    if (source.manualModuleAbsolute && typeof manual?.default !== "function") {
      throw new Error(
        `[preview] ${source.manualModule} must default-export a () => ManualComponentSpecification[]`,
      );
    }
    const sourceComponents = [
      ...templates,
      ...(manual?.default
        ? manual
            .default()
            .map((specification) =>
              resolveManualComponent(
                specification,
                context.kitRoot,
                visibleTemplates,
              ),
            )
        : []),
    ].sort((a, b) => a.name.localeCompare(b.name));
    for (const listed of sourceComponents) {
      if (excluded.has(listed.name) && !listExcluded) continue;
      const component = parts.has(listed.name)
        ? { ...listed, standalone: false }
        : listed;
      const story = await loadStory(
        component.name,
        source.storiesDirectoryAbsolute,
        importModule,
      );
      components.push({ component, story, source });
    }
  }
  return { components, parts, excluded };
}
