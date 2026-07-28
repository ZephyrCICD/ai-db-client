import assert from "node:assert/strict";
import test from "node:test";
import { suggestProfile } from "../profileSuggestion.js";

test("redacts common credential forms from profile suggestions", () => {
  const suggestion = suggestProfile({
    text: [
      "postgresql://app:url-secret@db.example.test:5432/app",
      "host=db.example.test password: plain-secret",
      "token=token-secret Authorization: Bearer bearer-secret",
    ].join(" "),
    preferredName: "app_read",
  });

  const serialized = JSON.stringify(suggestion);
  assert.doesNotMatch(serialized, /url-secret|plain-secret|token-secret|bearer-secret/);
  assert.match(serialized, /<redacted>/);
});

test("includes the logical role in a project route suggestion", () => {
  const suggestion = suggestProfile({
    text: "mysql host=db.example.test database=ship user=app",
    projectPath: "/workspace/sango",
    role: "journal",
  }) as {
    profileName: string;
    projectRouteSuggestion: { match: string; role: string; profile: string };
  };

  assert.match(suggestion.profileName, /journal_mysql_ship/);
  assert.deepEqual(suggestion.projectRouteSuggestion, {
    match: "/workspace/sango",
    role: "journal",
    profile: suggestion.profileName,
    database: "ship",
    schema: undefined,
  });
});
