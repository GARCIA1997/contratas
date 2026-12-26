"use client";

import * as React from "react";

import { useAriaCampo } from "@/components/formularios/campo";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    const aria = useAriaCampo();
    return (
      <input
        type={type}
        {...aria}
        className={cn(
          "flex h-11 w-full appearance-none rounded-2xl border border-input/70 aria-[invalid=true]:border-destructive aria-[invalid=true]:bg-destructive/5 bg-secondary/50 px-4 py-2 text-base ring-offset-background transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:border-primary/40 focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
