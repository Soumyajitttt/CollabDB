import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: { id: string; authAt?: number; name?: string | null; email?: string | null };
  }
  interface User {
    id: string;
  }
}
declare module "next-auth/jwt" {
  interface JWT {
    uid?: string;
    authAt?: number;
  }
}
