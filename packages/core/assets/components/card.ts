import { defineTemplate } from "@js-template-engine/types";

// The slot falls back to a placeholder when nothing is projected. Each part's
// rules are a style object on its own node. Each `naming` key names a part of
// the card, and the article, with no element above it, is the card itself; a
// naming convention such as BEM writes the names as classes. The Tailwind
// override block takes effect when the kit configures that styling extension.
// Both are ignored otherwise. The literal classes are what a kit without BEM
// renders; under BEM the names are written as the same classes, and the
// duplicates are dropped.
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
      attributes: {
        class: ["card"],
        style: { border: "1px solid #e0e0e0", borderRadius: "8px" },
      },
      extensions: {
        tailwind: { classes: ["rounded-lg", "border"] },
      },
      children: [
        {
          type: "element",
          tag: "header",
          attributes: {
            class: ["card__header"],
            style: { padding: "1rem", borderBottom: "1px solid #e0e0e0" },
          },
          naming: { part: "header" },
          children: [
            {
              type: "element",
              tag: "h2",
              attributes: {
                class: ["card__title"],
                style: { margin: 0, fontSize: "1.125rem" },
              },
              naming: { part: "title" },
              children: [{ type: "text", expression: "title" }],
            },
          ],
        },
        {
          type: "element",
          tag: "div",
          attributes: {
            class: ["card__body"],
            style: { padding: "1rem" },
          },
          naming: { part: "body" },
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
