"use client";

import { SessionProvider } from "next-auth/react";
import { OfflineShell } from "./OfflineShell";
import { Toaster } from "./Toaster";

export function Providers({ children }: { children: React.ReactNode }) {
  return <SessionProvider><OfflineShell />{children}<Toaster /></SessionProvider>;
}
