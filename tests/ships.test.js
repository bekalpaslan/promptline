const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ships = require(path.join(__dirname, '..', '.claude', 'skills', 'dependabot', 'scripts', 'ships.cjs'));

// `npm explain --json`, cut down: a package with its dependents up to the root
const root = { location: '/repo' };
const by = (type, from) => ({ type, from });
const pkg = (name, ...dependents) => ({ name, dependents });

// Alerts are ranked and dismissed on this answer, so one chain that can reach
// the app outweighs any number that can't
test('a package ships unless every chain goes through shadcn or a devDependency', () => {
  const viaLint = by('prod', pkg('eslint', by('dev', root)));
  const viaShadcn = by('prod', pkg('ts-morph', by('prod', pkg('shadcn', by('prod', root)))));
  const viaApp = by('prod', pkg('react-dom', by('prod', root)));
  assert.equal(ships([pkg('minimatch', viaLint, viaShadcn)]), 'build-time');
  assert.equal(ships([pkg('scheduler', viaApp)]), 'yes');
  assert.equal(ships([pkg('x', viaLint, viaApp)]), 'yes');
  // Two copies: the app's is enough
  assert.equal(ships([pkg('x', viaLint), pkg('x', viaApp)]), 'yes');
  assert.equal(ships([]), 'no');
  // eslint and its own utils depend on each other; npm ends that circle bare
  const circle = by('prod', pkg('eslint', by('dev', root), by('prod', pkg('utils', by('peer', { name: 'eslint' })))));
  assert.equal(ships([pkg('minimatch', circle)]), 'build-time');
  // A bare package that closes no circle is unknown, so it counts as shipping
  assert.equal(ships([pkg('x', by('prod', { name: 'stray' }))]), 'yes');
});
