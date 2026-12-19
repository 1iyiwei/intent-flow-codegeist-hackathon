import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Smoke checks on what the app declares. They guard the promises in the requirements: no outside
// network access, no external model, no separate backend, and a manifest Forge will accept.

const manifest = parse(readFileSync(resolve('manifest.yml'), 'utf8')) as {
  modules: Record<string, Array<Record<string, any>>>;
  permissions?: { scopes?: string[]; external?: unknown };
  resources: Array<{ key: string; path: string }>;
  remotes?: unknown;
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') || path.endsWith('.tsx') ? [path] : [];
  });
}

describe('manifest', () => {
  it('declares no external network access, no Forge LLM module and no Forge Remote', () => {
    expect(manifest.permissions?.external).toBeUndefined();
    expect(Object.keys(manifest.modules)).not.toContain('llm');
    expect(manifest.remotes).toBeUndefined();
    expect(JSON.stringify(manifest.modules)).not.toMatch(/endpoint|remote/);
  });

  it('keeps every Rovo action description within the 255-character limit Forge enforces', () => {
    for (const action of manifest.modules.action) expect(String(action.description).length).toBeLessThanOrEqual(255);
  });

  it('uses the GET verb to read and the CREATE verb to store, and no verb that changes Jira', () => {
    const verbs = Object.fromEntries(manifest.modules.action.map((a) => [a.key, a.actionVerb]));
    expect(verbs).toEqual({ 'get-intent-context': 'GET', 'record-intent-assessment': 'CREATE' });
  });

  it('wires every agent action and prompt resource to something that exists', () => {
    const [agent] = manifest.modules['rovo:agent'];
    const actionKeys = manifest.modules.action.map((a) => a.key);
    for (const key of agent.actions) expect(actionKeys).toContain(key);
    const functionKeys = manifest.modules.function.map((f) => f.key);
    for (const action of manifest.modules.action) expect(functionKeys).toContain(action.function);
    expect(manifest.resources.map((r) => r.key)).toContain(String(agent.prompt).replace('resource:', '').split(';')[0]);
  });

  it('asks for only the scopes the app uses', () => {
    expect([...(manifest.permissions?.scopes ?? [])].sort()).toEqual(['read:jira-work', 'read:page:confluence', 'storage:app', 'write:jira-work']);
  });
});

describe('source code', () => {
  it('contains no secret-looking values', () => {
    const suspicious = /(api[_-]?key|secret|password|token)\s*[:=]\s*['"][A-Za-z0-9_\-]{12,}['"]|Bearer\s+[A-Za-z0-9._-]{12,}|sk-[A-Za-z0-9]{16,}/i;
    for (const file of sourceFiles('src')) expect(readFileSync(file, 'utf8'), file).not.toMatch(suspicious);
  });

  it('makes no network request except through the Forge API clients', () => {
    for (const file of sourceFiles('src')) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|require\(['"]https?['"]\)|from ['"]node:https?['"]/);
    }
  });
});
