// npm run apk: raise the version (1.0.3 → 1.0.4; "npm run apk -- minor" or "major" for a bigger step),
// web bundle → Capacitor sync → Gradle debug APK, copied to apk/ under the new version.
// package.json is the one version number: the app shows it and Android's versionCode follows it.
// Needs the Android SDK (android/local.properties) and a JDK 17+: JAVA_HOME, or Android Studio's bundled JDK.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const win = process.platform === 'win32';
const env = { ...process.env };

// a JDK folder can be left half-removed (no lib/jvm.cfg): only a complete one is used
const usable = (home) => !!home && existsSync(join(home, 'lib', 'jvm.cfg')) && existsSync(join(home, 'bin', win ? 'java.exe' : 'java'));
if (!usable(env.JAVA_HOME)) {
  const studio = win ? 'C:/Program Files/Android/Android Studio/jbr' : '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
  if (env.JAVA_HOME) console.warn(`JAVA_HOME (${env.JAVA_HOME}) is not a complete JDK; trying Android Studio's.`);
  if (usable(studio)) env.JAVA_HOME = studio;
  else { console.error('No JDK found: set JAVA_HOME to a JDK 17+ (Android Studio\'s bundled one works).'); process.exit(1); }
}

const run = (cmd, cwd = root) => {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd, env, stdio: 'inherit' });
};

const step = ['patch', 'minor', 'major'].find((a) => process.argv.includes(a)) ?? 'patch';
// a failed build gives the version number back
const files = ['package.json', 'package-lock.json'].map((f) => join(root, f)).filter(existsSync);
const before = files.map((f) => readFileSync(f));
try {
  run(`npm version ${step} --no-git-tag-version`);
  run('npm run build');
  run('npx cap sync android');
  run(`${win ? '.\\gradlew.bat' : './gradlew'} assembleDebug`, join(root, 'android'));
} catch {
  files.forEach((f, i) => writeFileSync(f, before[i]));
  console.error('\nBuild failed: the version number was left as it was.');
  process.exit(1);
}

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const built = join(root, 'android/app/build/outputs/apk/debug/app-debug.apk');
mkdirSync(join(root, 'apk'), { recursive: true });
const out = join(root, 'apk', `quran-sunnah-${version}-debug.apk`);
copyFileSync(built, out);
console.log(`\nAPK: ${out}`);
