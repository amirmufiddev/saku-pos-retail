import fs from 'fs';
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const pkgPath = path.join(__dirname, '../package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = pkg.version;

const args = process.argv.slice(2);
const firstArg = args.find((a) => !a.startsWith('--')) || 'prod';
const shouldPush = args.includes('--push');

let tagName = '';

// Check if firstArg is already a full tag (e.g. release-v1.3.7+1, development-v1.0.0, v1.2.0)
if (firstArg.startsWith('release-') || firstArg.startsWith('development-') || firstArg.startsWith('v')) {
  tagName = firstArg;
} else if (firstArg === 'dev') {
  tagName = `development-v${version}`;
} else if (firstArg === 'standard') {
  tagName = `v${version}`;
} else if (firstArg === 'prod') {
  tagName = `release-v${version}`;
} else {
  // If firstArg is a version number like "1.3.7+1" or "1.3.7"
  const isDev = args.includes('--dev');
  tagName = isDev ? `development-v${firstArg}` : `release-v${firstArg}`;
}

try {
  // Check if tag already exists
  const existingTags = execSync('git tag', { encoding: 'utf8' }).split('\n').map((t) => t.trim());
  if (existingTags.includes(tagName)) {
    console.warn(`[WARN] Tag "${tagName}" already exists locally.`);
  } else {
    execSync(`git tag -a "${tagName}" -m "Release ${tagName}"`, { stdio: 'inherit' });
    console.log(`[SUCCESS] Tag created: ${tagName}`);
  }

  if (shouldPush) {
    console.log(`Pushing tag ${tagName} to origin...`);
    execSync(`git push origin "${tagName}"`, { stdio: 'inherit' });
    console.log(`[SUCCESS] Tag ${tagName} pushed to GitHub. Release workflow triggered!`);
  } else {
    console.log(`\nTo push this tag and trigger the release build, run:\n  git push origin ${tagName}\n  or run:\n  npm run tag:push\n`);
  }
} catch (err) {
  console.error('[ERROR] Failed to manage tag:', err.message);
  process.exit(1);
}
