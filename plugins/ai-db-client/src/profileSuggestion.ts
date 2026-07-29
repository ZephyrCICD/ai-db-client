import { Capability, DbProfile, DbType } from "./types.js";

function redact(value: string): string {
  return value
    .replace(/(password|passwd|pwd|token|secret)\s*[:=]\s*([^&\s,;]+)/gi, "$1=<redacted>")
    .replace(/(authorization\s*:\s*bearer)\s+([^\s,;]+)/gi, "$1 <redacted>")
    .replace(/:\/\/([^:\s/@]+):([^@\s]+)@/g, "://$1:<redacted>@");
}

function detectType(text: string): DbType | undefined {
  const lower = text.toLowerCase();
  if (lower.includes("postgresql://") || lower.includes("postgres://") || lower.includes("postgres")) return "postgres";
  if (lower.includes("mysql://") || lower.includes("mysql")) return "mysql";
  if (lower.includes("tdengine") || lower.includes("taos")) return "tdengine";
  return undefined;
}

function detectPort(text: string, type?: DbType): number | undefined {
  const explicit = text.match(/\b(?:port|p)\s*[:=]\s*(\d{2,5})\b/i)?.[1];
  if (explicit) return Number(explicit);
  if (type === "postgres") return 5432;
  if (type === "mysql") return 3306;
  if (type === "tdengine") return 6030;
  return undefined;
}

export function suggestProfile(input: {
  text: string;
  preferredName?: string;
  projectPath?: string;
  role?: string;
}): Record<string, unknown> {
  const type = detectType(input.text);
  const host = input.text.match(/\b(?:host|hostname|h)\s*[:=]\s*([^\s,;]+)/i)?.[1];
  const database = input.text.match(/\b(?:database|dbname|db|d)\s*[:=]\s*([^\s,;]+)/i)?.[1];
  const schema = input.text.match(/\b(?:schema|search_path)\s*[:=]\s*([^\s,;]+)/i)?.[1];
  const user = input.text.match(/\b(?:user|username|u)\s*[:=]\s*([^\s,;]+)/i)?.[1];
  const port = detectPort(input.text, type);
  const name =
    input.preferredName ??
    [input.projectPath?.split("/").filter(Boolean).pop(), input.role, type, database]
      .filter(Boolean)
      .join("_")
      .replace(/[^a-zA-Z0-9_]+/g, "_")
      .toLowerCase();

  return {
    summary: "Review this suggestion with the user before writing it to profiles.yaml.",
    redactedSource: redact(input.text),
    profileName: name || "new_database_profile",
    projectRouteSuggestion: input.projectPath
      ? {
          match: input.projectPath,
          role: input.role,
          profile: name || "new_database_profile",
          database,
          schema,
        }
      : undefined,
    profile: {
      type,
      host,
      port,
      database,
      schema,
      user,
      passwordEnv: type ? `${name || "DB"}_PASSWORD`.toUpperCase() : undefined,
      capability: "read_only",
      defaultLimit: 100,
      maxRows: 5000,
      maxAffectedRows: 1000,
      description: "Suggested from conversation context. Confirm before use.",
    },
  };
}

export function suggestProfileVariant(
  baseProfile: DbProfile,
  input: {
    preferredName?: string;
    database?: string;
    schema?: string;
    capability?: Capability;
    projectPath?: string;
    role?: string;
  },
): Record<string, unknown> {
  const capability = input.capability ?? baseProfile.capability;
  if (baseProfile.capability === "prod_guarded" && capability !== "prod_guarded") {
    throw new Error("A prod_guarded profile cannot be cloned into a writable profile.");
  }

  const name = input.preferredName ?? [
    baseProfile.name,
    input.database,
    input.schema,
    capability,
  ].filter(Boolean).join("_").replace(/[^a-zA-Z0-9_]+/g, "_").toLowerCase();
  const warnings = [
    "Review this suggestion and require explicit user confirmation before writing local profile configuration.",
  ];
  if (typeof baseProfile.ssl === "object") {
    warnings.push("Copy non-boolean SSL settings from the base profile manually; they are omitted to avoid exposing credential material.");
  }
  if (capability !== baseProfile.capability) {
    warnings.push(`Capability changes from ${baseProfile.capability} to ${capability}.`);
  }

  const profile = {
    type: baseProfile.type,
    host: baseProfile.host,
    port: baseProfile.port,
    database: input.database ?? baseProfile.database,
    schema: input.schema ?? baseProfile.schema,
    user: baseProfile.user,
    passwordEnv: baseProfile.passwordEnv,
    urlEnv: baseProfile.urlEnv,
    ssl: typeof baseProfile.ssl === "boolean" ? baseProfile.ssl : undefined,
    extensions: baseProfile.extensions,
    defaultLimit: baseProfile.defaultLimit,
    maxRows: baseProfile.maxRows,
    maxAffectedRows: baseProfile.maxAffectedRows,
    capability,
    tags: baseProfile.tags,
    description: `Suggested variant of ${baseProfile.name}. Confirm before use.`,
  };

  return {
    summary: "This is a redacted profile variant suggestion; it has not changed local configuration.",
    baseProfile: baseProfile.name,
    profileName: name,
    profile,
    projectRouteSuggestion: input.projectPath
      ? {
          match: input.projectPath,
          role: input.role,
          profile: name,
          database: profile.database,
          schema: profile.schema,
        }
      : undefined,
    warnings,
  };
}
