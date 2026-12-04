import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { oneOf } from "../src/template/index.js";

describe("oneOf - one declaration per condition, each exclusive of the others", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  afterAll(() => warn.mockRestore());

  it("states each member against the ones that beat it, and none against all", () => {
    expect(
      oneOf(["--radius-inherit", "--rounded"], {
        none: { borderRadius: "a" },
        "--radius-inherit": { borderRadius: "b" },
        "--rounded": { borderRadius: "c" },
      }),
    ).toEqual({
      "&:where(:not(#{&}--radius-inherit, #{&}--rounded))": {
        borderRadius: "a",
      },
      "&--radius-inherit:where(:not(#{&}--rounded))": { borderRadius: "b" },
      "&--rounded": { borderRadius: "c" },
    });
  });

  it("keeps the order of the axis as the precedence, whatever order the cases come in", () => {
    const keys = Object.keys(
      oneOf(["--compact", "--icon-only"], {
        "--icon-only": { padding: "0" },
        none: { padding: "1" },
        "--compact": { padding: "2" },
      }),
    );
    expect(keys).toEqual([
      "&:where(:not(#{&}--compact, #{&}--icon-only))",
      "&--compact:where(:not(#{&}--icon-only))",
      "&--icon-only",
    ]);
  });

  it("takes any selector suffix as a member", () => {
    expect(
      oneOf([":empty", "[open]"], {
        none: { display: "inline-flex" },
        ":empty": { display: "none" },
        "[open]": { display: "block" },
      }),
    ).toEqual({
      "&:where(:not(&:empty, &[open]))": { display: "inline-flex" },
      "&:empty:where(:not(&[open]))": { display: "none" },
      "&[open]": { display: "block" },
    });
  });

  it("reaches an element of the block as the member's child, so a nested copy of the block keeps its own", () => {
    expect(
      oneOf(["--floating"], {
        none: { gap: "0.5rem", "&__label": { lineHeight: "1" } },
        "--floating": { "&__label": { margin: "0" } },
      }),
    ).toEqual({
      "&:where(:not(#{&}--floating))": { gap: "0.5rem" },
      "&:where(:not(#{&}--floating)) > &__label": { lineHeight: "1" },
      "&--floating > &__label": { margin: "0" },
    });
  });

  it("states a deeper element as a path from the child", () => {
    expect(
      oneOf(["--vertical"], {
        "--vertical": { "&__handle > &__grip": { rotate: "90deg" } },
      }),
    ).toEqual({ "&--vertical > &__handle > &__grip": { rotate: "90deg" } });
  });

  it('reaches an element as a descendant through a key that starts with "& "', () => {
    expect(
      oneOf(["--wide"], {
        none: { "& &__search": { display: "none" } },
        "--wide": {
          "& &__search-toggle > &__search-icon--open": { display: "block" },
        },
      }),
    ).toEqual({
      "&:where(:not(#{&}--wide)) &__search": { display: "none" },
      "&--wide &__search-toggle > &__search-icon--open": { display: "block" },
    });
  });

  it("appends a pseudo-element or pseudo-class to the case's selector", () => {
    expect(
      oneOf(["--marked"], {
        none: { "&::before": { content: "none" } },
        "--marked": { "&:hover::before": { content: '"*"' } },
      }),
    ).toEqual({
      "&:where(:not(#{&}--marked))::before": { content: "none" },
      "&--marked:hover::before": { content: '"*"' },
    });
  });

  it("joins each selector of a list on its own, leaving commas inside parentheses alone", () => {
    expect(
      oneOf(["--quiet"], {
        "--quiet": {
          "&__title, &__subtitle": { opacity: "0.6" },
          "&:is(:hover, :focus-visible)": { opacity: "1" },
        },
      }),
    ).toEqual({
      "&--quiet > &__title, &--quiet > &__subtitle": { opacity: "0.6" },
      "&--quiet:is(:hover, :focus-visible)": { opacity: "1" },
    });
  });

  it("emits only the cases given", () => {
    expect(oneOf(["--a", "--b"], { "--a": { x: 1 } })).toEqual({
      "&--a:where(:not(#{&}--b))": { x: 1 },
    });
  });

  it("refuses a case that is not on the axis", () => {
    expect(() => oneOf(["--a"], { "--b": {} })).toThrow(
      '"--b" is not on the axis',
    );
  });
});

describe("oneOf - bare names are modifiers, written as naming tokens", () => {
  it("writes a bare-name member as a modifier token, guarded by tokens", () => {
    expect(
      oneOf(["boxed", "dense"], {
        none: { padding: "0" },
        boxed: { padding: "1rem 2rem" },
        dense: { padding: "0 1rem" },
      }),
    ).toEqual({
      "&:where(:not(&:--modifier(boxed), &:--modifier(dense)))": {
        padding: "0",
      },
      "&:--modifier(boxed):where(:not(&:--modifier(dense)))": {
        padding: "1rem 2rem",
      },
      "&:--modifier(dense)": { padding: "0 1rem" },
    });
  });

  it("keeps a selector member a selector, beside modifiers", () => {
    expect(
      oneOf(["dense", "[hidden]", ":has(:--part(description))", ":checked"], {
        none: { gap: "1" },
        dense: { gap: "2" },
        "[hidden]": { display: "none" },
        ":has(:--part(description))": { gap: "3" },
        ":checked": { gap: "4" },
      }),
    ).toEqual({
      "&:where(:not(&:--modifier(dense), &[hidden], &:has(:--part(description)), &:checked))":
        { gap: "1" },
      "&:--modifier(dense):where(:not(&[hidden], &:has(:--part(description)), &:checked))":
        { gap: "2" },
      "&[hidden]:where(:not(&:has(:--part(description)), &:checked))": {
        display: "none",
      },
      "&:has(:--part(description)):where(:not(&:checked))": { gap: "3" },
      "&:checked": { gap: "4" },
    });
  });

  it("writes an element key as a part token, joined as the member's child", () => {
    expect(
      oneOf(["quiet"], {
        none: { "&__title, &__subtitle": { opacity: "1" } },
        quiet: {
          "&__handle > &__grip": { rotate: "90deg" },
          "& &__search-icon--open": { display: "block" },
          ":--part(label)": { margin: "0" },
          "&::before": { content: "none" },
        },
      }),
    ).toEqual({
      "&:where(:not(&:--modifier(quiet))) > :--part(title), &:where(:not(&:--modifier(quiet))) > :--part(subtitle)":
        { opacity: "1" },
      "&:--modifier(quiet) > :--part(handle) > :--part(grip)": {
        rotate: "90deg",
      },
      "&:--modifier(quiet) :--part(search-icon):--modifier(open)": {
        display: "block",
      },
      "&:--modifier(quiet) > :--part(label)": { margin: "0" },
      "&:--modifier(quiet)::before": { content: "none" },
    });
  });

  it("takes a bare key-value name ('size_large') as a modifier", () => {
    expect(
      oneOf(["size_large"], {
        size_large: { a: "1", "&__title--size_large": { b: "1" } },
      }),
    ).toEqual({
      "&:--modifier(size_large) > :--part(title):--modifier(size_large)": {
        b: "1",
      },
      "&:--modifier(size_large)": { a: "1" },
    });
  });

  it("writes no Sass", () => {
    const keys = Object.keys(
      oneOf(["compact", ":empty", "icon-only"], {
        none: { "&__label": { x: 1 } },
        compact: { x: 2, "& &__icon": { x: 3 } },
        ":empty": { x: 4 },
        "icon-only": { x: 5 },
      }),
    ).join("\n");
    expect(keys).not.toContain("#{");
    expect(keys).not.toContain("&--");
    expect(keys).not.toContain("&__");
  });
});

describe("oneOf - the '--x' member form", () => {
  beforeAll(() => vi.resetModules());

  it("writes as before and warns once that it is removed in 3.0.0", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { oneOf: freshOneOf } = await import("../src/template/one-of.js");
    expect(
      freshOneOf(["--dense"], {
        none: { "&__title": { x: 1 } },
        "--dense": { x: 2 },
      }),
    ).toEqual({
      "&:where(:not(#{&}--dense)) > &__title": { x: 1 },
      "&--dense": { x: 2 },
    });
    freshOneOf(["--boxed"], { "--boxed": { x: 3 } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toBe(
      "oneOf: the member form '--dense' is deprecated and will be removed in 3.0.0; pass 'dense'.",
    );
    warn.mockRestore();
  });

  it("takes a key-value modifier ('--size_large') as the '--x' form", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    const { oneOf: freshOneOf } = await import("../src/template/one-of.js");
    expect(
      freshOneOf(["--size_large", "dense"], {
        none: { a: "1" },
        "--size_large": { a: "2", "&__title": { b: "1" } },
        dense: { a: "3" },
      }),
    ).toEqual({
      "&:where(:not(#{&}--size_large, &:--modifier(dense)))": { a: "1" },
      "&--size_large:where(:not(&:--modifier(dense))) > &__title": { b: "1" },
      "&--size_large:where(:not(&:--modifier(dense)))": { a: "2" },
      "&:--modifier(dense)": { a: "3" },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toBe(
      "oneOf: the member form '--size_large' is deprecated and will be removed in 3.0.0; pass 'size_large'.",
    );
    warn.mockRestore();
  });

  it("writes a bare-name member beside it as a modifier token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { oneOf: freshOneOf } = await import("../src/template/one-of.js");
    expect(
      freshOneOf(["--boxed", "dense"], {
        "--boxed": { x: 1 },
        dense: { x: 2 },
      }),
    ).toEqual({
      "&--boxed:where(:not(&:--modifier(dense)))": { x: 1 },
      "&:--modifier(dense)": { x: 2 },
    });
    warn.mockRestore();
  });
});
