/**
 * Linking a copied component to its stylesheet, in the form and at the
 * place the build puts the link: an `import` statement closing the leading
 * imports on react and svelte, a `<style src>` block closing a Vue SFC, a
 * `<link>` closing the run of links that opens an html page. The
 * stylesheets a component links ahead of its own - the kit's base
 * stylesheet, the sheets of the components it depends on - take the same
 * form, just before its own link.
 */
import { extname, posix } from "node:path";

const misplacedLinkWarning =
  "links its stylesheet somewhere the build does not put the link; left as it is";

/**
 * A component's text with the link the build wrote to its stylesheet
 * removed, and a link to `specifier` put in its place when one is given.
 *
 * @param {string} content - The component's text as built.
 * @param {string} extension - The component file's extension.
 * @param {string | undefined} builtSpecifier - The specifier the build
 *   links the stylesheet by (`./Button.css`), or undefined when the
 *   component has no stylesheet.
 * @param {string | undefined} specifier - What the copy links instead, or
 *   undefined for no link.
 * A kit whose components read their classes from the stylesheet they link
 * (a CSS Modules kit) records the link's form in its manifest
 * (`classScopeLink`): the binding a script imports the classes as, the
 * attribute a style block takes. A component linked in that form is linked
 * again in it. A kit whose stylesheets are script modules (vanilla-extract)
 * records a binding and no style block attribute, and a Vue component of
 * such a kit links its stylesheet with an import in its script setup block.
 *
 * @param {ClassScopeLink} [scopeLink] - The manifest's `classScopeLink`.
 * @param {{ scoped: boolean }} [form] - The form of the link to add to a
 *   component with none: the `form` an earlier call returned when it
 *   removed the built link.
 * @returns {{ content: string, warning?: string, form?: { scoped: boolean } }}
 *   The warning says the file links its stylesheet somewhere the build does
 *   not put the link; such a file is returned as it is. `form` says whether
 *   the built link that was removed or replaced was in the scope's form.
 */
export function relinkStylesheet(
  content,
  extension,
  builtSpecifier,
  specifier,
  scopeLink,
  form,
) {
  const inScript = linksInScript(scopeLink);
  if (builtSpecifier === undefined) {
    return specifier === undefined
      ? { content }
      : link(
          content,
          extension,
          specifier,
          true,
          form?.scoped === true ? scopeLink : undefined,
          inScript,
        );
  }
  const scoped = isScopedLink(content, extension, builtSpecifier, scopeLink);
  const linkForm = scoped ? scopeLink : undefined;
  const unlinked = link(
    content,
    extension,
    builtSpecifier,
    false,
    linkForm,
    inScript,
  );
  if (unlinked.warning !== undefined || specifier === undefined) {
    return { ...unlinked, form: { scoped } };
  }
  return {
    ...link(unlinked.content, extension, specifier, true, linkForm, inScript),
    form: { scoped },
  };
}

/**
 * Whether a kit's stylesheets are script modules, which every scripted
 * target links with an import: its class scope's link names a binding and
 * no style block attribute.
 *
 * @param {ClassScopeLink} [scopeLink]
 * @returns {boolean}
 */
function linksInScript(scopeLink) {
  return (
    scopeLink?.binding !== undefined &&
    scopeLink.styleBlockAttribute === undefined
  );
}

/**
 * The specifier a component links a stylesheet at `path` by: the path
 * itself, or for a stylesheet that is a TypeScript module (`Button.css.ts`)
 * the path without the `.ts`, as a bundler resolves it.
 *
 * @param {string} specifier - The relative specifier of the file.
 * @returns {string} `./Button.css` for `./Button.css.ts`.
 */
export function moduleStylesheetSpecifier(specifier) {
  return specifier.endsWith(".css.ts") ? specifier.slice(0, -3) : specifier;
}

/**
 * @typedef {object} ClassScopeLink
 * @property {{ form: 'default' | 'namespace', name: string }} [binding] -
 *   The binding a script imports the stylesheet's classes as.
 * @property {string} [styleBlockAttribute] - The attribute a style block
 *   linking the stylesheet takes.
 */

/**
 * The statement a script links a stylesheet with: for its side effect, or
 * as the binding a class scope's link names.
 *
 * @param {string} specifier
 * @param {ClassScopeLink} [scopeLink]
 * @returns {string}
 */
function importStatement(specifier, scopeLink) {
  const binding = scopeLink?.binding;
  if (binding === undefined) return `import '${specifier}';`;
  return binding.form === "namespace"
    ? `import * as ${binding.name} from '${specifier}';`
    : `import ${binding.name} from '${specifier}';`;
}

/** The style block a Vue SFC links a stylesheet with. */
function styleBlock(specifier, scopeLink) {
  const attribute = scopeLink?.styleBlockAttribute;
  return `<style${attribute === undefined ? "" : ` ${attribute}`} src="${specifier}"></style>`;
}

/**
 * Whether a component links its stylesheet in the form the kit's class
 * scope names, rather than for its side effect (a component none of whose
 * classes the stylesheet defines).
 *
 * @param {string} content - The component's text as built.
 * @param {string} extension - The component file's extension.
 * @param {string} builtSpecifier - The specifier the build links the
 *   stylesheet by.
 * @param {ClassScopeLink} [scopeLink]
 * @returns {boolean}
 */
function isScopedLink(content, extension, builtSpecifier, scopeLink) {
  if (scopeLink === undefined) return false;
  if (extension === ".vue" && !linksInScript(scopeLink)) {
    return (
      scopeLink.styleBlockAttribute !== undefined &&
      content.includes(styleBlock(builtSpecifier, scopeLink))
    );
  }
  return (
    scopeLink.binding !== undefined &&
    content.split("\n").includes(importStatement(builtSpecifier, scopeLink))
  );
}

function link(content, extension, specifier, linked, scopeLink, inScript) {
  const statement = importStatement(specifier, scopeLink);
  switch (extension) {
    case ".tsx":
    case ".ts":
      return linkAfterDirectives(content, statement, linked);
    case ".svelte":
      return linkInScriptBlock(content, statement, linked, SVELTE_SCRIPT);
    case ".vue":
      if (inScript === true) {
        return linkInScriptBlock(content, statement, linked, VUE_SCRIPT);
      }
      return linkAtEnd(
        content,
        `\n\n${styleBlock(specifier, scopeLink)}\n`,
        linked,
      );
    case ".html":
      return linkHtmlPage(content, specifier, linked);
    default:
      return { content };
  }
}

/**
 * Links or unlinks a stylesheet in a React module, past the directives that
 * open it: a client module's `'use client';` is the file's first statement,
 * ahead of the imports the link closes, with or without a blank line after
 * it. A file of another shape - a directive further down, CRLF line endings
 * - is left as it is, with the misplaced-link warning.
 */
function linkAfterDirectives(content, link, linked) {
  const prologue =
    /^(?:(['"])use [a-z]+\1;?[ \t]*\n)+\n?/.exec(content)?.[0] ?? "";
  const body = content.slice(prologue.length);
  if (
    content.includes("\r\n") ||
    /^[ \t]*(['"])use [a-z]+\1;?[ \t]*$/m.test(body)
  ) {
    return { content, warning: misplacedLinkWarning };
  }
  const result = linkInSections(body, link, linked);
  return { ...result, content: `${prologue}${result.content}` };
}

/**
 * Links or unlinks a stylesheet in text made of blank-line-separated
 * sections whose first may be the imports: the link is the last import, or
 * the only section's content when there are no other imports.
 */
function linkInSections(body, link, linked) {
  const separator = body.indexOf("\n\n");
  const end = separator === -1 ? body.length : separator;
  const first = body.slice(0, end);
  const inPlace = first === link || first.endsWith(`\n${link}`);
  if (!inPlace) {
    if (body.split("\n").includes(link)) {
      return { content: body, warning: misplacedLinkWarning };
    }
    if (!linked) {
      return { content: body };
    }
    if (first.startsWith("import")) {
      return { content: `${first}\n${link}${body.slice(end)}` };
    }
    return { content: body === "" ? link : `${link}\n\n${body}` };
  }
  if (linked) {
    return { content: body };
  }
  if (first === link) {
    return { content: body.slice(Math.min(end + 2, body.length)) };
  }
  return { content: `${first.slice(0, -link.length - 1)}${body.slice(end)}` };
}

/** The opening of the script block a Svelte component's imports sit in. */
const SVELTE_SCRIPT = '<script lang="ts">\n';

/** The opening of the script block a Vue component's imports sit in. */
const VUE_SCRIPT = '<script setup lang="ts">\n';

/**
 * Links or unlinks a stylesheet in a Svelte component's `<script>` block or
 * a Vue component's `<script setup>` block, creating the block for a link
 * when there is none and dropping it when the link was all it held.
 */
function linkInScriptBlock(content, link, linked, open) {
  const close = "\n</script>";
  const start = content.indexOf(open);
  if (start === -1) {
    if (!linked) {
      return { content };
    }
    const options = "<svelte:options runes={true} />\n\n";
    const at = content.startsWith(options) ? options.length : 0;
    return {
      content: `${content.slice(0, at)}${open}${link}${close}\n\n${content.slice(at)}`,
    };
  }
  const bodyStart = start + open.length;
  const bodyEnd = content.indexOf(close, bodyStart);
  const result = linkInSections(
    content.slice(bodyStart, bodyEnd),
    link,
    linked,
  );
  if (result.content === "") {
    const blockEnd = bodyEnd + close.length;
    const after = content.startsWith("\n\n", blockEnd)
      ? blockEnd + 2
      : blockEnd;
    return { content: `${content.slice(0, start)}${content.slice(after)}` };
  }
  return {
    ...result,
    content: `${content.slice(0, bodyStart)}${result.content}${content.slice(bodyEnd)}`,
  };
}

/**
 * Links or unlinks a stylesheet whose link closes the file - a Vue SFC's
 * `<style src>` block - given as the exact text the build adds there.
 */
function linkAtEnd(content, linkText, linked) {
  if (content.endsWith(linkText)) {
    return {
      content: linked ? content : `${content.slice(0, -linkText.length)}\n`,
    };
  }
  if (content.includes(linkText.trim())) {
    return { content, warning: misplacedLinkWarning };
  }
  return {
    content: linked ? `${content.replace(/\n$/, "")}${linkText}` : content,
  };
}

/**
 * The run of `<link>` elements opening an html page, followed by a blank
 * line, and the page after it.
 *
 * @param {string} content - The page.
 * @returns {{ hrefs: string[], body: string }}
 */
function leadingLinks(content) {
  const run = /^((?:<link rel="stylesheet" href="[^"]*">\n)+)\n/.exec(content);
  if (run === null) return { hrefs: [], body: content };
  return {
    hrefs: run[1]
      .trimEnd()
      .split("\n")
      .map((line) => /href="([^"]*)"/.exec(line)[1]),
    body: content.slice(run[0].length),
  };
}

/** An html page opened by a run of links, or the page alone for none. */
function withLeadingLinks(hrefs, body) {
  return hrefs.length === 0
    ? body
    : `${hrefs.map((href) => `<link rel="stylesheet" href="${href}">`).join("\n")}\n\n${body}`;
}

/**
 * Whether a link's file is a page's own stylesheet by name, wherever it
 * points - a kit may link its pages to a compiled copy, which the consumer
 * does not get.
 */
function isOwnLink(linkHref, href) {
  const name = posix.basename(href);
  const base = name.slice(0, name.length - extname(name).length);
  return (
    linkHref !== undefined &&
    [".css", ".scss"].includes(extname(linkHref)) &&
    posix.basename(linkHref, extname(linkHref)) === base
  );
}

/**
 * Links or unlinks an html page's stylesheet. The page's own link closes
 * the run of `<link>` elements opening it, after the stylesheets it links
 * ahead of its own.
 */
function linkHtmlPage(content, href, linked) {
  const { hrefs, body } = leadingLinks(content);
  const ownLink = isOwnLink(hrefs.at(-1), href);
  const others = ownLink ? hrefs.slice(0, -1) : hrefs;
  if (!ownLink && content.includes(`<link rel="stylesheet" href="${href}">`)) {
    return { content, warning: misplacedLinkWarning };
  }
  return {
    content: withLeadingLinks(linked ? [...others, href] : others, body),
  };
}

/**
 * A component's text with the links the build wrote ahead of its own
 * stylesheet's removed: on a scripted target each named import statement or
 * `<style src>` block, and on an html page every link of the opening run
 * but its own.
 *
 * @param {string} content - The component's text as built.
 * @param {string} extension - The component file's extension.
 * @param {string[]} builtSpecifiers - The specifiers the build links them
 *   by, on a scripted target.
 * @param {string | undefined} ownSpecifier - The page's own stylesheet, by
 *   any path, on the html target.
 * @param {ClassScopeLink} [scopeLink] - The manifest's `classScopeLink`.
 * @returns {string}
 */
export function unlinkPrecedingStylesheets(
  content,
  extension,
  builtSpecifiers,
  ownSpecifier,
  scopeLink,
) {
  if (extension === ".html") {
    const { hrefs, body } = leadingLinks(content);
    const own =
      ownSpecifier !== undefined && isOwnLink(hrefs.at(-1), ownSpecifier)
        ? [hrefs.at(-1)]
        : [];
    return withLeadingLinks(own, body);
  }
  let result = content;
  for (const specifier of builtSpecifiers) {
    if (extension === ".vue" && !linksInScript(scopeLink)) {
      result = result.replace(`\n\n${styleBlock(specifier)}`, "");
      continue;
    }
    const lines = result.split("\n");
    const at = lines.indexOf(importStatement(specifier));
    if (at !== -1) {
      lines.splice(at, 1);
      result = lines.join("\n");
    }
  }
  return result;
}

/**
 * A component's text with links to the stylesheets it links ahead of its
 * own, in order: closing its imports, as `<style src>` blocks ahead of a
 * Vue SFC's own style block, or ahead of an html page's own link in the
 * run of links opening it. On a scripted target it is called before the
 * component's own link is added, which then closes them; on an html page
 * after it.
 *
 * @param {string} content - The component's text.
 * @param {string} extension - The component file's extension.
 * @param {string[]} specifiers - What the copy links, in cascade order.
 * @param {ClassScopeLink} [scopeLink] - The manifest's `classScopeLink`.
 * @param {string | undefined} [ownSpecifier] - On an html page, its own
 *   stylesheet's link, which stays last.
 * @returns {string}
 */
export function linkPrecedingStylesheets(
  content,
  extension,
  specifiers,
  scopeLink,
  ownSpecifier,
) {
  if (specifiers.length === 0) return content;
  if (extension === ".html") {
    const { hrefs, body } = leadingLinks(content);
    const ownLink =
      ownSpecifier !== undefined && isOwnLink(hrefs.at(-1), ownSpecifier);
    const others = ownLink ? hrefs.slice(0, -1) : hrefs;
    return withLeadingLinks(
      [...others, ...specifiers, ...(ownLink ? [hrefs.at(-1)] : [])],
      body,
    );
  }
  let result = content;
  for (const specifier of specifiers) {
    if (extension === ".vue" && !linksInScript(scopeLink)) {
      result = withStyleBlockAhead(result, styleBlock(specifier));
      continue;
    }
    result = link(
      result,
      extension,
      specifier,
      true,
      undefined,
      linksInScript(scopeLink),
    ).content;
  }
  return result;
}

/**
 * A Vue SFC with a style block added ahead of the style block of its own
 * styles that closes it, or at its end when none does.
 */
function withStyleBlockAhead(content, block) {
  const at = content.lastIndexOf("\n\n<style");
  const closing = at === -1 ? "" : content.slice(at + 2);
  const ownStyles =
    closing.endsWith("</style>\n") &&
    !/^<style\b[^>]*\bsrc=/.test(closing) &&
    closing.indexOf("<style", 1) === -1;
  if (ownStyles) {
    return `${content.slice(0, at)}\n\n${block}\n\n${closing}`;
  }
  return `${content.replace(/\n$/, "")}\n\n${block}\n`;
}
