// Fast, offline regression checks for the release guard's rejection rules.
const assert = require('node:assert/strict');
const {
  EXPECTED_FILES, validateManifest, validateReleaseRef, validateArchiveFiles,
  validateNpmCliVersion, checkRegistryAbsent,
} = require('./release-preflight.cjs');

(async () => {
  const good = {
    name: '@onesnowmen/dsh-axonhub-trace-headers',
    version: '1.0.1',
    license: 'GPL-3.0-only',
    publishConfig: { access: 'public' },
    repository: { type: 'git', url: 'git+https://github.com/MineQA/dsh-axonhub-trace-headers.git' },
  };
  assert.deepEqual(validateManifest(good), []);
  assert.match(validateManifest({ ...good, name: '@local/axonhub-session-trace-headers' })[0], /package name/);
  assert.match(validateManifest({ ...good, license: 'MIT' })[0], /license/);
  assert.match(validateManifest({ ...good, private: true })[0], /private/);
  assert.match(validateManifest({ ...good, publishConfig: { access: 'restricted' } })[0], /publishConfig/);
  assert.match(validateManifest({ ...good, repository: { type: 'git', url: 'https://example.invalid/pkg.git' } })[0], /repository/);
  assert.match(validateManifest({ ...good, version: '1.0.1-rc.1' })[0], /stable/);
  assert.deepEqual(validateReleaseRef('1.0.1', 'v1.0.1'), []);
  assert.match(validateReleaseRef('1.0.1', 'v1.0.0')[0], /does not equal/);
  assert.match(validateReleaseRef('1.0.1', 'main')[0], /does not equal/);
  assert.deepEqual(validateNpmCliVersion('11.5.1\n'), []);
  assert.match(validateNpmCliVersion('11.5.0')[0], /too old/);
  assert.match(validateNpmCliVersion('10.9.4')[0], /too old/);

  assert.deepEqual(validateArchiveFiles(EXPECTED_FILES), []);
  assert.match(validateArchiveFiles(EXPECTED_FILES.filter((p) => p !== 'LICENSE'))[0], /missing LICENSE/);
  assert.match(validateArchiveFiles([...EXPECTED_FILES, '.github/workflows/publish.yml']).join(' '), /unexpected path.*\.github/);
  assert.match(validateArchiveFiles([...EXPECTED_FILES, 'test/verify-host.cjs']).join(' '), /unexpected path.*test\//);
  assert.match(validateArchiveFiles([...EXPECTED_FILES, '../secret']).join(' '), /unexpected path.*safe relative/);

  const ok = (body, status = 200) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  assert.deepEqual(await checkRegistryAbsent('@scope/pkg', '1.2.3', ok({ versions: { '0.0.0-stage': {}, '1.2.2': {} } })), []);
  assert.match((await checkRegistryAbsent('@scope/pkg', '1.2.3', ok({ versions: { '1.2.3': {} } })))[0], /already exists/);
  assert.deepEqual(await checkRegistryAbsent('@scope/pkg', '1.2.3', ok('', 404)), []);
  assert.equal((await checkRegistryAbsent('@scope/pkg', '1.2.3', async () => { throw new Error('offline'); })).length, 3);
  console.log('Release preflight rule checks passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
