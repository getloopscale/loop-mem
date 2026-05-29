import "./globals.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ThemeBootstrap } from "@/components/theme-bootstrap";

export const metadata: Metadata = {
  title: "TheMemory — Chat that remembers",
  description:
    "Professional demo of loopmem wired into a loopscale-sdk agent surface, with @getloopscale/ui primitives.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeBootstrap>{children}</ThemeBootstrap>
      </body>
    </html>
  );
}
