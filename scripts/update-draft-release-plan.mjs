#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { findDraftReleaseByTag, updateRelease } from './lib/github.mjs';
import { loadReleasePlan } from './lib/release-plan.mjs';
import { normalizeGitTag } from './lib/platforms.mjs';
import { annotateError } from './lib/summary.mjs';

const start = '<!-- release-plan-preview:start -->';
const end = '<!-- release-plan-preview:end -->';

function escapeMarkdown(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, ' ');
}

export function renderDraftReleasePlanSection(plan) {
  const desktop = plan.upstream.desktop;
  const rows = [
    ['Desktop', `${desktop.version} (${desktop.checkoutRef})`],
    ['Server', plan.upstream.server.version]
  ];
  return [
    start,
    '## Expected versions if published now',
    '',
    '| Component | Version |',
    '| --- | --- |',
    ...rows.map((row) => `| ${row.map(escapeMarkdown).join(' | ')} |`),
    '',
    `Resolved by the release plan preview at ${plan.generatedAt}. Publishing resolves the plan again, so newer upstream releases can change these versions.`,
    end
  ].join('\n');
}

export function applyDraftReleasePlanSection(body, section) {
  const current = body ?? '';
  const first = current.indexOf(start);
  const last = current.indexOf(end);
  if (first !== -1 || last !== -1) {
    if (first === -1 || last < first || current.indexOf(start, first + start.length) !== -1 ||
        current.indexOf(end, last + end.length) !== -1) {
      throw new Error('Draft release body must contain at most one ordered release plan preview marker pair.');
    }
    return current.slice(0, first) + section + current.slice(last + end.length);
  }
  return current.trim() ? `${section}\n\n${current}` : section;
}

export async function updateDraftReleasePlan({
  planPath,
  expectedReleaseTag,
  repository,
  token,
  fetchImpl = globalThis.fetch
}) {
  if (!planPath || !expectedReleaseTag || !repository || !token) {
    throw new Error('Specify --plan, --expected-release-tag, GITHUB_REPOSITORY, and GITHUB_TOKEN.');
  }
  const tag = normalizeGitTag(expectedReleaseTag);
  const { plan } = await loadReleasePlan(planPath, {
    expectedReleaseTag: tag,
    expectedPublicationMode: 'github-release',
    expectedHandoffSource: 'workflow-artifact'
  });
  const release = await findDraftReleaseByTag(repository, tag, token, { fetchImpl });
  if (!release) {
    throw new Error(`No draft release found for ${tag}.`);
  }
  const body = applyDraftReleasePlanSection(release.body, renderDraftReleasePlanSection(plan));
  if (body === (release.body ?? '')) {
    return { updated: false };
  }
  // A body-only PATCH turns a draft into an untagged release, so resend the tag and target.
  await updateRelease(repository, release.id, token, {
    body,
    tag_name: tag,
    target_commitish: release.target_commitish
  }, { fetchImpl });
  return { updated: true };
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  const { values } = parseArgs({
    options: {
      plan: { type: 'string' },
      'expected-release-tag': { type: 'string' }
    }
  });
  updateDraftReleasePlan({
    planPath: values.plan,
    expectedReleaseTag: values['expected-release-tag'],
    repository: process.env.GITHUB_REPOSITORY,
    token: process.env.GITHUB_TOKEN
  }).then(({ updated }) => {
    console.log(updated ? 'Updated expected versions in the draft release.' : 'Draft release versions are up to date.');
  }).catch((error) => {
    annotateError(error.message);
    console.error(error);
    process.exitCode = 1;
  });
}
