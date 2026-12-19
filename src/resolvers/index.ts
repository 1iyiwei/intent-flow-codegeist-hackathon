import Resolver from '@forge/resolver';
import type { Request } from '@forge/resolver';
import { applyAction, loadPanel, optIn, optOut, replayDemo } from '../panelService';
import { createRuntime } from '../runtime';

const resolver = new Resolver();

/** The signed-in user comes from the platform context. It is never read from what the browser sends. */
function accountOf(request: Request): string {
  const id = request.context?.accountId;
  if (typeof id !== 'string' || id.length === 0) throw new Error('No signed-in user');
  return id;
}

/**
 * On an issue page the epic is the issue being viewed, as reported by the platform. Only on the
 * global page, which has no issue, is the key taken from what the user typed. It is checked
 * (shape, existence, permission, issue type) before use.
 */
function epicKeyOf(request: Request): unknown {
  const fromContext = request.context?.extension?.issue?.key;
  return typeof fromContext === 'string' ? fromContext : request.payload?.epicKey;
}

/** The runtime knows the site, so page links to other sites can be ignored. */
function runtimeFor(request: Request) {
  return createRuntime(request.context?.siteUrl);
}

resolver.define('getPanel', (request) =>
  loadPanel(runtimeFor(request), accountOf(request), epicKeyOf(request), { refresh: request.payload?.refresh === true }),
);
resolver.define('optIn', (request) => optIn(runtimeFor(request), accountOf(request), epicKeyOf(request)));
resolver.define('optOut', (request) => optOut(runtimeFor(request), accountOf(request), epicKeyOf(request)));
resolver.define('replay', (request) => replayDemo(runtimeFor(request), accountOf(request), epicKeyOf(request)));
resolver.define('apply', (request) =>
  applyAction(runtimeFor(request), accountOf(request), epicKeyOf(request), request.payload?.source, request.payload?.actionIndex),
);

export const handler = resolver.getDefinitions();
