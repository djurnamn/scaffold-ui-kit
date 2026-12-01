// A component the utility styling leaves out (`stylings.utility.exclude`):
// the preview lists it, and says so in its place while that styling shows.
export default {
  type: "component",
  name: "Notice",
  children: [
    {
      type: "element",
      tag: "p",
      naming: { component: "notice" },
      extensions: { tailwind: { classes: ["p-4"] } },
      children: [{ type: "slot" }],
    },
  ],
};
