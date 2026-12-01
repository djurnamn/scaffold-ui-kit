import { defineTemplate } from "@js-template-engine/types";

// The slot falls back to a placeholder when nothing is projected. Its look is
// Tailwind utilities and there is no style block: Tailwind's build generates
// the CSS from the classes. Each `naming` key names a part of the card, and
// the article, with no element above it, is the card itself; the names take
// effect when the kit also configures a naming convention such as BEM and are
// ignored otherwise.
export default defineTemplate({
  type: "component",
  name: "Card",
  description: "A card with a titled header; its content fills the body.",
  props: {
    title: {
      type: "string",
      default: "Card title",
      description: "The heading text.",
    },
  },
  children: [
    {
      type: "element",
      tag: "article",
      extensions: {
        tailwind: { classes: ["rounded-lg", "border", "border-gray-200"] },
      },
      children: [
        {
          type: "element",
          tag: "header",
          naming: { part: "header" },
          extensions: {
            tailwind: { classes: ["border-b", "border-gray-200", "p-4"] },
          },
          children: [
            {
              type: "element",
              tag: "h2",
              naming: { part: "title" },
              extensions: {
                tailwind: { classes: ["m-0", "text-lg"] },
              },
              children: [{ type: "text", expression: "title" }],
            },
          ],
        },
        {
          type: "element",
          tag: "div",
          naming: { part: "body" },
          extensions: {
            tailwind: { classes: ["p-4"] },
          },
          children: [
            {
              type: "slot",
              fallback: [{ type: "text", content: "No content yet." }],
            },
          ],
        },
      ],
    },
  ],
});
