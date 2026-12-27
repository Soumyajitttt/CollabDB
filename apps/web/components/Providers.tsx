"use client";

import { SessionProvider } from "next-auth/react";
import { OfflineShell } from "./OfflineShell";

export function Providers({ children }: { children: React.ReactNode }) {
  return <SessionProvider><OfflineShell />{children}</SessionProvider>;
}
