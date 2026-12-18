import Resolver from '@forge/resolver';

const resolver = new Resolver();

// Placeholder resolver from the template. It is replaced by the real resolvers in tasks 8.2 and 9.2.
resolver.define('getText', () => 'Intent Flow scaffold is running.');

export const handler = resolver.getDefinitions();
