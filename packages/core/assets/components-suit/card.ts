import { defineTemplate } from "@js-template-engine/types";

// The slot falls back to a placeholder when nothing is projected. Each `naming`
// key names a part of the card, and the article, with no element above it, is
// the card itself, which SUIT CSS writes as `Card`, `Card-header`, `Card-title`
// and `Card-body`. Each part's rules are a style object on its own node, the
// rule of the class it is named with.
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
        style: { border: "1px solid #e0e0e0", borderRadius: "8px" },
      },
      children: [
        {
          type: "element",
          tag: "header",
          naming: { part: "header" },
          attributes: {
            style: { padding: "1rem", borderBottom: "1px solid #e0e0e0" },
          },
          children: [
            {
              type: "element",
              tag: "h2",
              naming: { part: "title" },
              attributes: { style: { margin: 0, fontSize: "1.125rem" } },
              children: [{ type: "text", expression: "title" }],
            },
          ],
        },
        {
          type: "element",
          tag: "div",
          naming: { part: "body" },
          attributes: { style: { padding: "1rem" } },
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
