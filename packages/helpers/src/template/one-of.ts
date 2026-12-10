/** A nested style object, as a template's `styles` key takes it. */
export type StyleObject = Record<string, unknown>;

/** The style of each member of an axis, keyed by member, and of `none`. */
export interface OneOfCases {
  /** The element carrying no member of the axis. */
  none?: StyleObject | undefined;
  [member: string]: StyleObject | undefined;
}

/**
 * A modifier's name: letters, digits, hyphens and underscores, not starting
 * with a hyphen or an underscore.
 */
const MODIFIER_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * A member written as a BEM suffix (`--dense`), a key-value modifier
 * (`--size_large`) among them.
 */
const SUFFIX_MEMBER = /^--[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** An element of the block written as a BEM suffix, with an optional modifier. */
const SUFFIX_ELEMENT =
  /&__([A-Za-z0-9][A-Za-z0-9_-]*?)(?:--([A-Za-z0-9][A-Za-z0-9_-]*))?(?![A-Za-z0-9_-])/g;

let suffixFormWarned = false;

/**
 * Writes one rule per condition of an axis, so that no two rules overlap.
 *
 * An element's modifiers that set the same properties form an axis: an
 * ordered list, weakest first. `oneOf` takes the axis and one style object
 * per member, plus `none` for the element carrying no member, and returns
 * nested style keys that state each member's condition against the members
 * that beat it. Since the compiled rules never overlap, neither specificity
 * nor source order decides anything.
 *
 * A member is either:
 *
 * - a modifier, named bare (`dense`, `size_large`): letters, digits,
 *   hyphens and underscores. It is written as the naming token
 *   `&:--modifier(dense)`, which the build's naming convention turns into
 *   the modifier's class.
 * - a selector of the element itself: a pseudo-class (`:checked`,
 *   `:has(:--part(description))`) or an attribute (`[hidden]`), appended to
 *   `&` as written.
 *
 * Each guard sits in `:where()`, so every rule keeps its member's own
 * specificity. The keys are plain nested CSS and need no Sass.
 *
 * A key inside a case that starts with `&` comes out as a key of its own,
 * joined to the case's selector, so `&` stays the block:
 *
 * - an element of the block (`&__title`, or the token `:--part(title)`) is
 *   reached as the member's child, `&:--modifier(quiet) > :--part(title)`. A
 *   descendant join would also reach the same element of a copy of the
 *   block nested inside, which has its own members. An element further down
 *   states its path from the child, `'&__handle > &__grip'`.
 * - an element reached as a descendant takes a key that starts with `& `,
 *   `'& &__search'`, which comes out as `&:--modifier(wide) :--part(search)`.
 *   It is for an element of this block that the block passes into a slot of
 *   a component it composes: the element is still the block's own, but a
 *   child path to it would spell out the composed component's markup. It
 *   never reaches an element of another block; style that component through
 *   its own props and modifiers.
 * - a pseudo-element or pseudo-class (`&::before`) is appended to the case's
 *   selector.
 * - a selector list (`&__a, &__b`) is joined one selector at a time; a comma
 *   inside parentheses is not a separator.
 *
 * An element key's `&__name--modifier` is written `:--part(name):--modifier(modifier)`.
 *
 * A member written as a BEM suffix (`'--dense'`, `'--size_large'`) is
 * deprecated and will be removed in 3.0.0; pass `'dense'`. A call with such
 * a member logs a warning once and writes Sass keys as BEM suffixes:
 * `&--dense`, guarded by `#{&}--dense`, with element keys left as written.
 *
 * Use one call per axis per block.
 *
 * @param axis - The members, weakest first.
 * @param cases - The style of each member, and of `none`. A member left out
 *   writes no rule.
 * @returns The style keys, to spread into the block's style object.
 * @throws When a case names a member that is not on the axis.
 *
 * @example
 * ```ts
 * ...oneOf(['boxed', 'dense'], {
 *   none: { padding: '0' },
 *   boxed: { padding: '1rem 2rem' },
 *   dense: { padding: '0 1rem', '&__title': { fontSize: '0.875rem' } },
 * })
 * // '&:where(:not(&:--modifier(boxed), &:--modifier(dense)))': { padding: '0' }
 * // '&:--modifier(boxed):where(:not(&:--modifier(dense)))':      { padding: '1rem 2rem' }
 * // '&:--modifier(dense)':                                        { padding: '0 1rem' }
 * // '&:--modifier(dense) > :--part(title)':                       { fontSize: '0.875rem' }
 * ```
 */
export function oneOf(
  axis: readonly string[],
  cases: OneOfCases,
): Record<string, StyleObject> {
  for (const member of Object.keys(cases)) {
    if (member !== "none" && !axis.includes(member)) {
      throw new Error(
        `oneOf: "${member}" is not on the axis [${axis.join(", ")}]`,
      );
    }
  }

  const suffixMember = axis.find((member) => SUFFIX_MEMBER.test(member));
  const writeTokens = suffixMember === undefined;
  if (suffixMember !== undefined && !suffixFormWarned) {
    suffixFormWarned = true;
    console.warn(
      `oneOf: the member form '${suffixMember}' is deprecated and will be ` +
        `removed in 3.0.0; pass '${suffixMember.slice(2)}'.`,
    );
  }

  const memberSelector = (member: string, inGuard: boolean): string => {
    if (MODIFIER_NAME.test(member)) return `&:--modifier(${member})`;
    return inGuard && !writeTokens ? `#{&}${member}` : `&${member}`;
  };
  const guard = (stronger: readonly string[]): string =>
    stronger.length > 0
      ? `:where(:not(${stronger.map((member) => memberSelector(member, true)).join(", ")}))`
      : "";
  const caseSelector = (member: string): string =>
    memberSelector(member, false);

  const rules: Record<string, StyleObject> = {};
  const place = (selector: string, style: StyleObject) => {
    const own: StyleObject = {};
    for (const [key, value] of Object.entries(style)) {
      const nested = value !== null && typeof value === "object";
      if (nested && (key.startsWith("&") || key.startsWith(":--part("))) {
        rules[joinSelector(selector, key, writeTokens)] = value as StyleObject;
      } else {
        own[key] = value;
      }
    }
    if (Object.keys(own).length > 0) rules[selector] = own;
  };

  if (cases.none) place(`&${guard(axis)}`, cases.none);
  axis.forEach((member, index) => {
    const style = cases[member];
    if (style) {
      place(`${caseSelector(member)}${guard(axis.slice(index + 1))}`, style);
    }
  });
  return rules;
}

/**
 * A nested key joined to its case's selector: an element of the block as the
 * case's child, anything else appended. Each selector of a list is joined on
 * its own. When writing tokens, an element's suffix becomes a part token.
 */
function joinSelector(
  selector: string,
  key: string,
  writeTokens: boolean,
): string {
  return key
    .split(/,\s*(?![^(]*\))/)
    .map((part) => {
      const isElement = part.startsWith("&__") || part.startsWith(":--part(");
      const written = writeTokens ? partTokens(part) : part;
      if (isElement) return `${selector} > ${written}`;
      return `${selector}${written.slice(1)}`;
    })
    .join(", ");
}

/** Writes each `&__name--modifier` of a selector as its naming tokens. */
function partTokens(selector: string): string {
  return selector.replace(
    SUFFIX_ELEMENT,
    (_match, part: string, modifier: string | undefined) =>
      `:--part(${part})${modifier === undefined ? "" : `:--modifier(${modifier})`}`,
  );
}
