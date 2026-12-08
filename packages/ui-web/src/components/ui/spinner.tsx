import { SpinnerArc } from "@cadre/ui-web/jiggicons";
import { cn } from "@cadre/ui-web/lib/utils";
import type { JiggiconProps } from "jiggicons-react";

function Spinner({ className, ...props }: JiggiconProps) {
  return (
    <SpinnerArc
      data-slot="spinner"
      role="status"
      title="Loading"
      animate="none"
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
