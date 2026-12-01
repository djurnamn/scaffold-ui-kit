// The styling switch in the charcell shell, on the development server, for a
// kit delivered in two stylings (`stylings-kit/`): the top bar offers the
// stylings as an option of the kit's group; picking one loads that styling's
// components and stylesheets in every pane, the html pane's among them, and
// the code follows, with the address keeping the choice; the editor's story
// is regenerated in the styling shown; a component the styling leaves out
// stays listed, its panes saying so in the words the kit's build does. Run
// with `pnpm test:e2e:stylings`.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  openEditor,
  openHost,
  paneBody,
  pick,
  SCRIPTED_TARGETS,
  showView,
} from "./support/host";

/** The html pane's mount element, where the story's markup shows. */
const htmlMount = (page: Page) =>
  page.frameLocator('iframe[title="html"]').locator("#app");

/** The styling option's select, in the top bar. */
const stylingSelect = (page: Page) =>
  page.getByRole("combobox", { name: "styling" });

/** The line the kit's build prints for what the utility styling leaves out. */
const LEFT_OUT =
  "the 'utility' styling leaves out Notice, as stylings.utility.exclude says";

test.describe("The styling switch", () => {
  test("loads the styling picked in every pane, the html and the code, and the address keeps it", async ({
    page,
  }) => {
    await openHost(page, "/?component=components-swatch");
    // The semantic styling: a block class, styled by the component's stylesheet.
    for (const target of SCRIPTED_TARGETS) {
      const swatch = paneBody(page, target).locator("#app > div");
      await expect(swatch).toHaveAttribute("class", "swatch");
      await expect(swatch).toHaveCSS("padding-top", "16px");
    }
    await expect(htmlMount(page).locator(".swatch")).toHaveCSS(
      "padding-top",
      "16px",
      { timeout: 30_000 },
    );
    await showView(page, "code");
    await expect(page.locator('[data-preview-code="react"] pre')).toContainText(
      "from 'stylings-kit/semantic/react'",
    );

    await pick(stylingSelect(page), "utility");
    await expect(page).toHaveURL(/[?&]option\.styling=utility(&|$)/);
    // The utility styling: the utility class, styled by that styling's own theme.
    for (const target of SCRIPTED_TARGETS) {
      const swatch = paneBody(page, target).locator("#app > div");
      await expect(swatch).toHaveClass(/(^| )p-4( |$)/, { timeout: 60_000 });
      await expect(swatch).toHaveCSS("padding-top", "8px");
      await expect(
        page
          .frameLocator(`iframe[title="${target}"]`)
          .locator('link[id$="-theme-css"]'),
      ).toHaveAttribute(
        "href",
        /stylings\/utility\/themes\/plain\/theme\.css$/,
      );
    }
    await expect(htmlMount(page).locator(".p-4")).toHaveCSS(
      "padding-top",
      "8px",
      { timeout: 30_000 },
    );
    await expect(htmlMount(page).locator(".swatch")).toHaveCount(0);
    await expect(page.locator('[data-preview-code="react"] pre')).toContainText(
      "from 'stylings-kit/utility/react'",
    );
    await expect(page.locator('[data-preview-code="html"] pre')).toContainText(
      'class="p-4 hover:opacity-90"',
      { timeout: 30_000 },
    );

    // A reload opens on the styling the address names.
    await page.reload();
    await expect(paneBody(page, "react").locator("#app > div")).toHaveClass(
      /(^| )p-4( |$)/,
      { timeout: 60_000 },
    );
    await expect(stylingSelect(page)).toContainText("utility");

    // Back on the styling the preview opens on, the address names none.
    await pick(stylingSelect(page), "semantic");
    await expect(page).not.toHaveURL(/option\.styling/);
    for (const target of SCRIPTED_TARGETS) {
      const swatch = paneBody(page, target).locator("#app > div");
      await expect(swatch).toHaveAttribute("class", "swatch", {
        timeout: 60_000,
      });
      await expect(swatch).toHaveCSS("padding-top", "16px");
    }
  });

  test("regenerates the editor's story in the styling shown, the host page staying as it is", async ({
    page,
  }) => {
    await openHost(
      page,
      "/?component=components-swatch&option.styling=utility",
    );
    const swatch = paneBody(page, "react").locator("#app > div");
    await expect(swatch).toHaveClass(/(^| )p-4( |$)/, { timeout: 60_000 });
    // A mark a reload of the host page would lose.
    await page.evaluate(() =>
      Object.assign(window, { stylingsSpecMark: true }),
    );
    const editor = await openEditor(page);
    await editor.getByRole("textbox").first().fill("Edited");
    for (const target of SCRIPTED_TARGETS) {
      const edited = paneBody(page, target).locator("#app > div");
      await expect(edited).toHaveText("Edited", { timeout: 30_000 });
      await expect(edited).toHaveClass(/(^| )p-4( |$)/);
      await expect(edited).toHaveCSS("padding-top", "8px");
    }
    expect(await page.evaluate(() => "stylingsSpecMark" in window)).toBe(true);
    // The other styling regenerates the same content with its own components.
    await pick(stylingSelect(page), "semantic");
    const semantic = paneBody(page, "react").locator("#app > div");
    await expect(semantic).toHaveAttribute("class", "swatch", {
      timeout: 60_000,
    });
    await expect(semantic).toHaveText("Edited", { timeout: 30_000 });
    expect(await page.evaluate(() => "stylingsSpecMark" in window)).toBe(true);
  });

  test("says why a component the styling leaves out has nothing to show", async ({
    page,
  }) => {
    await openHost(page, "/?component=components-notice");
    await expect(paneBody(page, "react").locator(".notice")).toHaveText(
      "Notice",
    );
    await pick(stylingSelect(page), "utility");
    for (const target of SCRIPTED_TARGETS) {
      await expect(
        paneBody(page, target).locator("[data-preview-unavailable]"),
      ).toHaveText(LEFT_OUT, {
        timeout: 60_000,
      });
      await expect(paneBody(page, target).locator(".notice")).toHaveCount(0);
    }
    await expect(
      htmlMount(page).locator("[data-preview-html-unavailable]"),
    ).toHaveText(LEFT_OUT);
    await showView(page, "code");
    await expect(page.locator('[data-preview-code="react"]')).toContainText(
      LEFT_OUT,
    );
    // The story stays listed, marked as one the styling leaves out, and
    // another one of the same styling renders.
    const marked = page.getByRole("treeitem", {
      name: "Notice (not in utility)",
      exact: true,
    });
    await expect(marked).toBeVisible();
    await expect(marked).toHaveAttribute("title", LEFT_OUT);
    await page.getByRole("treeitem", { name: "Swatch", exact: true }).click();
    await expect(paneBody(page, "react").locator("#app > div")).toHaveClass(
      /(^| )p-4( |$)/,
      { timeout: 60_000 },
    );
    await expect(
      paneBody(page, "react").locator("[data-preview-unavailable]"),
    ).toHaveCount(0);
    // The styling that has the component shows it again.
    await marked.click();
    await expect(
      paneBody(page, "react").locator("[data-preview-unavailable]"),
    ).toHaveText(LEFT_OUT);
    await pick(stylingSelect(page), "semantic");
    await expect(
      page.getByRole("treeitem", { name: "Notice", exact: true }),
    ).toBeVisible();
    await expect(paneBody(page, "react").locator(".notice")).toHaveText(
      "Notice",
      { timeout: 60_000 },
    );
  });

  test("flattens a styling's nested styles in the static build, for browsers without CSS nesting", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    execFileSync(
      process.execPath,
      [resolve(here, "support/stylings-static.mjs")],
      { stdio: "pipe" },
    );
    const assets = resolve(here, ".kit-stylings-static/.preview-static/assets");
    const styles = readdirSync(assets)
      .filter((file) => file.endsWith(".css") && !file.startsWith("host-"))
      .map((file) => readFileSync(join(assets, file), "utf8"))
      .join("\n");
    // The hover rule the semantic styling nests is there, as a rule of its own.
    expect(styles).toMatch(/\.swatch:hover\s*\{/);
    expect(styles).not.toContain("&");
  });
});
