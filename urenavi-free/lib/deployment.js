'use strict';

function deploymentEnabled(env, preview) {
  if (!/^[a-f0-9]{40}$/.test(preview?.sha || '')) return false;
  if (preview.isIsolatedPreview === true) return true;
  return preview.isPublic === true && env.URENAVI_FREE_PUBLIC_ENABLED === 'true' &&
    env.URENAVI_FREE_PUBLIC_SHA === preview.sha;
}

module.exports = { deploymentEnabled };
