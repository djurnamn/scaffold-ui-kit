import { fromCva } from '@js-template-engine/extension-tailwind/cva';
import { defineTemplate } from '@js-template-engine/types';

/**
 * The cva configuration of shadcn/ui's button, as cva takes it: `fromCva`
 * returns the root's utilities and variants, and the `variant` and `size`
 * props.
 */
const buttonVariants = fromCva(
  "inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg:not([class*='size-'])]:size-4 shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
        destructive:
          'bg-destructive text-white shadow-xs hover:bg-destructive/90 dark:bg-destructive/60',
        outline:
          'border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input',
        secondary:
          'bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80',
        ghost:
          'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      // The gap is in each size rather than in the base, so no size
      // overrides a utility of the base.
      size: {
        default: 'gap-2 h-9 px-4 py-2 has-[>svg]:px-3',
        sm: 'gap-1.5 h-8 px-3',
        lg: 'gap-2 h-10 px-6',
        icon: 'gap-2 size-9',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

/** A shadcn-style polymorphic button: `variant` and `size` are variants of the root, which renders `as` (a tag or a component). */
export default defineTemplate({
  type: 'component',
  name: 'Button',
  description: 'Displays a button or a component that looks like a button.',
  imports: [
    "import { consumerClass, withoutClass } from '@scaffold-ui-kit/helpers/runtime';",
  ],
  rest: { tag: 'button' },
  props: {
    ...buttonVariants.props,
    as: {
      type: 'any',
      description:
        "The element or component to render, such as `'a'` or a router `Link`; defaults to a button.",
    },
  },
  children: [
    {
      type: 'element',
      tag: {
        $expression: "as ?? 'button'",
        default: 'button',
        componentValued: true,
      },
      attributes: {
        'data-slot': 'button',
        $spread: { $expression: 'withoutClass(rest)' },
        class: [{ $expression: 'consumerClass(rest)' }],
      },
      naming: {},
      ...buttonVariants.node,
      children: [{ type: 'slot' }],
    },
  ],
});
