// The cascade layers a stylesheet declares, in the order they take, read
// for the check's warning about Tailwind's preflight: whether a theme
// stylesheet states Tailwind's `base` layer ahead of the kit's layers.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** How many `@import`s deep a stylesheet is followed. */
const IMPORT_DEPTH = 8;

/** The layers `@import "tailwindcss"` declares, in Tailwind's order: its
 *  index stylesheet states them in one statement ahead of its imports. */
const TAILWIND_LAYERS = ["theme", "base", "components", "utilities"];

/** The specifiers that import Tailwind's index stylesheet. */
const TAILWIND_INDEX = new Set(["tailwindcss", "tailwindcss/index.css"]);

/** The prefix of a layer nested in an anonymous one, whose name no
 *  statement outside it can reach, so it takes no place among the named. */
const ANONYMOUS = "\u0000";

/** Where a stylesheet is read from, and the layer it is read into. */
interface Reading {
  path: string;
  /** The layer the stylesheet's own layers nest in: the one an
   *  `@import ... layer(name)` names, or none. */
  prefix: string;
  depth: number;
}

/** What one walk over a stylesheet and its imports collects. */
interface Walk {
  /** The layers, by full name, in the order they take. */
  declared: string[];
  /** The stylesheets read, each with the layer it was read into. */
  visited: Set<string>;
  kitRoot: string;
}

/** A layer's full name: `name` nested in `parent`. */
function nested(parent: string, name: string): string {
  if (parent.startsWith(ANONYMOUS)) return ANONYMOUS;
  return parent === "" ? name : `${parent}.${name}`;
}

/** Declares a layer where it is first named, its parents ahead of it: a
 *  statement naming `mk.theme` declares `mk` there too. */
function declare(walk: Walk, name: string): void {
  if (name === "" || name.startsWith(ANONYMOUS)) return;
  const segments = name.split(".");
  for (let length = 1; length <= segments.length; length++) {
    const layer = segments.slice(0, length).join(".");
    if (!walk.declared.includes(layer)) walk.declared.push(layer);
  }
}

/** The index just past the string that opens at `start`. */
function skipString(code: string, start: number): number {
  const quote = code[start];
  let index = start + 1;
  while (index < code.length && code[index] !== quote) {
    if (code[index] === "\\") index++;
    index++;
  }
  return index + 1;
}

/** The index just past the comment that opens at `start`. */
function skipComment(code: string, start: number): number {
  const end = code.indexOf("*/", start + 2);
  return end === -1 ? code.length : end + 2;
}

/** An at-rule's prelude, from `start` to the `;` or `{` that ends it, read
 *  past strings, comments and parentheses. */
function readPrelude(
  code: string,
  start: number,
): { prelude: string; end: number; terminator: string } {
  let index = start;
  let parentheses = 0;
  let prelude = "";
  while (index < code.length) {
    const character = code[index];
    if (character === "/" && code[index + 1] === "*") {
      index = skipComment(code, index);
      prelude += " ";
      continue;
    }
    if (character === '"' || character === "'") {
      const end = skipString(code, index);
      prelude += code.slice(index, end);
      index = end;
      continue;
    }
    if (character === "(") parentheses++;
    if (character === ")") parentheses = Math.max(0, parentheses - 1);
    if (parentheses === 0 && (character === ";" || character === "{"))
      return { prelude, end: index + 1, terminator: character };
    if (parentheses === 0 && character === "}")
      return { prelude, end: index, terminator: "}" };
    prelude += character;
    index++;
  }
  return { prelude, end: index, terminator: "" };
}

/** What an `@import` prelude names: the stylesheet, and the layer it
 *  imports it into, `''` for an anonymous one. Conditions (`supports()`, a
 *  media query) are taken to hold. */
function parseImport(
  prelude: string,
): { specifier: string; layer?: string } | undefined {
  const match =
    /^\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)|"([^"]*)"|'([^']*)')\s*([\s\S]*)$/.exec(
      prelude,
    );
  if (!match) return undefined;
  const specifier =
    match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "";
  const layer = /^layer(?:\(\s*([^)]*?)\s*\))?(?![\w-])/.exec(match[6]);
  return layer ? { specifier, layer: layer[1] ?? "" } : { specifier };
}

/** The kit's stylesheet an import names, when it is one: a `./` or `../`
 *  path from the importing stylesheet, or a bare path (`order.css`) that
 *  names a file of the kit from there. */
function importedStylesheet(
  specifier: string,
  from: string,
  kitRoot: string,
): string | undefined {
  if (specifier === "" || /^[a-z][a-z0-9+.-]*:/i.test(specifier))
    return undefined;
  if (specifier.startsWith("./") || specifier.startsWith("../"))
    return resolve(dirname(from), specifier);
  if (specifier.startsWith("/") || specifier.startsWith("~")) return undefined;
  const candidate = resolve(dirname(from), specifier);
  const fromKit = relative(kitRoot, candidate);
  const inKit =
    fromKit !== "" && !fromKit.startsWith("..") && !isAbsolute(fromKit);
  try {
    return inKit && existsSync(candidate) && statSync(candidate).isFile()
      ? candidate
      : undefined;
  } catch {
    return undefined;
  }
}

/** Reads one stylesheet's layers into the walk, following its imports. */
function readStylesheet(walk: Walk, reading: Reading): void {
  const key = `${reading.path}\n${reading.prefix}`;
  if (walk.visited.has(key) || reading.depth > IMPORT_DEPTH) return;
  walk.visited.add(key);
  let code: string;
  try {
    code = readFileSync(reading.path, "utf8");
  } catch {
    return;
  }
  // The layer each open block is, `undefined` for a block that is none.
  const blocks: (string | undefined)[] = [];
  const current = (): string => {
    for (let level = blocks.length - 1; level >= 0; level--) {
      const block = blocks[level];
      if (block !== undefined) return block;
    }
    return reading.prefix;
  };
  // An `@import` after a rule or a block is ignored, as browsers ignore it.
  let importsAllowed = true;
  let index = 0;
  while (index < code.length) {
    const character = code[index];
    if (character === "/" && code[index + 1] === "*") {
      index = skipComment(code, index);
      continue;
    }
    if (character === '"' || character === "'") {
      index = skipString(code, index);
      continue;
    }
    if (character === "{") {
      blocks.push(undefined);
      importsAllowed = false;
      index++;
      continue;
    }
    if (character === "}") {
      blocks.pop();
      index++;
      continue;
    }
    if (character !== "@") {
      index++;
      continue;
    }
    const keyword = /^@([\w-]+)/.exec(code.slice(index, index + 64));
    if (!keyword) {
      index++;
      continue;
    }
    const name = keyword[1].toLowerCase();
    const { prelude, end, terminator } = readPrelude(
      code,
      index + keyword[0].length,
    );
    index = end;
    if (name === "layer") {
      if (terminator === "{") {
        const layer = prelude.trim();
        const full = layer === "" ? ANONYMOUS : nested(current(), layer);
        declare(walk, full);
        blocks.push(full);
        importsAllowed = false;
      } else {
        for (const layer of prelude.split(",").map((each) => each.trim()))
          if (layer !== "") declare(walk, nested(current(), layer));
      }
      continue;
    }
    if (terminator === "{") {
      blocks.push(undefined);
      importsAllowed = false;
      continue;
    }
    if (name !== "import" || !importsAllowed || blocks.length > 0) continue;
    const imported = parseImport(prelude);
    if (imported === undefined) continue;
    let prefix = reading.prefix;
    if (imported.layer !== undefined) {
      prefix =
        imported.layer === ""
          ? ANONYMOUS
          : nested(reading.prefix, imported.layer);
      declare(walk, prefix);
    }
    if (TAILWIND_INDEX.has(imported.specifier)) {
      for (const layer of TAILWIND_LAYERS) declare(walk, nested(prefix, layer));
      continue;
    }
    const path = importedStylesheet(
      imported.specifier,
      reading.path,
      walk.kitRoot,
    );
    if (path !== undefined)
      readStylesheet(walk, { path, prefix, depth: reading.depth + 1 });
  }
}

/**
 * The cascade layers a stylesheet declares, in the order they take: each
 * layer where an `@layer` statement or block, or an `@import ... layer()`,
 * first names it, a nested layer by its full name (`mk.theme`) and after
 * its parent, which it declares too. Read in source order through the
 * stylesheets it imports from the kit (`./x.css`, `url(./x.css)`, or a
 * bare `x.css` that names a kit file), each nested in the layer its import
 * names. `@import "tailwindcss"` declares Tailwind's layers in place
 * (`theme`, `base`, `components`, `utilities`); another package's
 * stylesheet is not read. Comments and strings declare nothing.
 *
 * @param path - The stylesheet's absolute path.
 * @param kitRoot - The kit's root, which a bare import must name a file in.
 * @returns The layers, by full name, in cascade order; none for a
 *   stylesheet that cannot be read.
 * @example
 * ```ts
 * // @layer mk, theme, base; @import "./kit.css"; (kit.css: @layer mk.theme;)
 * declaredLayers('/kit/preview/theme.css', '/kit');
 * // ['mk', 'theme', 'base', 'mk.theme']
 * ```
 */
export function declaredLayers(path: string, kitRoot: string): string[] {
  const walk: Walk = { declared: [], visited: new Set(), kitRoot };
  readStylesheet(walk, { path, prefix: "", depth: 0 });
  return walk.declared;
}

/**
 * Whether declared layers put Tailwind's `base` ahead of a kit's layers: a
 * layer sits where its top-level layer does, so a kit layer `mk.theme`
 * follows `base` when `mk` does, whichever statement names `mk.theme`. At
 * least one of the kit's layers must be declared, and every one declared
 * must follow `base`.
 *
 * @param declared - The layers, as {@link declaredLayers} returns them.
 * @param kitLayers - The kit's layers, by full name.
 * @returns Whether `base` comes first.
 * @example
 * ```ts
 * baseAheadOf(['theme', 'base', 'mk', 'mk.theme'], ['mk.theme']); // true
 * baseAheadOf(['mk', 'theme', 'base', 'mk.theme'], ['mk.theme']); // false
 * ```
 */
export function baseAheadOf(
  declared: readonly string[],
  kitLayers: readonly string[],
): boolean {
  const topLevel = declared.filter((layer) => !layer.includes("."));
  const base = topLevel.indexOf("base");
  if (base === -1) return false;
  const tops = kitLayers.map((layer) => layer.split(".")[0]);
  const named = tops.filter((top) => topLevel.includes(top));
  return named.length > 0 && named.every((top) => topLevel.indexOf(top) > base);
}
