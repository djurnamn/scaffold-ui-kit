import type {
  KitConfiguration,
  KitPreviewConfiguration,
  SharedModule,
} from "./configuration";
import { nearestSpelling } from "./nearest-spelling";

/**
 * One styling a kit is delivered in: the styling keys a kit with a single
 * styling sets at the top level of its configuration, and what only a
 * styling among several takes.
 */
export interface KitStylingConfiguration
  extends Pick<
    KitConfiguration,
    | "bem"
    | "suit"
    | "naming"
    | "tailwind"
    | "stylesheetPlacement"
    | "stylesheetLink"
    | "compiledStylesheetDirectory"
    | "stylingLayer"
    | "baseStylesheet"
    | "stylingLanguage"
    | "stylingNesting"
    | "stylingClassScope"
  > {
  /** The styling extensions this styling applies, in application order. */
  styling: KitConfiguration["styling"];
  /**
   * The components this styling leaves out, by name: each is built for the
   * kit's other stylings alone, and the build says so. A compound's root
   * takes its parts with it.
   *
   * @example
   * exclude: ['DataGrid']
   */
  exclude?: string[];
  /**
   * Lines the consumer command prints after an `add` in this styling, after
   * the kit's own `add.notes`.
   */
  notes?: string[];
  /**
   * The shared modules of this styling, in place of the kit's `add.shared`:
   * what a consumer who adds in this styling copies or imports beside the
   * components. Left out, the styling takes the kit's `add.shared`; an empty
   * list gives it none.
   *
   * @example
   * shared: [{ source: 'src/lib/utilities.ts' }]
   */
  shared?: SharedModule[];
  /**
   * The keys of the kit's `preview` block this styling sets for itself,
   * each in place of the kit's when the preview shows this styling. A
   * styling takes `themes` here.
   *
   * @example
   * preview: { themes: [{ id: 'default', label: 'Default', css: 'dist/semantic/stylesheets/tailwind-theme.css' }] }
   */
  preview?: Partial<KitPreviewConfiguration>;
}

/** One styling of a kit as its build delivers it. */
export interface StylingDelivery {
  /** The styling's name, a key of the configuration's `stylings`. */
  name: string;
  /**
   * Whether it is the kit's default styling: the one `defaultStyling`
   * names, else the first one listed.
   */
  isDefault: boolean;
  /**
   * The kit's configuration as a kit with this styling alone would write
   * it, with no `stylings`.
   */
  configuration: KitConfiguration;
  /** Where the styling is built, relative to the kit root: `dist/<name>`. */
  distDirectory: string;
  /** The components the styling leaves out. */
  exclude: string[];
  /**
   * The styling the kit's sibling stylesheets are written for
   * (`stylesheetStyling`), by name, and its configuration as
   * {@link configuration} is this one's.
   */
  stylesheetStyling: { name: string; configuration: KitConfiguration };
}

/**
 * The keys of a styling that the build reads as it reads the top-level key
 * of the same name.
 */
const STYLING_CONFIGURATION_KEYS = [
  "styling",
  "bem",
  "suit",
  "naming",
  "tailwind",
  "stylesheetPlacement",
  "stylesheetLink",
  "compiledStylesheetDirectory",
  "stylingLayer",
  "baseStylesheet",
  "stylingLanguage",
  "stylingNesting",
  "stylingClassScope",
] as const satisfies readonly (keyof KitStylingConfiguration)[];

/** The keys a styling takes. */
const STYLING_KEYS: readonly string[] = [
  ...STYLING_CONFIGURATION_KEYS,
  "exclude",
  "notes",
  "shared",
  "preview",
];

/**
 * The keys of the kit's `preview` block a styling sets for itself, each in
 * place of the kit's when the preview shows that styling.
 */
const STYLING_PREVIEW_KEYS: readonly string[] = ["themes"];

/**
 * The keys a styling takes from the top level of the configuration when it
 * does not set them itself.
 */
const INHERITED_KEYS = [
  "naming",
  "stylesheetPlacement",
  "stylesheetLink",
  "stylingLayer",
  "baseStylesheet",
  "stylingLanguage",
  "stylingNesting",
  "stylingClassScope",
] as const satisfies readonly (keyof KitStylingConfiguration)[];

/**
 * The top-level keys a configuration with `stylings` does not take: each
 * belongs to one styling, or spells one of its keys the deprecated way.
 */
const STYLING_ONLY_KEYS: readonly string[] = [
  "styling",
  "bem",
  "suit",
  "tailwind",
  "compiledStylesheetDirectory",
  "stylingStrategy",
  "tailwindOutput",
  "tailwindDarkSelector",
  "tailwindConvertStyles",
  "bemElementSeparator",
  "bemModifierSeparator",
  "bemMode",
  "bemImportSource",
];

/** A styling's name: lower case, as the directory and export it names. */
const STYLING_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * The names a styling cannot take, each a directory the build already
 * writes in `dist/` or in a target's directory: the targets, the linked and
 * unlinked modules, and the compiled stylesheets.
 */
const RESERVED_STYLING_NAMES: readonly string[] = [
  "html",
  "react",
  "vue",
  "svelte",
  "linked",
  "unlinked",
  "stylesheets",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A list of non-empty strings with none twice, or the problem with it. */
function nameListProblem(label: string, value: unknown): string | undefined {
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== "string" || entry.trim() === "")
  ) {
    return `'${label}' must be a list of component names`;
  }
  const twice = value.find((entry, index) => value.indexOf(entry) !== index);
  return twice === undefined
    ? undefined
    : `'${label}' lists '${String(twice)}' twice`;
}

/** An object without some of its keys. */
function without<Value extends object>(
  value: Value,
  keys: readonly string[],
): Value {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key)),
  ) as Value;
}

/** The keys of an object that are set, among those named. */
function picked(
  value: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    keys
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, value[key]]),
  );
}

/**
 * Validates a configuration that sets `stylings`: the block's own shape,
 * then the configuration each styling amounts to, as a kit with that
 * styling alone would write it.
 *
 * A problem every styling shares with the configuration's top level is
 * reported once, as the top level's; one a single styling has is named
 * with it, as `stylings.<name>: ...`.
 *
 * @param configuration - The raw configuration, `stylings` set.
 * @param validate - Validates a configuration without `stylings`.
 * @returns The problems found; an empty array means the value is valid.
 */
export function validateStylings(
  configuration: Record<string, unknown>,
  validate: (configuration: Record<string, unknown>) => string[],
): string[] {
  const { stylings, defaultStyling, stylesheetStyling, ...topLevel } =
    configuration;
  if (!isRecord(stylings) || Object.keys(stylings).length === 0) {
    return [
      "'stylings' must be an object of styling names to their settings, such as { semantic: { styling: ['bem'] }, utility: { styling: ['tailwind'] } }",
    ];
  }
  const problems: string[] = [];
  if (topLevel.packages !== undefined) {
    problems.push(
      "'stylings' and 'packages' are both set; a kit built into a package per target is delivered in one styling, so keep one of the two",
    );
  }
  for (const key of STYLING_ONLY_KEYS) {
    if (topLevel[key] !== undefined) {
      problems.push(
        `'${key}' is set beside 'stylings'; ${STYLING_KEYS.includes(key) ? `move it into each styling that takes it, as stylings.<name>.${key}` : "a styling takes the current key names, inside its own entry of 'stylings'"}`,
      );
    }
  }
  if (
    defaultStyling !== undefined &&
    (typeof defaultStyling !== "string" || !(defaultStyling in stylings))
  ) {
    problems.push(
      `'defaultStyling' must name one of the stylings: ${Object.keys(stylings).join(", ")}`,
    );
  }
  if (
    stylesheetStyling !== undefined &&
    (typeof stylesheetStyling !== "string" || !(stylesheetStyling in stylings))
  ) {
    problems.push(
      `'stylesheetStyling' must name one of the stylings, the one the kit's stylesheets are written for: ${Object.keys(stylings).join(", ")}`,
    );
  }
  // Where each styling compiles its stylesheets: the directory it names,
  // else its own beside its targets.
  const compiledDirectories = new Map<string, string>();
  for (const [name, entry] of Object.entries(stylings)) {
    if (isRecord(entry) && entry.compiledStylesheetDirectory === undefined) {
      compiledDirectories.set(defaultCompiledDirectory(name), name);
    }
  }
  for (const [name, entry] of Object.entries(stylings)) {
    const label = `stylings.${name}`;
    if (!STYLING_NAME.test(name)) {
      problems.push(
        `'${label}' is not a styling name; a name starts with a lower-case letter and holds lower-case letters, digits and hyphens, such as 'semantic'`,
      );
    } else if (RESERVED_STYLING_NAMES.includes(name)) {
      problems.push(
        `'${label}' takes a name the build already writes a directory under; a styling is not named ${RESERVED_STYLING_NAMES.join(", ")}`,
      );
    }
    if (!isRecord(entry)) {
      problems.push(
        `'${label}' must be an object of the styling's settings: ${STYLING_KEYS.join(", ")}`,
      );
      continue;
    }
    let stylingMisspelled = false;
    for (const key of Object.keys(entry)) {
      if (!STYLING_KEYS.includes(key)) {
        const suggestion = nearestSpelling(key, STYLING_KEYS);
        if (suggestion === "styling" && entry.styling === undefined) {
          stylingMisspelled = true;
        }
        const meant =
          suggestion === undefined ? "" : ` (did you mean '${suggestion}'?)`;
        problems.push(
          `unknown key '${label}.${key}'${meant}; a styling takes ${STYLING_KEYS.join(", ")}`,
        );
      }
    }
    // A misspelled 'styling' is reported once, as the unknown key.
    if (entry.styling === undefined && !stylingMisspelled) {
      problems.push(
        `'${label}.styling' is required: the styling extensions the styling applies, such as ['bem']`,
      );
    }
    if (entry.exclude !== undefined) {
      const problem = nameListProblem(`${label}.exclude`, entry.exclude);
      if (problem !== undefined) problems.push(problem);
    }
    if (
      entry.notes !== undefined &&
      (!Array.isArray(entry.notes) ||
        entry.notes.some((note) => typeof note !== "string"))
    ) {
      problems.push(`'${label}.notes' must be a list of strings`);
    }
    if (entry.preview !== undefined) {
      if (!isRecord(entry.preview)) {
        problems.push(
          `'${label}.preview' must be an object of the keys of the 'preview' block the styling sets for itself, such as { themes: [...] }`,
        );
      } else if (topLevel.preview === undefined) {
        problems.push(
          `'${label}.preview' sets keys of the kit's 'preview' block, which the configuration does not have`,
        );
      } else {
        for (const key of Object.keys(entry.preview)) {
          if (!STYLING_PREVIEW_KEYS.includes(key)) {
            problems.push(
              `unknown key '${label}.preview.${key}'; a styling's preview block takes ${STYLING_PREVIEW_KEYS.join(", ")}, and the kit's 'preview' block the rest`,
            );
          }
        }
      }
    }
    const compiled = entry.compiledStylesheetDirectory;
    if (typeof compiled === "string") {
      const directory = compiled.replace(/\\/g, "/").replace(/\/+$/, "");
      const other = compiledDirectories.get(directory);
      if (other !== undefined) {
        problems.push(
          `'${label}.compiledStylesheetDirectory' is '${compiled}', ${isRecord(stylings[other]) && stylings[other].compiledStylesheetDirectory === undefined ? `where stylings.${other} compiles when it names no directory` : `as stylings.${other}'s is`}; each styling compiles into a directory of its own`,
        );
      }
      compiledDirectories.set(directory, name);
    }
  }
  if (problems.length > 0) {
    return problems;
  }

  const perStyling = Object.entries(stylings).map(([name, value]) => {
    const entry = value as Record<string, unknown>;
    const found = validate({
      ...topLevel,
      ...picked(entry, STYLING_CONFIGURATION_KEYS),
      // The styling's shared modules are checked as the kit's own are.
      ...(entry.shared === undefined
        ? {}
        : {
            add: {
              ...(isRecord(topLevel.add) ? topLevel.add : {}),
              shared: entry.shared,
            },
          }),
    });
    return [
      name,
      entry.shared === undefined
        ? found
        : found.map((problem) => problem.split("add.shared").join("shared")),
    ] as const;
  });
  // What the top level has wrong whatever a styling sets.
  const shared = validate(topLevel).filter((problem) =>
    perStyling.every(([, found]) => found.includes(problem)),
  );
  return [
    ...shared,
    ...perStyling.flatMap(([name, found]) =>
      found
        .filter((problem) => !shared.includes(problem))
        .map((problem) => `stylings.${name}: ${problem}`),
    ),
  ];
}

/**
 * Reads a validated configuration that sets `stylings` into the form every
 * reader takes: each styling filled with the top-level keys it inherits,
 * the kit's `add.notes` ahead of its own, and, where any styling sets its
 * own `shared` or `preview`, the kit's in each that sets none, and the top
 * level holding one
 * styling's configuration, the default one unless another is named, so a
 * reader that knows one styling reads that one. `defaultStyling` is filled
 * in with the first styling's name when the kit names none, and
 * `stylesheetStyling` with the default styling's.
 *
 * @param configuration - The validated configuration, `stylings` set.
 * @param name - The styling the top level holds; the default when left out.
 * @returns The configuration in that form.
 * @throws When the kit has no styling of that name.
 */
export function resolveStylings(
  configuration: KitConfiguration,
  name?: string,
): KitConfiguration {
  const authored = configuration.stylings ?? {};
  const topLevel = configuration as unknown as Record<string, unknown>;
  const kitNotes = configuration.add?.notes ?? [];
  const entries = Object.values(authored);
  const ownShared = entries.some((entry) => entry.shared !== undefined);
  const ownPreview = entries.some((entry) => entry.preview !== undefined);
  const stylings = Object.fromEntries(
    Object.entries(authored).map(([stylingName, entry]) => {
      return [
        stylingName,
        {
          ...picked(topLevel, INHERITED_KEYS),
          ...entry,
          // Complete, so no styling reads another's through the top level.
          notes: [...kitNotes, ...(entry.notes ?? [])],
          ...(ownShared
            ? { shared: entry.shared ?? configuration.add?.shared ?? [] }
            : {}),
          ...(ownPreview
            ? { preview: { ...configuration.preview, ...entry.preview } }
            : {}),
        } as KitStylingConfiguration,
      ];
    }),
  );
  const defaultStyling =
    configuration.defaultStyling ?? Object.keys(stylings)[0];
  const stylesheetStyling = configuration.stylesheetStyling ?? defaultStyling;
  const resolved = {
    ...configuration,
    stylings,
    defaultStyling,
    stylesheetStyling,
  };
  return {
    ...stylingConfigurationOf(resolved, name),
    stylings,
    defaultStyling,
    stylesheetStyling,
  };
}

/**
 * The names of the stylings a kit is delivered in, in configuration order;
 * none for a kit with one styling.
 *
 * @param configuration - The resolved kit configuration.
 * @returns The names.
 */
export function stylingNamesOf(configuration: KitConfiguration): string[] {
  return Object.keys(configuration.stylings ?? {});
}

/**
 * The name of a kit's default styling: the one its `defaultStyling` names,
 * else the first it lists; undefined for a kit with one styling.
 *
 * @param configuration - The kit configuration.
 * @returns The name.
 */
export function defaultStylingOf(
  configuration: KitConfiguration,
): string | undefined {
  return configuration.defaultStyling ?? stylingNamesOf(configuration)[0];
}

/** Where a styling compiles its stylesheets when it names no directory. */
function defaultCompiledDirectory(name: string): string {
  return `dist/${name}/stylesheets`;
}

/**
 * The `add` block of one styling: the kit's, with the styling's notes and
 * shared modules standing in place of the top level's where it has its own.
 * A list left empty leaves its key out, and a block left empty is left out.
 */
function addBlockOf(
  kitAdd: KitConfiguration["add"],
  entry: KitStylingConfiguration,
): Pick<KitConfiguration, "add"> {
  if (entry.notes === undefined && entry.shared === undefined) {
    return kitAdd === undefined ? {} : { add: kitAdd };
  }
  const { notes: kitNotes, shared: kitShared, ...rest } = kitAdd ?? {};
  const listOf = <Item>(
    own: Item[] | undefined,
    inherited: Item[] | undefined,
  ): Item[] | undefined =>
    own === undefined ? inherited : own.length > 0 ? own : undefined;
  const notes = listOf(entry.notes, kitNotes);
  const shared = listOf(entry.shared, kitShared);
  const add = {
    ...rest,
    ...(notes === undefined ? {} : { notes }),
    ...(shared === undefined ? {} : { shared }),
  };
  return Object.keys(add).length > 0 ? { add } : {};
}

/**
 * The configuration of one styling of a kit, as a kit with that styling
 * alone would write it: the kit's own keys, the styling's in place of the
 * top-level styling keys, its notes, shared modules and preview keys in
 * place of the kit's, and no `stylings`. A kit with one styling gives
 * its configuration back.
 *
 * @param configuration - The resolved kit configuration.
 * @param name - The styling; the default one when left out.
 * @returns That styling's configuration.
 * @throws When the kit has no styling of that name.
 * @example
 * ```ts
 * const { configuration } = resolveKitConfiguration(kitDirectory);
 * const utility = stylingConfigurationOf(configuration, 'utility');
 * ```
 */
export function stylingConfigurationOf(
  configuration: KitConfiguration,
  name?: string,
): KitConfiguration {
  const names = stylingNamesOf(configuration);
  if (names.length === 0) {
    if (name !== undefined) {
      throw new Error(
        `${configuration.name} is delivered in one styling, so there is no styling '${name}' to choose; a kit names its stylings under 'stylings'`,
      );
    }
    return configuration;
  }
  const chosen = name ?? defaultStylingOf(configuration) ?? names[0];
  const entry = configuration.stylings?.[chosen];
  if (entry === undefined) {
    throw new Error(
      `${configuration.name} has no styling '${chosen}'; it is delivered in ${names.join(", ")}`,
    );
  }
  const kitLevel = without(configuration, [
    "stylings",
    "defaultStyling",
    "stylesheetStyling",
    "add",
    ...STYLING_CONFIGURATION_KEYS,
  ]);
  return {
    ...kitLevel,
    ...(picked(
      entry as unknown as Record<string, unknown>,
      STYLING_CONFIGURATION_KEYS,
    ) as Pick<KitStylingConfiguration, "styling">),
    ...addBlockOf(configuration.add, entry),
    // The styling's preview block is whole: the kit's keys with its own.
    ...(entry.preview === undefined
      ? {}
      : { preview: entry.preview as KitConfiguration["preview"] }),
  };
}

/**
 * Each styling a kit's build delivers; none for a kit with one styling,
 * which builds as its configuration says.
 *
 * @param configuration - The resolved kit configuration.
 * @returns The stylings, in configuration order.
 */
export function stylingDeliveriesOf(
  configuration: KitConfiguration,
): StylingDelivery[] {
  const defaultStyling = defaultStylingOf(configuration);
  const names = stylingNamesOf(configuration);
  const stylesheetName = configuration.stylesheetStyling ?? defaultStyling;
  let stylesheetStyling: StylingDelivery["stylesheetStyling"] | undefined;
  return names.map((name) => {
    stylesheetStyling ??= {
      name: stylesheetName ?? name,
      configuration: stylingConfigurationOf(configuration, stylesheetName),
    };
    const distDirectory = `dist/${name}`;
    const styling = stylingConfigurationOf(configuration, name);
    return {
      name,
      isDefault: name === defaultStyling,
      configuration: {
        ...styling,
        // Each styling compiles into its own directory, beside its targets.
        compiledStylesheetDirectory:
          styling.compiledStylesheetDirectory ?? defaultCompiledDirectory(name),
      },
      distDirectory,
      exclude: configuration.stylings?.[name].exclude ?? [],
      stylesheetStyling,
    };
  });
}
