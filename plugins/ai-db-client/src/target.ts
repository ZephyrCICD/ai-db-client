import { ActualTargetIdentity, RequestedTarget, TargetVerification } from "./types.js";

export function requireEnvironmentReference(
  name: string,
  environment: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
  purpose: string,
): string {
  const value = environment[name];
  if (value === undefined || value === "") {
    throw new Error(`Environment variable ${name} configured for ${purpose} is not set.`);
  }
  return value;
}

export function connectionUrlForDatabase(
  rawUrl: string,
  database: string | undefined,
  allowedProtocols: string[],
): string {
  if (!database) return rawUrl;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(
      `Connection URL cannot safely apply database override ${database}. ` +
      "Use a URL-form DSN or a host/port profile for per-call database routing.",
    );
  }

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(
      `Connection URL protocol ${parsed.protocol || "<none>"} cannot safely apply database override ${database}.`,
    );
  }

  parsed.pathname = `/${encodeURIComponent(database)}`;
  return parsed.toString();
}

export function connectionUrlWithPassword(rawUrl: string, password: string | undefined): string {
  if (password === undefined) return rawUrl;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Configured connection URL is invalid; cannot apply password reference.");
  }
  parsed.password = password;
  return parsed.toString();
}

function display(value: string | number | null | undefined): string {
  return value === undefined || value === null || value === "" ? "<none>" : String(value);
}

export function verifyTargetIdentity(
  requested: RequestedTarget,
  actual: ActualTargetIdentity,
): TargetVerification {
  const mismatches: string[] = [];
  if (requested.database && requested.database !== actual.database) {
    mismatches.push(
      `database requested=${display(requested.database)} actual=${display(actual.database)}`,
    );
  }
  if (requested.schema && requested.schema !== actual.schema) {
    mismatches.push(
      `schema requested=${display(requested.schema)} actual=${display(actual.schema)}`,
    );
  }
  if (mismatches.length > 0) {
    throw new Error(
      `Database target mismatch: ${mismatches.join("; ")}. ` +
      "Check the profile URL, project route, and database/schema overrides.",
    );
  }

  return {
    requested: { ...requested },
    actual: { ...actual },
    verified: true,
  };
}
