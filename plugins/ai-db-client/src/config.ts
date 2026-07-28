import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import YAML from "yaml";
import { DbProfile, ProjectRoute, ResolvedContext } from "./types.js";

export interface ClientConfig {
  profiles: Map<string, DbProfile>;
  projects: ProjectRoute[];
  configDir: string;
  stateDir: string;
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

function projectRouteMatches(projectPath: string, match: string): boolean {
  const expanded = expandHome(match);
  if (!isAbsolute(expanded)) return projectPath.includes(expanded);
  const marker = resolve(expanded);
  return projectPath === marker || projectPath.startsWith(`${marker}${sep}`);
}

function readYamlFile<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined;
  return YAML.parse(readFileSync(path, "utf8")) as T;
}

function loadEnvFile(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [rawKey, ...rest] = trimmed.split("=");
    const key = rawKey.trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = rest.join("=").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function loadProfiles(configDir: string): Map<string, DbProfile> {
  const profileFile = ["profiles.yaml", "profiles.yml", "profiles.json"]
    .map((name) => join(configDir, name))
    .find((path) => existsSync(path));
  const profiles = new Map<string, DbProfile>();
  if (!profileFile) return profiles;

  const raw = readYamlFile<{ profiles?: Record<string, Omit<DbProfile, "name">> }>(profileFile);
  for (const [name, profile] of Object.entries(raw?.profiles ?? {})) {
    profiles.set(name, { name, ...profile });
  }
  return profiles;
}

function loadProjects(configDir: string): ProjectRoute[] {
  const projectFile = ["projects.yaml", "projects.yml", "projects.json"]
    .map((name) => join(configDir, name))
    .find((path) => existsSync(path));
  if (!projectFile) return [];
  const raw = readYamlFile<{ projects?: ProjectRoute[] }>(projectFile);
  return raw?.projects ?? [];
}

export function loadConfig(): ClientConfig {
  const configDir = resolve(
    expandHome(process.env.AI_DB_CLIENT_CONFIG_DIR ?? "~/.config/ai-db-client"),
  );
  const stateDir = resolve(
    expandHome(process.env.AI_DB_CLIENT_STATE_DIR ?? "~/.local/state/ai-db-client"),
  );
  mkdirSync(configDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  loadEnvFile(join(configDir, ".env"));
  return {
    profiles: loadProfiles(configDir),
    projects: loadProjects(configDir),
    configDir,
    stateDir,
  };
}

export function resolveContext(
  config: ClientConfig,
  profileName?: string,
  projectPath?: string,
  database?: string,
  schema?: string,
  role?: string,
): ResolvedContext {
  let selectedProfile = profileName;
  let route: ProjectRoute | undefined;
  let resolutionSource: ResolvedContext["resolutionSource"] | undefined = profileName
    ? "explicit_profile"
    : undefined;
  let matchedProjectPath: string | undefined;

  if (!selectedProfile && projectPath) {
    const normalizedPath = resolve(projectPath);
    const pathMatches = config.projects
      .filter((candidate) => projectRouteMatches(normalizedPath, candidate.match))
      .sort((left, right) => right.match.length - left.match.length);

    const roleMatches = role
      ? pathMatches.filter((candidate) => candidate.role === role)
      : pathMatches.filter((candidate) => candidate.role === undefined);

    if (!role && roleMatches.length === 0 && pathMatches.length > 1) {
      const roles = [...new Set(pathMatches.map((candidate) => candidate.role).filter(Boolean))];
      throw new Error(
        `Multiple database roles match ${normalizedPath}: ${roles.join(", ")}. Provide role or profile.`,
      );
    }

    route = role
      ? roleMatches[0]
      : roleMatches[0] ?? (pathMatches.length === 1 ? pathMatches[0] : undefined);
    if (!route) {
      const roleSuffix = role ? ` for role ${role}` : "";
      throw new Error(
        `No project route matched ${normalizedPath}${roleSuffix}. Provide profile or configure a matching route.`,
      );
    }
    selectedProfile = route?.profile;
    resolutionSource = "project_route";
    matchedProjectPath = normalizedPath;
  }

  if (!selectedProfile && config.profiles.size === 1) {
    selectedProfile = [...config.profiles.keys()][0];
    resolutionSource = "single_profile_fallback";
  }

  if (!selectedProfile) {
    throw new Error("No profile selected. Provide profile or configure a matching project route.");
  }

  const profile = config.profiles.get(selectedProfile);
  if (!profile) {
    throw new Error(`Unknown database profile: ${selectedProfile}`);
  }

  return {
    profile,
    database: database ?? route?.database ?? profile.database,
    schema: schema ?? route?.schema ?? profile.schema,
    route,
    resolutionSource: resolutionSource ?? "explicit_profile",
    matchedProjectPath,
  };
}
