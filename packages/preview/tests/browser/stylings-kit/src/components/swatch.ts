// A padded box around a default slot, named and styled both ways: the
// semantic styling gives it a block class and a stylesheet holding the
// padding, the utility styling the utility class alone, which that
// styling's own preview theme styles. Its hover utility becomes a nested rule
// there, which the semantic styling writes in CSS nesting (`stylingNesting`) and
// the preview's static build flattens for browsers without it.
export default {
  type: "component",
  name: "Swatch",
  children: [
    {
      type: "element",
      tag: "div",
      naming: { component: "swatch" },
      extensions: { tailwind: { classes: ["p-4", "hover:opacity-90"] } },
      children: [{ type: "slot" }],
    },
  ],
};
