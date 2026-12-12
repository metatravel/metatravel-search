import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[14px] text-sm font-bold ring-offset-background transition-[transform,filter,background-color,color,box-shadow] duration-200 hover:-translate-y-0.5 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 disabled:translate-y-0 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-grad-marca text-white shadow-relevo-cor hover:brightness-110",
        destructive: "bg-destructive text-destructive-foreground shadow-relevo hover:brightness-110",
        outline: "bg-gradient-to-b from-white to-[hsl(270_50%_97%)] text-marca shadow-relevo hover:text-marca-viva",
        secondary: "bg-secondary text-secondary-foreground shadow-relevo hover:bg-accent",
        ghost: "hover:bg-accent hover:text-marca hover:translate-y-0",
        link: "text-marca-viva underline-offset-4 hover:underline hover:translate-y-0",
        gold: "bg-grad-laranja text-noite shadow-relevo-cor [--sombra-cor:oklch(0.71_0.195_46.6/60%)] hover:brightness-105 font-extrabold",
        hero: "bg-grad-laranja text-noite shadow-relevo-cor [--sombra-cor:oklch(0.71_0.195_46.6/60%)] hover:brightness-105 font-extrabold text-base px-8 py-3",
        navOutline: "bg-white/15 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.34)] hover:bg-white/20",
      },
      size: {
        default: "min-h-[46px] px-5 py-2",
        sm: "min-h-9 rounded-[11px] px-3 text-[13px]",
        lg: "min-h-12 rounded-[14px] px-6 text-base",
        icon: "h-[38px] w-[38px] rounded-xl",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
