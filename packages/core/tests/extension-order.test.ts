import { describe, expect, it } from "vitest";

import type { KitConfiguration, TargetName } from "../src/configuration";
import { buildExtensions } from "../src/extensions";

const STYLINGS = [[], ["bem"], ["tailwind", "bem"], ["suit", "tailwind"]];
const TARGETS: TargetName[] = ["html", "react", "vue", "svelte"];
const LANGUAGES = [undefined, "css", "scss", "less", "vanilla-extract"];
const CLASS_SCOPES = [undefined, "global", "module"];

const LANGUAGE_KEYS: Record<string, string> = {
  scss: "sass",
  less: "less",
  "vanilla-extract": "vanilla-extract",
};

/**
 * The order a build's extensions were listed in before they were sorted by
 * kind, written out by hand: the styling extensions as configured, the
 * target, the stylesheet language, the class scope, and the Sass extension
 * as a source where the language is not Sass. The html target takes no
 * extension that brings a class scope.
 */
function expectedKeys(
  styling: string[],
  target: TargetName,
  language: string | undefined,
  classScope: string | undefined,
): string[] {
  const bringsScope = target !== "html";
  return [
    ...styling,
    ...(target === "html" ? [] : [target]),
    ...(language === undefined ||
    language === "css" ||
    (language === "vanilla-extract" && !bringsScope)
      ? []
      : [LANGUAGE_KEYS[language]]),
    ...(classScope === "module" && bringsScope ? ["css-modules"] : []),
    ...(language === "scss" ? [] : ["sass"]),
  ];
}

describe("buildExtensions", () => {
  const cases = STYLINGS.flatMap((styling) =>
    TARGETS.flatMap((target) =>
      LANGUAGES.flatMap((language) =>
        CLASS_SCOPES.map((classScope) => ({
          styling,
          target,
          language,
          classScope,
        })),
      ),
    ),
  );

  it(`lists the extensions of ${cases.length} configurations in the order of their kinds`, () => {
    for (const { styling, target, language, classScope } of cases) {
      const configuration = {
        styling,
        stylingLanguage: language,
        stylingClassScope: classScope,
      } as unknown as KitConfiguration;
      expect(
        buildExtensions(target, configuration).map(({ key }) => key),
        JSON.stringify({ styling, target, language, classScope }),
      ).toEqual(expectedKeys(styling, target, language, classScope));
    }
  });
});
