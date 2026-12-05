import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/server/database";

const baseURL = process.env.BETTER_AUTH_URL;
const secret = process.env.BETTER_AUTH_SECRET;
const isProductionBuild = process.env.NEXT_PHASE === "phase-production-build";

if (!isProductionBuild && (!baseURL || !secret || Buffer.byteLength(secret) < 32 || secret.includes("replace-with-"))) {
  throw new Error("BETTER_AUTH_URL and BETTER_AUTH_SECRET must be configured before starting the application.");
}

const authURL = new URL(baseURL ?? "https://notion-build.invalid");
const secureCookies = authURL.protocol === "https:";
const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(authURL.hostname.replace(/^\[|\]$/g, ""));
const trustedProxies = (process.env.BETTER_AUTH_TRUSTED_PROXIES ?? "")
  .split(",")
  .map((address) => address.trim())
  .filter(Boolean);
const invalidProxy = trustedProxies.find((entry) => {
  const [address, mask, ...extra] = entry.split("/");
  const family = address ? isIP(address) : 0;
  if (!family || extra.length > 0) return true;
  if (mask === undefined) return false;
  if (!/^\d+$/.test(mask)) return true;
  return Number(mask) > (family === 4 ? 32 : 128);
});
const authSecret = secret ?? randomBytes(32).toString("base64");

if (authURL.username || authURL.password || authURL.pathname !== "/" || authURL.search || authURL.hash) {
  throw new Error("BETTER_AUTH_URL must be an origin without credentials, path, query, or fragment.");
}
if (authURL.protocol !== "https:" && !(authURL.protocol === "http:" && isLoopback)) {
  throw new Error("BETTER_AUTH_URL must use HTTPS in production.");
}
if (process.env.NODE_ENV === "production" && !isProductionBuild && trustedProxies.length === 0) {
  throw new Error("BETTER_AUTH_TRUSTED_PROXIES must list the reverse proxy addresses before production startup.");
}
if (process.env.NODE_ENV === "production" && !isProductionBuild && invalidProxy) {
  throw new Error(`BETTER_AUTH_TRUSTED_PROXIES contains an invalid IP/CIDR entry: ${invalidProxy}`);
}

type AuthFactoryOptions = {
  allowSignUp?: boolean;
  databaseClient?: Parameters<typeof prismaAdapter>[0];
  adapterTransaction?: boolean;
};

export function createAuth({
  allowSignUp = false,
  databaseClient = prisma,
  adapterTransaction = true,
}: AuthFactoryOptions = {}) {
  return betterAuth({
    appName: "Notio OSS",
    baseURL: authURL.origin,
    secret: authSecret,
    trustedOrigins: [authURL.origin],
    database: prismaAdapter(databaseClient, {
      provider: "postgresql",
      transaction: adapterTransaction,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !allowSignUp,
      autoSignIn: false,
      minPasswordLength: 10,
      maxPasswordLength: 128,
    },
    disabledPaths: [
      "/request-password-reset",
      "/reset-password",
      "/send-verification-email",
      "/verify-email",
      "/change-email",
    ],
    user: {
      additionalFields: {
        accountStatus: {
          type: ["ACTIVE", "DISABLED"],
          required: true,
          defaultValue: "ACTIVE",
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 3 },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const user = await prisma.user.findFirst({
              where: { id: session.userId, accountStatus: "ACTIVE" },
              select: { id: true },
            });
            return user ? { data: session } : false;
          },
        },
      },
    },
    advanced: {
      cookiePrefix: "notio-oss",
      ipAddress: {
        ipAddressHeaders: ["x-forwarded-for"],
        ...(trustedProxies.length ? { trustedProxies } : {}),
      },
      useSecureCookies: secureCookies,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: secureCookies,
        sameSite: "lax",
        path: "/",
      },
      database: {
        generateId: "uuid",
      },
    },
    telemetry: { enabled: false },
  });
}

export const auth = createAuth();
