import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const workflowPath = fileURLToPath(new URL('../.github/workflows/package-release.yml', import.meta.url));
const previewPath = fileURLToPath(new URL('../.github/workflows/release-plan-preview.yml', import.meta.url));
const drafterPath = fileURLToPath(new URL('../.github/workflows/release-draft-action.yml', import.meta.url));

test('package release workflow produces only unsigned packages without Azure signing', async () => {
  const workflow = await readFile(workflowPath, 'utf8');

  assert.match(workflow, /variant:\n\s+- unsigned/);
  assert.doesNotMatch(workflow, /-\s+signed/);
  assert.doesNotMatch(workflow, /azure\/login|azure\/artifact-signing-action|AZURE_CODESIGN|AZURE_CLIENT_/);
  assert.doesNotMatch(workflow, /id-token:\s+write/);
  assert.doesNotMatch(workflow, /finalize-msix-signing/);
});

test('preview runs on schedule and dispatch, validates before unpublished writeback', async () => {
  const workflow = await readFile(previewPath, 'utf8');
  assert.match(workflow, /schedule:\n\s+- cron:/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /if: steps\.release\.outputs\.refresh_draft == 'true'\s+uses: HagiCode-org\/hagi-release-drafter@/);
  assert.match(workflow, /RELEASE_TAG: \$\{\{ steps\.release\.outputs\.tag_name \|\| steps\.refresh_draft\.outputs\.tag \}\}/);
  assert.doesNotMatch(workflow, /release-drafter\/release-drafter/);
  assert.match(workflow, /resolve-dispatch-build-plan\.mjs[\s\S]*resolve-release-plan\.mjs/);
  assert.match(workflow, /needs: preview\s+if: needs\.preview\.outputs\.release_tag != ''[\s\S]*--status unpublished/);
  assert.match(workflow, /resolve-release-plan\.mjs[\s\S]*update-draft-release-plan\.mjs[\s\S]*upload-artifact/);
  assert.doesNotMatch(workflow, /publish-release\.mjs|build-msix\.mjs/);
  const drafter = await readFile(drafterPath, 'utf8');
  assert.doesNotMatch(drafter, /^  push:/m);
  assert.match(drafter, /gh workflow run release-plan-preview\.yml .*-f reuse_draft=true/);
});

test('preview reuses a draft, skips history-only changes, and refreshes the draft for new changes', {
  skip: process.platform === 'win32' || ['bash', 'jq'].some(
    (command) => {
      try {
        execFileSync(command, ['--version'], { stdio: 'ignore' });
        return false;
      } catch {
        return true;
      }
    },
  ),
}, async () => {
  const workflow = await readFile(previewPath, 'utf8');
  const script = /id: release\n[\s\S]*?run: \|\n((?: {10}[^\n]*\n|\n)+)/.exec(workflow)?.[1];
  assert.ok(script, 'expected a release check script');
  const dir = await mkdtemp(join(tmpdir(), 'packer-preview-'));
  try {
    const output = join(dir, 'output');
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Preview Test',
      '-c', 'user.email=preview@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
    const commit = (subject) => git('commit', '--quiet', '--allow-empty', '-m', subject);
    git('init', '--quiet');
    commit('feat: initial release');
    git('tag', 'v0.6.7');
    commit('docs: refresh release plan history');
    commit('docs: record published release plan (skip-release-notes)');
    const published = { tag_name: 'v0.6.7', draft: false, prerelease: false };
    const run = async (releases, env = {}) => {
      const log = execFileSync('bash', ['-c', `
        gh() { printf '%s\\n' "$RELEASES"; }
        node() { printf '%s\\n' "$UPSTREAM"; }
        ${script}
        `], { cwd: dir, encoding: 'utf8', env: { ...process.env, GH_REPO: 'owner/repo',
        GITHUB_OUTPUT: output, RELEASES: JSON.stringify(releases), UPSTREAM: 'false', REUSE_DRAFT: '', ...env } });
      return log;
    };
    assert.match(await run([[published]]), /No unreleased changes/);
    await assert.rejects(readFile(output), { code: 'ENOENT' });
    await run([[published]], { UPSTREAM: 'true' });
    assert.equal(await readFile(output, 'utf8'), 'refresh_draft=true\n');
    await rm(output);
    await run([[{ tag_name: 'v0.6.8', draft: true }], [published]]);
    assert.equal(await readFile(output, 'utf8'), 'tag_name=v0.6.8\n');
    await rm(output);
    commit('fix: package the new runtime');
    await run([[published]]);
    assert.equal(await readFile(output, 'utf8'), 'refresh_draft=true\n');
    await rm(output);
    await run([[{ tag_name: 'v0.6.8', draft: true }], [published]]);
    assert.equal(await readFile(output, 'utf8'), 'refresh_draft=true\n');
    await rm(output);
    await run([[{ tag_name: 'v0.6.8', draft: true }], [published]], { REUSE_DRAFT: 'true' });
    assert.equal(await readFile(output, 'utf8'), 'tag_name=v0.6.8\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('only successful real publication writes the validated release-time artifact', async () => {
  const workflow = await readFile(workflowPath, 'utf8');
  const preview = await readFile(previewPath, 'utf8');
  const job = workflow.split('\n  write_history:')[1].split('\n  draft_release:')[0];
  assert.match(job, /needs\.publish\.result == 'success'/);
  assert.match(job, /publication_mode == 'github-release'/);
  assert.match(job, /dry_run == 'false'/);
  assert.match(job, /inputs\.build_mode == 'published-release'/);
  assert.match(job, /name: \$\{\{ env\.RESOLVED_BUILD_PLAN_ARTIFACT_NAME \}\}/);
  assert.match(job, /--status published/);
  assert.doesNotMatch(job, /resolve-dispatch-build-plan\.mjs/);
  assert.match(job, /git push origin "HEAD:/);
  assert.match(job, /group: release-plan-history-\$\{\{ github\.repository \}\}/);
  assert.match(preview, /group: release-plan-history-\$\{\{ github\.repository \}\}/);
});
