import type { Template } from "@js-template-engine/types";

/**
 * What each component's stylesheets depend on, by component name: the
 * components its html page renders as references, and the ones its
 * template's `stylesheetDependencies` names.
 */
export interface StylesheetGraph {
  /** The kit components each component renders, in the order first met. */
  composed: ReadonlyMap<string, readonly string[]>;
  /** The components each component's `stylesheetDependencies` names. */
  declared: ReadonlyMap<string, readonly string[]>;
}

/**
 * The kit components a template renders on the html target: every element
 * whose tag, or html tag override, is a component's name (the first segment
 * of a member tag such as `Select.Root`), in the order first met. An
 * override another target's block holds is not the html page's.
 *
 * @param template - The template.
 * @param components - The kit's component names.
 * @returns The names, each once, never the template's own.
 */
export function composedComponentsOf(
  template: Template,
  components: ReadonlySet<string>,
): string[] {
  const found: string[] = [];
  const own =
    !Array.isArray(template) && template.type === "component"
      ? template.name
      : undefined;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== "object" || value === null) {
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.tag === "string") {
      const name = record.tag.split(".")[0];
      if (components.has(name) && name !== own && !found.includes(name)) {
        found.push(name);
      }
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === "extensions" && typeof child === "object" && child !== null) {
        // Only the html target's own block renders on its page.
        visit((child as Record<string, unknown>).html);
        continue;
      }
      visit(child);
    }
  };
  visit(template);
  return found;
}

/**
 * Builds the {@link StylesheetGraph} of a kit's templates.
 *
 * @param templates - Each component's template, by component name.
 * @returns The graph.
 */
export function stylesheetGraphOf(
  templates: ReadonlyMap<string, Template>,
): StylesheetGraph {
  const components = new Set(templates.keys());
  const composed = new Map<string, string[]>();
  const declared = new Map<string, string[]>();
  for (const [name, template] of templates) {
    composed.set(name, composedComponentsOf(template, components));
    if (!Array.isArray(template) && template.type === "component") {
      declared.set(name, [...(template.stylesheetDependencies ?? [])]);
    }
  }
  return { composed, declared };
}

/**
 * The components whose stylesheets a component links ahead of its own, in
 * cascade order, each after what it depends on: on the html target the
 * components it renders and their own, transitively, then the ones it
 * declares and theirs; on a scripted target, whose composed components
 * import their own sheets, the declared ones alone. A component without a
 * stylesheet of its own is left out, though what it depends on is not. A
 * cycle is followed once.
 *
 * @param name - The component.
 * @param graph - The kit's {@link StylesheetGraph}.
 * @param options - Whether composed components are followed, and which
 *   components have a stylesheet.
 * @returns The component names, never the component's own.
 */
export function stylesheetDependenciesOf(
  name: string,
  graph: StylesheetGraph,
  options: {
    followComposed: boolean;
    hasStylesheet: (component: string) => boolean;
  },
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (component: string): void => {
    if (seen.has(component)) {
      return;
    }
    seen.add(component);
    if (options.followComposed) {
      for (const composed of graph.composed.get(component) ?? []) {
        visit(composed);
      }
    }
    for (const declared of graph.declared.get(component) ?? []) {
      visit(declared);
    }
    if (component !== name && options.hasStylesheet(component)) {
      ordered.push(component);
    }
  };
  visit(name);
  return ordered;
}

/**
 * Orders components so each comes after the ones it renders and the ones it
 * declares stylesheet dependencies on - the order a page links them in -
 * with alphabetical order deciding whatever that leaves open. A cycle is
 * broken at its alphabetically first member.
 *
 * @param names - The components to order.
 * @param graph - The kit's {@link StylesheetGraph}.
 * @returns The names in that order.
 */
export function cascadeOrderOf(
  names: readonly string[],
  graph: StylesheetGraph,
): string[] {
  const remaining = new Set(names);
  const dependenciesOf = (name: string): string[] =>
    [
      ...(graph.composed.get(name) ?? []),
      ...(graph.declared.get(name) ?? []),
    ].filter((dependency) => dependency !== name);
  const ordered: string[] = [];
  const placed = new Set<string>();
  // Whether a component waits for a dependency not yet placed, followed
  // through components outside the list, which are never placed.
  const waits = (name: string): boolean => {
    const seen = new Set<string>([name]);
    const pending = [...dependenciesOf(name)];
    while (pending.length > 0) {
      const dependency = pending.pop()!;
      if (seen.has(dependency)) continue;
      seen.add(dependency);
      if (remaining.has(dependency)) return true;
      if (!placed.has(dependency)) pending.push(...dependenciesOf(dependency));
    }
    return false;
  };
  while (remaining.size > 0) {
    const sorted = [...remaining].sort();
    const next = sorted.find((name) => !waits(name)) ?? sorted[0];
    remaining.delete(next);
    placed.add(next);
    ordered.push(next);
  }
  return ordered;
}
