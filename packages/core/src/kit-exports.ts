import type { TargetName } from "./configuration";

/** What decides the `exports` a kit publishes its built components under. */
export interface KitExportsOptions {
  /**
   * The kit's targets. The `html` target has no module to import, so it
   * gets no entry.
   */
  targets: readonly TargetName[];
  /**
   * Whether each component is published linked and unlinked, as under
   * `stylesheetLink: 'both'`: the barrel and `./<target>/<Name>` bring the
   * stylesheet, `./<target>/unlinked` leaves it to the consumer.
   */
  linksBoth: boolean;
  /**
   * Whether each component's compiled stylesheet is exported beside it,
   * `./<target>/<Name>.css`: written into the target's directory, as a
   * kit's that links both ways or whose utilities convert to CSS is.
   */
  stylesheets: boolean;
  /**
   * The styling the components are built for, in a kit delivered in
   * several: each entry is named under the styling and points into its
   * directory, `./<styling>/<target>` and `./dist/<styling>/<target>`.
   */
  styling?: string;
}

/**
 * The `exports` a kit publishes its built components under, the entries a
 * scaffolded kit's `package.json` starts with: one barrel per target with a
 * module to import, and each component module and stylesheet one at a time,
 * so a consumer who copies only part of a component imports the rest.
 *
 * @param options - The targets, how the components link their stylesheets,
 *   and the styling they are built for.
 * @returns The entries, by subpath, in the order a kit writes them.
 * @example
 * ```ts
 * kitExportsOf({ targets: ['react'], linksBoth: false, stylesheets: false });
 * // { './react': './dist/react/index.ts', './react/*': './dist/react/*.tsx' }
 * ```
 */
export function kitExportsOf(
  options: KitExportsOptions,
): Record<string, string> {
  const prefix = options.styling === undefined ? "" : `${options.styling}/`;
  return Object.fromEntries(
    options.targets
      .filter((target) => target !== "html")
      .flatMap((target) => {
        const key = `./${prefix}${target}`;
        const directory = `./dist/${prefix}${target}`;
        // A React module is imported without its extension; an SFC with it.
        const modules =
          target === "react" ? `${directory}/*.tsx` : `${directory}/*`;
        return [
          [key, `${directory}/index.ts`],
          ...(options.linksBoth
            ? [
                [`${key}/unlinked`, `${directory}/unlinked/index.ts`],
                [`${key}/unlinked/*`, modules],
                [`${key}/*`, `${directory}/linked/*.ts`],
              ]
            : [[`${key}/*`, modules]]),
          ...(options.stylesheets
            ? [[`${key}/*.css`, `${directory}/*.css`]]
            : []),
        ];
      }),
  );
}
