import test from 'node:test';
import assert from 'node:assert/strict';
import { detectUpstreamChange } from '../scripts/detect-upstream-change.mjs';

const fetchImpl = async (url) => {
  const desktop = String(url).includes('desktop');
  const version = desktop ? 'v0.10.1' : '0.3.1';
  const name = desktop ? `hagicode.desktop.${version.slice(1)}-unpacked.zip` : `hagicode-${version}-win-x64-nort.zip`;
  return new Response(JSON.stringify({ versions: [{ version, assets: [{ name, path: `${version}/${name}` }] }] }), { headers: { 'content-type': 'application/json' } });
};
const detect = (desktop, server) => detectUpstreamChange({
  body: `- Desktop version: ${desktop}\n- Server version: ${server}\n`,
  fetchImpl,
  log: () => {}
});

test('detects a Desktop or Server version that differs from the published release', async () => {
  assert.equal(await detect('v0.10.1', '0.3.1'), false);
  assert.equal(await detect('v0.9.0', '0.3.1'), true);
  assert.equal(await detect('v0.10.1', '0.2.14'), true);
  assert.equal(await detectUpstreamChange({ body: '', fetchImpl, log: () => {} }), true);
});
