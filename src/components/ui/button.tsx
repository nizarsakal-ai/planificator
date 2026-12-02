import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { SHADOW_BUTTON, SHADOW_RAISED } from "@/components/ui/shadows"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[20px_4px_20px_4px] text-sm font-medium ring-offset-background transition-[color,background-color,box-shadow] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: cn("bg-primary text-primary-foreground hover:bg-primary/90", SHADOW_BUTTON),
        destructive: cn(
          "bg-destructive text-destructive-foreground hover:bg-destructive/90",
          "shadow-[0_2px_4px_rgba(120,20,20,0.18),0_10px_20px_-10px_rgba(220,38,38,0.55)]",
        ),
        outline: cn("border border-pf-primary/15 bg-white hover:bg-pf-primary-soft hover:text-accent-foreground", SHADOW_RAISED),
        secondary: cn("bg-secondary text-secondary-foreground hover:bg-secondary/80", SHADOW_RAISED),
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-[16px_4px_16px_4px] px-3",
        lg: "h-11 rounded-[22px_5px_22px_5px] px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
