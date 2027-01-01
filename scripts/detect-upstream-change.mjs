#!/usr/bin/env node
// Reads the latest published release body on stdin and prints "true" when the indexed
// Desktop or Server version differs from the one that release recorded.
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { DEFAULT_INDEX_SOURCES, resolveIndexRelease } from './lib/index-source.mjs';
import { DEFAULT_PLATFORMS } from './lib/platforms.mjs';
import { annotateError } from './lib/summary.mjs';

const normalize = (version) => String(version ?? '').trim().replace(/^v/, '');

export async function detectUpstreamChange({ body, fetchImpl, log = console.error }) {
  const changes = await Promise.all([['Desktop', 'desktop'], ['Server', 'service']].map(async ([label, sourceType]) => {
    const recorded = new RegExp(`^- ${label} version: *(\\S+)`, 'm').exec(body ?? '')?.[1];
    const { version } = await resolveIndexRelease({
      sourceType,
      indexUrls: DEFAULT_INDEX_SOURCES[sourceType],
      platforms: DEFAULT_PLATFORMS,
      fetchImpl
    });
    log(`${label}: published ${recorded ?? '[not recorded]'}, indexed ${version}`);
    return normalize(recorded) !== normalize(version);
  }));
  return changes.some(Boolean);
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  text(process.stdin)
    .then((body) => detectUpstreamChange({ body }))
    .then((changed) => console.log(changed))
    .catch((error) => {
      annotateError(error.message);
      console.error(error);
      process.exitCode = 1;
    });
}
