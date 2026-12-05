"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const isDark = mounted && resolvedTheme === "dark";
  const label = mounted
    ? isDark
      ? "Helles Erscheinungsbild aktivieren"
      : "Dunkles Erscheinungsbild aktivieren"
    : "Erscheinungsbild wechseln";

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <Button
      aria-label={label}
      className="text-muted-foreground"
      disabled={!mounted}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      size="icon"
      title={label}
      variant="ghost"
    >
      {isDark ? <Sun aria-hidden="true" className="size-4" /> : <Moon aria-hidden="true" className="size-4" />}
    </Button>
  );
}