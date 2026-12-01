import { fromCva } from '@js-template-engine/extension-tailwind/cva';
import { defineTemplate } from '@js-template-engine/types';

/**
 * The cva configuration of shadcn/ui's badge, as cva takes it: `fromCva`
 * returns the root's utilities and variants, and the `variant` prop.
 */
const badgeVariants = fromCva(
  'inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] transition-[color,box-shadow] overflow-hidden',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90',
        secondary:
          'border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90',
        destructive:
          'border-transparent bg-destructive text-white [a&]:hover:bg-destructive/90 dark:bg-destructive/60',
        outline:
          'text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  }
);

/** A shadcn-style badge: `variant` is a variant of the root, one arm of utilities per value. */
export default defineTemplate({
  type: 'component',
  name: 'Badge',
  description: 'Displays a badge or a component that looks like a badge.',
  imports: [
    "import { consumerClass, withoutClass } from '@scaffold-ui-kit/helpers/runtime';",
  ],
  rest: { tag: 'span' },
  props: { ...badgeVariants.props },
  children: [
    {
      type: 'element',
      tag: 'span',
      attributes: {
        'data-slot': 'badge',
        $spread: { $expression: 'withoutClass(rest)' },
        class: [{ $expression: 'consumerClass(rest)' }],
      },
      naming: {},
      ...badgeVariants.node,
      children: [{ type: 'slot' }],
    },
  ],
});
