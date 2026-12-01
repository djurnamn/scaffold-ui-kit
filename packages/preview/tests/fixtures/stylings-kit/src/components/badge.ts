// A component both stylings of the kit build.
export default {
  type: "component",
  name: "Badge",
  children: [
    {
      type: "element",
      tag: "span",
      naming: { component: "badge" },
      extensions: { tailwind: { classes: ["p-4"] } },
      children: [{ type: "slot" }],
    },
  ],
};
