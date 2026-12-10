/**
 * The stylings of a kit delivered in several: the manifest read for one of
 * them, the styling a run copies in, and a copy made in one styling seen
 * from another.
 */

import { writeFileAtomically } from "./ledger.mjs";

/**
 * The names of the stylings a manifest offers, in the kit's order; none
 * for a kit delivered in one styling.
 *
 * @param {object} manifest - The kit manifest.
 * @returns {string[]}
 */
export function stylingNamesOf(manifest) {
  const { stylings } = manifest;
  return typeof stylings === "object" &&
    stylings !== null &&
    !Array.isArray(stylings)
    ? Object.keys(stylings)
    : [];
}

/**
 * The default styling of a manifest: the one it names, else the first it
 * lists; undefined for a kit delivered in one styling.
 *
 * @param {object} manifest - The kit manifest.
 * @returns {string | undefined}
 */
export function defaultStylingOf(manifest) {
  const names = stylingNamesOf(manifest);
  return names.includes(manifest.defaultStyling)
    ? manifest.defaultStyling
    : names[0];
}

/**
 * A manifest as one of its stylings has it: the manifest itself for the
 * default styling, whose keys it holds at the top, and for any other the
 * manifest with that styling's keys in place of the ones the manifest lists
 * as one styling's (`stylingKeys`). A listed key the styling's entry leaves
 * out is absent for it, never the default styling's.
 *
 * @param {object} manifest - The kit manifest.
 * @param {string | undefined} name - The styling.
 * @returns {object}
 */
export function manifestOfStyling(manifest, name) {
  if (name === undefined || name === defaultStylingOf(manifest)) {
    return manifest;
  }
  const own = Array.isArray(manifest.stylingKeys) ? manifest.stylingKeys : [];
  return {
    ...Object.fromEntries(
      Object.entries(manifest).filter(([key]) => !own.includes(key)),
    ),
    ...manifest.stylings[name],
  };
}

/**
 * The styling a copy was made in: the one its ledger entry records, else,
 * in a kit delivered in several, the one its source path names
 * (`dist/<styling>/...`), else the kit's default styling as it is now.
 * Undefined for an entry with none recorded in a kit delivered in one.
 *
 * @param {import('./kit.mjs').Kit} kit
 * @param {object} entry - The ledger entry.
 * @returns {string | undefined} The name, which the kit may no longer have.
 */
export function stylingOfEntry(kit, entry) {
  const recorded = entry.settings?.styling;
  if (recorded !== undefined) return recorded;
  if (kit.stylings.length === 0) return undefined;
  const named = /^dist\/([^/]+)\//.exec(entry.source ?? "")?.[1];
  return kit.stylings.includes(named) ? named : kit.defaultStyling;
}

/**
 * The settings a ledger entry is recorded with from now on: its own, with
 * the styling it was made in written out for a kit delivered in several,
 * so the copy keeps its styling whatever the kit's default becomes.
 *
 * @param {import('./kit.mjs').Kit} kit
 * @param {object} entry - The ledger entry.
 * @returns {object | undefined}
 */
export function stampedSettings(kit, entry) {
  const styling = stylingOfEntry(kit, entry);
  return kit.stylings.length === 0 || styling === undefined
    ? entry.settings
    : { ...entry.settings, styling };
}

/**
 * The stylings a project's component copies are in, among those the kit
 * has, sorted.
 *
 * @param {import('./kit.mjs').Kit} kit
 * @param {Array<[string, object]>} entries - The ledger's `[path, entry]` pairs.
 * @returns {string[]}
 */
export function stylingsOfCopies(kit, entries) {
  return [
    ...new Set(
      entries
        .filter(([, entry]) => entry.component !== undefined)
        .map(([, entry]) => stylingOfEntry(kit, entry))
        .filter((name) => kit.stylings.includes(name)),
    ),
  ].sort();
}

/**
 * A styling as a question lists it: its name, and the styling extensions
 * it is built with, each described by what the copies get from it.
 * Tailwind's utilities reach the copies as classes, as stylesheet rules or
 * as `@apply` statements, as its `output` says.
 *
 * @param {import('./kit.mjs').Kit} kit
 * @param {string} name
 * @returns {string} Such as `utility (tailwind: utility classes)`.
 */
export function describeStyling(kit, name) {
  const manifest = kit.forStyling(name)?.manifest;
  const extensions = (manifest?.styling ?? []).map(
    (extension) =>
      `${extension.name}: ${describeExtension(extension, manifest)}`,
  );
  return extensions.length === 0 ? name : `${name} (${extensions.join(", ")})`;
}

/** What one styling extension writes into a styling's copies. */
function describeExtension(extension, manifest) {
  if (extension.name === "tailwind") {
    switch (manifest.tailwind?.output) {
      case "styles":
        return "utilities written as stylesheet rules";
      case "apply":
        return "utilities written as @apply statements";
    }
  }
  return `${extension.classKind} classes`;
}

/**
 * Checks a styling name against the stylings a kit offers.
 *
 * @param {import('./kit.mjs').Kit} kit
 * @param {string} name - The name asked for.
 * @param {string} label - What asked for it, such as `--styling`.
 * @returns {string} The name.
 * @throws When the kit is delivered in one styling, or has none of that name.
 */
export function checkStyling(kit, name, label) {
  if (kit.stylings.length === 0) {
    throw new Error(
      `${label} names the styling '${name}', but ${kit.name} is delivered in one styling; leave it out.`,
    );
  }
  if (!kit.stylings.includes(name)) {
    throw new Error(
      `Unknown styling '${name}' (${label}). ${kit.name} is delivered in ${kit.stylings.join(", ")}.`,
    );
  }
  return name;
}

/**
 * What to say of a settings file whose `styling` the kit does not have, or
 * undefined when it is one the kit has or the file names none.
 *
 * @param {import('./kit.mjs').Kit} kit
 * @param {object | undefined} settings
 * @returns {string | undefined}
 */
export function settingsStylingNotice(kit, settings) {
  const name = settings?.styling;
  if (name === undefined || kit.stylings.includes(name)) return undefined;
  return kit.stylings.length === 0
    ? `${kit.consumerConfiguration} names the styling '${name}', but ${kit.name} ${kit.version} is delivered in one styling: remove "styling" from it.`
    : `${kit.consumerConfiguration} names the styling '${name}', which ${kit.name} ${kit.version} does not have: set "styling" to one of ${kit.stylings.join(", ")}.`;
}

/**
 * The project as a run in one styling sees it: its kit read for the styling
 * the flag names, else the settings', else the one the project's copies are
 * in, else the kit's default. Settings that name none, in a project whose
 * copies are all in one styling, get that styling written into them, so the
 * project keeps it whatever the kit's default becomes. A kit delivered in
 * one styling is the project as it is.
 *
 * @param {ReturnType<import('./project.mjs').openProject>} project
 * @param {string} [flag] - The run's `--styling`.
 * @returns {ReturnType<import('./project.mjs').openProject>}
 * @throws When the settings name a styling the kit does not have, or name
 *   none while the copies are in several.
 */
export function inStyling(project, flag) {
  const { kit, settings } = project;
  if (flag !== undefined) checkStyling(kit, flag, "--styling");
  const notice = settingsStylingNotice(kit, settings);
  if (kit.stylings.length === 0) {
    if (notice !== undefined) console.error(`warning: ${notice}`);
    return project;
  }
  if (flag !== undefined) return { ...project, kit: kit.forStyling(flag) };
  if (notice !== undefined) throw new Error(notice);
  if (settings?.styling !== undefined) {
    return { ...project, kit: kit.forStyling(settings.styling) };
  }
  const copied = stylingsOfCopies(kit, project.ledger.entries());
  if (copied.length > 1) {
    throw new Error(
      `Your copies of ${kit.name} are in the ${copied.join(" and ")} stylings, and ${settings === undefined ? "there are no settings" : `${kit.consumerConfiguration} names no styling`} to say which this run copies in: pass --styling, or set "styling" with initialize.`,
    );
  }
  if (copied.length === 0) {
    return { ...project, kit: kit.forStyling(kit.defaultStyling) };
  }
  const [styling] = copied;
  if (settings === undefined) {
    return { ...project, kit: kit.forStyling(styling) };
  }
  const { target, ...rest } = settings;
  const written = {
    ...(target === undefined ? {} : { target }),
    styling,
    ...rest,
  };
  writeFileAtomically(
    project.settingsPath,
    `${JSON.stringify(written, null, 2)}\n`,
  );
  console.log(
    `wrote "styling": "${styling}" to ${project.display(kit.consumerConfiguration)}: your copies are in that styling, and the settings named none`,
  );
  return { ...project, settings: written, kit: kit.forStyling(styling) };
}

/**
 * A ledger entry as a kit read for one styling sees it: a copy made in
 * another styling names that styling's file as its source, and stands for
 * the file that plays the same part here, the same component's piece for
 * the same target, or the same file of a shared module. An entry of the
 * kit's own styling, and one with no such file here, is returned as it is.
 *
 * @param {import('./kit.mjs').Kit} kit - The kit, read for one styling.
 * @param {object} entry - The ledger entry.
 * @returns {object}
 */
export function entryInStyling(kit, entry) {
  if (kit.styling === undefined) return entry;
  const recorded = stylingOfEntry(kit, entry);
  if (recorded === kit.styling) return entry;
  const other = kit.forStyling(recorded);
  const roles = other?.files.get(entry.source)?.roles ?? [];
  for (const role of roles) {
    let path;
    if (role.piece === "layer-order") {
      path = kit.layerOrderModule?.path;
    } else if (role.piece === "shared") {
      const from = other.sharedModule(role.layer);
      const into = kit.sharedModule(role.layer);
      if (from !== undefined && into !== undefined) {
        const candidate =
          entry.source === from.source
            ? into.source
            : `${into.source}${entry.source.slice(from.source.length)}`;
        path = into.files.find((file) => file.path === candidate)?.path;
      }
    } else if (role.piece !== "helper") {
      path = kit.filesOf(role.component, role.target)?.[role.piece]?.path;
    }
    if (path !== undefined) return { ...entry, source: path };
  }
  return entry;
}

/**
 * The components copied for a target in another styling than a run's, by
 * styling: what a project that mixes stylings is told about.
 *
 * @param {import('./kit.mjs').Kit} kit - The kit, read for the run's styling.
 * @param {Array<[string, object]>} entries - The ledger's `[path, entry]` pairs.
 * @param {string} target
 * @returns {Map<string, string[]>} Component names, sorted, per styling.
 */
export function copiesInOtherStylings(kit, entries, target) {
  const found = new Map();
  if (kit.styling === undefined) return found;
  for (const [, entry] of entries) {
    if (
      entry.piece !== "component" ||
      entry.component === undefined ||
      entry.settings?.target !== target
    ) {
      continue;
    }
    const recorded = stylingOfEntry(kit, entry);
    if (recorded === kit.styling) continue;
    found.set(recorded, [...(found.get(recorded) ?? []), entry.component]);
  }
  for (const [styling, names] of found) {
    found.set(styling, [...new Set(names)].sort());
  }
  return found;
}
