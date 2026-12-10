/**
 * The `update` command: brings copies to what the installed kit writes,
 * replacing untouched files and merging the kit's changes into edited ones.
 */
import { isText } from "./kit.mjs";
import { hashOf, inLineEndingsOf, normalizeLineEndings } from "./ledger.mjs";
import { hasGit, mergeFile } from "./merge.mjs";
import { partComesWithRoot } from "./plan.mjs";
import { entryFor, sameContent } from "./project.mjs";
import { recheck } from "./recheck.mjs";
import { stampedSettings } from "./stylings.mjs";

/**
 * Runs `update [component...]`; no names updates every copy. Exits
 * non-zero when a file conflicted.
 *
 * @param {ReturnType<import('./project.mjs').openProject>} project
 * @param {string[]} requests - Component names.
 * @param {string} commandName
 */
export function updateCommand(project, requests, commandName) {
  const { kit, ledger } = project;
  const comparable = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = new Set(requests.map(comparable));
  const all = ledger.entries().filter(([, entry]) => kit.answersFor(entry));
  const ownersOf = (entry) =>
    entry.components ??
    (entry.component !== undefined ? [entry.component] : []);
  const recorded = new Set(
    all.flatMap(([, entry]) => ownersOf(entry)).map(comparable),
  );
  for (const request of requests) {
    if (!recorded.has(comparable(request))) {
      throw new Error(
        `No copy of '${request}' is recorded here; copy it with \`${commandName} add ${request}\`.`,
      );
    }
  }
  // A named root's parts, per target it is copied for: the ones add copies
  // with it are covered, the rest were named on their own and stay. The
  // ledger keeps copies per target, so a part copied for another target
  // than the root's is neither.
  const coveredParts = new Map();
  const otherParts = new Map();
  for (const [, entry] of all) {
    if (
      entry.piece !== "component" ||
      entry.component === undefined ||
      !wanted.has(comparable(entry.component))
    ) {
      continue;
    }
    const target = entry.settings?.target;
    // Read in the styling the copy was made in.
    const recorded = kit.readingOf(kit.stylingOf(entry)) ?? kit;
    for (const part of recorded.component(entry.component)?.parts ?? []) {
      const parts = partComesWithRoot(recorded, target, part)
        ? coveredParts
        : otherParts;
      if (!parts.has(target)) parts.set(target, new Set());
      parts.get(target).add(part);
    }
  }
  const covers = (owner, target) =>
    wanted.has(comparable(owner)) || coveredParts.get(target)?.has(owner);
  const entries =
    wanted.size === 0
      ? all
      : all.filter(([, entry]) =>
          ownersOf(entry).some((owner) =>
            covers(owner, entry.settings?.target),
          ),
        );
  const leftParts = all.filter(
    ([, entry]) =>
      otherParts.get(entry.settings?.target)?.has(entry.component) &&
      !entries.some(([, covered]) => covered === entry),
  );
  // The shared files an update without names would change: those the kit
  // now writes differently from both the copy and its stored base. One that
  // already holds what the kit writes, or that you edited where the kit has
  // not changed, is not counted.
  const sharedEntries =
    wanted.size === 0
      ? []
      : all.filter(([, entry]) => entry.layer !== undefined);
  const { expected: sharedExpected } = recheck(
    kit,
    ledger,
    sharedEntries,
    project.settings?.layout?.shared,
  );
  const skippedShared = sharedEntries.filter(([path, entry]) => {
    const now = sharedExpected.get(path);
    if (now === undefined) return false;
    const disk = project.readFile(path);
    const base = ledger.base(entry.hash);
    return (
      (disk === undefined || !sameContent(disk, now)) &&
      (base === undefined || !sameContent(base, now))
    );
  }).length;
  if (entries.length === 0) {
    console.log(`No copies of ${kit.name} recorded here.`);
    return;
  }
  const { expected, planned, dropped, added, warnings } = recheck(
    kit,
    ledger,
    entries,
    project.settings?.layout?.shared,
  );
  // The parts left out that the kit has moved on from, for the closing line.
  const { expected: leftExpected } = recheck(kit, ledger, leftParts);
  const differingParts = [
    ...new Set(
      leftParts
        .filter(([path, entry]) => {
          const now = leftExpected.get(path);
          const base = ledger.base(entry.hash);
          return (
            now !== undefined && base !== undefined && !sameContent(base, now)
          );
        })
        .map(([, entry]) => entry.component),
    ),
  ];

  /**
   * What became of the styles of a stylesheet the kit no longer writes,
   * while it still writes the stylesheet's component for the same target:
   * `moved` into the component file, when the kit now places that target's
   * styles in its components' own files (the manifest's placement for the
   * target), or `gone`, when the target still writes stylesheets beside its
   * components and this one has no styles any more. Undefined for any other
   * file the kit stopped writing.
   *
   * @returns {{ moved: boolean, component: string } | undefined}
   */
  function stylesheetFate(entry) {
    if (entry.piece !== "stylesheet" || entry.component === undefined) {
      return undefined;
    }
    const target = entry.settings?.target;
    const reading = kit.readingOf(kit.stylingOf(entry)) ?? kit;
    const files = reading.filesOf(entry.component, target);
    if (files === undefined || files.stylesheet !== undefined) {
      return undefined;
    }
    const component = all.find(
      ([componentPath, candidate]) =>
        candidate.piece === "component" &&
        candidate.component === entry.component &&
        candidate.settings?.target === target &&
        expected.has(componentPath),
    );
    if (component === undefined) return undefined;
    const placement =
      reading.manifest.targetStylesheetPlacements?.[target] ??
      reading.manifest.stylesheetPlacement;
    return {
      moved: placement !== undefined && placement !== "separate-file",
      component: component[0],
    };
  }

  // Settle every action first, merges included, so nothing is written
  // until nothing can fail but the writes themselves.
  const actions = entries.map(([path, entry]) => {
    const action = settle(path, entry);
    // A write would turn a symbolic link into a file and leave its target
    // as it was, so a link is never written over.
    return ["replace", "merge"].includes(action.kind) &&
      project.isSymbolicLink(path)
      ? { path, entry, kind: "symbolic-link" }
      : action;
  });
  function settle(path, entry) {
    const theirs = expected.get(path);
    const disk = project.readFile(path);
    const base = ledger.base(entry.hash);
    if (theirs === undefined) return { path, entry, kind: "removed" };
    if (disk === undefined) return { path, entry, kind: "missing" };
    const untouched = hashOf(disk) === entry.hash;
    const markers =
      !untouched &&
      isText(path) &&
      /^<{7} /m.test(disk.toString("utf8")) &&
      /^>{7} /m.test(disk.toString("utf8"));
    if (entry.merging !== undefined && !markers) {
      // A conflict resolved: the consumer's file already holds the kit
      // version it conflicted with, or is merged on from it.
      if (hashOf(theirs) === entry.merging) {
        return { path, entry, kind: "resolved", theirs };
      }
      const merged = ledger.base(entry.merging);
      if (merged !== undefined) {
        return { path, entry, kind: "merge", theirs, disk, base: merged };
      }
    }
    if (markers) {
      return {
        path,
        entry,
        kind: entry.merging !== undefined ? "unresolved" : "foreign-markers",
        theirs,
      };
    }
    if (base !== undefined && sameContent(base, theirs)) {
      return { path, entry, kind: "unchanged", theirs };
    }
    if (untouched && sameContent(disk, theirs)) {
      // Its base is missing, and it already holds what the kit writes.
      return { path, entry, kind: "unchanged", theirs };
    }
    if (untouched) return { path, entry, kind: "replace", theirs, disk };
    if (sameContent(disk, theirs))
      return { path, entry, kind: "matches", theirs };
    if (base === undefined) return { path, entry, kind: "no-base", theirs };
    if (!isText(path)) return { path, entry, kind: "binary", theirs };
    return { path, entry, kind: "merge", theirs, disk, base };
  }
  if (actions.some((action) => action.kind === "merge") && !hasGit()) {
    throw new Error(
      "update merges edited files with git merge-file, and git is not on the path. Install git and run update again, or take the kit's version with add <component> --force --target <its target>, or remove a shared file and run add <component> again.",
    );
  }
  for (const action of actions) {
    if (action.kind !== "merge") continue;
    const display = project.display(action.path);
    const { content, conflicts } = mergeFile(
      {
        ours: normalizeLineEndings(action.disk),
        base: normalizeLineEndings(action.base),
        theirs: normalizeLineEndings(action.theirs),
      },
      {
        ours: display,
        base: `${display} (${action.entry.kit})`,
        theirs: `${kit.name} ${kit.version}`,
      },
    );
    action.merged = content;
    action.conflicts = conflicts;
  }
  const additions = added.filter(
    ({ file, settings }) =>
      wanted.size === 0 ||
      file.piece === "shared" ||
      // Planned only from the copies this run covers: what they now reach.
      file.requested === false ||
      (file.components !== undefined
        ? [...file.components]
        : [file.component]
      ).some((owner) => owner !== undefined && covers(owner, settings.target)),
  );
  for (const { file } of additions) project.checkInside(file.path);

  // Write, then record; the ledger is saved whatever happens on the way.
  const lines = [];
  const say = (text, error = false) => lines.push({ text, error });
  let conflicted = 0;
  let refused = 0;
  try {
    for (const action of actions) {
      const { path, entry } = action;
      const display = project.display(path);
      // Recorded from what add plans today: a kit file that moved
      // updates the entry's source, a helper its owners.
      const record = (base) =>
        ledger.set(
          path,
          // With the styling the copy is in written out, so it keeps it.
          entryFor(
            planned.get(path) ?? entry,
            kit,
            stampedSettings(kit, entry),
            base,
          ),
          base,
        );
      switch (action.kind) {
        case "removed":
          if (
            project.readFile(path) === undefined &&
            !project.isSymbolicLink(path)
          ) {
            // The consumer removed it, as a kit that stopped writing it
            // leaves them to: nothing is left to keep or warn of.
            ledger.delete(path);
          } else if (dropped.has(path)) {
            // Never brought to another styling without being asked to.
            refused += 1;
            say(
              `kept ${display} (copied in the '${dropped.get(path)}' styling, which ${kit.name} ${kit.version} no longer has; update does not move a copy to another styling: ${entry.layer !== undefined ? "remove it and run add <component> again" : `copy it again with \`${commandName} add ${(entry.components ?? [entry.component]).join(" ")}\``})`,
              true,
            );
          } else if (stylesheetFate(entry)?.moved === false) {
            say(
              `warning: kept ${display} (${kit.name} ${kit.version} no longer writes it: ${entry.component} has no styles any more, so the file can be removed)`,
              true,
            );
          } else if (stylesheetFate(entry)?.moved === true) {
            const into = project.display(stylesheetFate(entry).component);
            const disk = project.readFile(path);
            if (disk !== undefined && hashOf(disk) !== entry.hash) {
              // The consumer's edits would stop applying with no word.
              conflicted += 1;
              say(
                `conflict ${display} (edited; ${kit.name} ${kit.version} moved the component's styles into ${into}, so ${display} is no longer read and your edits there no longer apply: carry them into ${into}, then remove ${display})`,
                true,
              );
            } else {
              say(
                `warning: kept ${display} (${kit.name} ${kit.version} moved the component's styles into ${into}, so ${display} is no longer read; remove it)`,
                true,
              );
            }
          } else {
            say(
              `warning: kept ${display} (${kit.name} ${kit.version} no longer writes it)`,
              true,
            );
          }
          break;
        case "missing":
          say(
            `warning: ${display} is missing; copy it again with \`${commandName} add\``,
            true,
          );
          break;
        case "unchanged":
          // The same content, now at the installed versions and source.
          record(ledger.base(entry.hash) ?? action.theirs);
          break;
        case "symbolic-link":
          conflicted += 1;
          say(
            `skipped ${display} (a symbolic link; update writes only regular files, so replace the link with the file it points to and run update again)`,
            true,
          );
          break;
        case "replace":
          project.writeFile(path, inLineEndingsOf(action.theirs, action.disk));
          record(action.theirs);
          say(`updated ${display}`);
          break;
        case "matches":
          record(action.theirs);
          say(`updated ${display} (already matches the kit)`);
          break;
        case "no-base":
        case "binary":
          conflicted += 1;
          say(
            `conflict ${display} (${action.kind === "binary" ? "an edited binary file" : "edited, and its stored base is missing"}; kept yours; ${takeTheKitsVersion(kit, action.entry, commandName)})`,
            true,
          );
          break;
        case "resolved":
          record(action.theirs);
          say(`resolved ${display}`);
          break;
        case "unresolved":
          conflicted += 1;
          say(
            `conflict ${display} (still holds conflict markers; resolve them and run update again, or ${takeTheKitsVersion(kit, action.entry, commandName)})`,
            true,
          );
          break;
        case "foreign-markers":
          conflicted += 1;
          say(
            `conflict ${display} (holds conflict markers update did not write; resolve them, or ${takeTheKitsVersion(kit, action.entry, commandName)})`,
            true,
          );
          break;
        case "merge":
          project.writeFile(path, inLineEndingsOf(action.merged, action.disk));
          if (action.conflicts > 0) {
            // The old entry stays until the consumer resolves the markers
            // and runs update again; it notes the kit version being merged.
            conflicted += 1;
            ledger.storeBase(hashOf(action.theirs), action.theirs);
            ledger.set(
              path,
              { ...entry, merging: hashOf(action.theirs) },
              // Its own base, if it is still stored; never another under
              // its hash.
              ledger.base(entry.hash),
            );
            say(
              `conflict ${display} (${action.conflicts} conflict${action.conflicts === 1 ? "" : "s"} marked in the file; resolve ${action.conflicts === 1 ? "it" : "them"} and run update again, or ${takeTheKitsVersion(kit, action.entry, commandName)})`,
              true,
            );
          } else {
            record(action.theirs);
            say(`merged ${display}`);
          }
          break;
      }
    }
    for (const { file, settings } of additions) {
      const display = project.display(file.path);
      const disk = project.readFile(file.path);
      if (disk === undefined && project.isSymbolicLink(file.path)) {
        say(
          `warning: skipped ${display} (a symbolic link to nothing; update writes only regular files)`,
          true,
        );
        continue;
      }
      if (disk !== undefined && !sameContent(disk, file.content)) {
        say(
          `warning: kept ${display} (already present, and not what the kit writes there)`,
          true,
        );
        continue;
      }
      if (disk === undefined) project.writeFile(file.path, file.content);
      ledger.set(
        file.path,
        entryFor(file, kit, settings, file.content),
        file.content,
      );
      say(`${disk === undefined ? "added" : "kept"} ${display}`);
    }
  } finally {
    ledger.save();
  }

  for (const line of lines)
    (line.error ? console.error : console.log)(line.text);
  for (const warning of warnings) console.error(`warning: ${warning}`);
  if (skippedShared > 0) {
    console.log(
      `Left ${skippedShared} shared file${skippedShared === 1 ? "" : "s"} as ${skippedShared === 1 ? "it is" : "they are"}: \`${commandName} update\` without names updates shared modules too.`,
    );
  }
  if (differingParts.length > 0) {
    const one = differingParts.length === 1;
    console.log(
      `Left ${differingParts.join(", ")} as ${one ? "it is" : "they are"}, though the kit would write ${one ? "it" : "them"} differently now: \`${commandName} update ${differingParts.join(" ")}\` brings ${one ? "it" : "them"} in.`,
    );
  }
  if (conflicted > 0 || refused > 0) {
    process.exitCode = 1;
  } else if (
    !actions.some((action) =>
      ["replace", "matches", "merge", "resolved"].includes(action.kind),
    )
  ) {
    console.log(
      `Every copy${requests.length > 0 ? ` of ${requests.join(", ")}` : ""} is up to date with ${kit.name} ${kit.version}.`,
    );
  }
}

/**
 * How a consumer takes the kit's version of a copy `update` could not
 * merge: `--force` replaces a component's files by name, every file of its
 * copy, the one that conflicted and the others, so the line says so; a shared
 * file belongs to no component, so it is copied again. The command names the
 * target and the styling the copy was made in whenever the kit has more
 * than one, since `add` otherwise copies for the ones the settings name and
 * would write a new copy beside this one.
 */
function takeTheKitsVersion(kit, entry, commandName) {
  if (entry.layer !== undefined) {
    return "remove it and run add <component> again to take the kit's";
  }
  const owners = entry.components ?? [entry.component];
  const target = entry.settings?.target;
  const styling = kit.stylingOf(entry);
  const options = [
    ...((kit.manifest.targets ?? []).length > 1 && target !== undefined
      ? [`--target ${target}`]
      : []),
    ...(kit.stylings.length > 1 && kit.stylings.includes(styling)
      ? [`--styling ${styling}`]
      : []),
  ];
  const commands = owners.map(
    (owner) =>
      `\`${[commandName, "add", owner, "--force", ...options].join(" ")}\``,
  );
  // A helper several copies use is replaced by naming any one of them,
  // with every file of that one's copy.
  return owners.length === 1
    ? `take the kit's version of every file of the ${owners[0]} copy, this one and any other you edited, with ${commands[0]}`
    : `take the kit's version with ${commands.join(" or ")}: each replaces this file and every file of the copy it names, any you edited included`;
}
