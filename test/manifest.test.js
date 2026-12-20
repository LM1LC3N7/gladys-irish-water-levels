// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code. They also guard the texts (UTF-8 without BOM, mojibake or
// control bytes, no claim of an encryption), the versions (agreeing, never
// written in the code or a test), the attribution waterlevel.ie asks for, and
// keep the OPW and its marks out of every displayed name.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { DEFAULT_CONFIG } from '../src/config.js';
import { ACTIONS, USER_AGENT } from '../src/constants.js';
import { ATTRIBUTION, T } from '../src/i18n.js';
import { FEATURE_DEFS, deviceOf } from '../src/model.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const index = read('index.js');

const SKIP = new Set(['node_modules', '.git']);
const TEXT = /\.(js|mjs|json|md|yml|yaml)$|^(Dockerfile|LICENSE|\.\w+ignore)$/;
function textFiles(dir = ROOT) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...textFiles(path));
    else if (TEXT.test(name)) files.push(path);
  }
  return files;
}

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) yield* texts(item, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

// Built from strings: the characters stay out of the source.
const c = (...codes) => String.fromCharCode(...codes);
const MOJIBAKE = new RegExp(
  `${c(0xc3)}[${c(0x80)}-${c(0xbf)}]|${c(0xe2, 0x20ac)}|${c(0xc2)}[${c(0xa0)}-${c(0xbf)}]|${c(0xfffd)}`,
);
const CONTROL = [...Array(32).keys(), 127].filter((code) => ![9, 10, 13].includes(code));

test('every text file is UTF-8 without BOM, mojibake nor control bytes', () => {
  const files = textFiles();
  assert.ok(files.length > 20);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const file of files) {
    const name = relative(ROOT, file);
    const bytes = readFileSync(file);
    const text = decoder.decode(bytes);
    assert.ok(!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf), `${name}: BOM`);
    assert.doesNotMatch(text, MOJIBAKE, `${name}: mojibake`);
    assert.ok(![...text].some((c) => CONTROL.includes(c.charCodeAt(0))), `${name}: control byte`);
  }
  assert.match(read('docs/fr.md'), /é/);
  assert.match(manifest.config_schema[0].description.fr, /température/);
});

test('no text claims an encryption', () => {
  for (const file of textFiles()) {
    const name = relative(ROOT, file);
    if (name === 'LICENSE' || name.startsWith('test/')) continue;
    assert.doesNotMatch(read(name), /\bchiffr(é|e(ment|r)\b)|\bencrypt|\bcrypté/i, name);
  }
});

test('the four versions agree, as semver, and are read rather than written', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(manifest.docker_image, `ghcr.io/lm1lc3n7/${pkg.name}:${pkg.version}`);
  assert.equal(USER_AGENT, `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`);
  for (const file of textFiles(join(ROOT, 'src'))) {
    assert.ok(!readFileSync(file, 'utf8').includes(`'${pkg.version}'`), relative(ROOT, file));
  }
  assert.match(pkg.scripts.test, /--test-timeout=/);
});

test('the store basics', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.match(manifest.gladys_version, /^>=5\.3\.\d+$/);
  assert.deepEqual(manifest.categories, ['environment']);
  assert.deepEqual(manifest.countries, ['IE']);
  assert.equal(manifest.keywords, undefined);
  assert.ok(manifest.name.length <= 30, manifest.name);
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    assert.ok(read(`docs/${lang}.md`).length >= 300);
  }
  assert.match(manifest.description.en, /Unofficial/);
  assert.match(manifest.description.fr, /non officiel/);
  assert.match(read('docs/en.md'), /never been tested/i);
  assert.match(read('docs/fr.md'), /jamais\sété\stesté/i);
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    assert.ok(!(section.key in DEFAULT_CONFIG));
    for (const lang of ['en', 'fr']) {
      assert.ok(section.description[lang].length <= 1000, `${section.key}.${lang} too long`);
    }
    for (const link of section.links ?? []) assert.match(link.url, /^https:\/\//);
  }
});

test('the attribution of waterlevel.ie (CC BY 4.0) and its disclaimer, everywhere the data is', () => {
  const exact =
    'Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie - provided by the Office of Public Works.)';
  for (const where of [
    manifest.config_schema[0].description.en,
    manifest.config_schema[0].description.fr,
    ATTRIBUTION.en,
    ATTRIBUTION.fr,
    read('README.md'),
    read('docs/en.md'),
    read('docs/fr.md'),
    read('THIRD_PARTY_NOTICES.md'),
  ]) {
    assert.ok(where.includes(exact), where.slice(0, 80));
  }
  assert.match(ATTRIBUTION.en, /disclaimer/);
  assert.match(ATTRIBUTION.fr, /avertissement/);
  // The full disclaimer is linked (review r1, M6), and no holder of the marks
  // is named that waterlevel.ie does not name.
  const disclaimer = 'https://waterlevel.ie/disclaimer/';
  assert.ok(ATTRIBUTION.en.includes(disclaimer) && ATTRIBUTION.fr.includes(disclaimer));
  assert.ok(manifest.config_schema[0].links.some((l) => l.url === disclaimer));
  for (const doc of ['README.md', 'docs/en.md', 'docs/fr.md', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(read(doc).includes(disclaimer), doc);
    assert.doesNotMatch(read(doc), /marks of the Office of Public Works|marques de l'Office/, doc);
  }
  // The courtesy request of the OPW is quoted, with its address, in the docs.
  for (const doc of ['docs/en.md', 'docs/fr.md', 'README.md']) {
    assert.match(read(doc), /waterlevel@opw\.ie/, doc);
  }
  // Not an alarm: said first.
  assert.match(manifest.config_schema[0].description.en, /^Not a flood warning system/);
  assert.match(manifest.config_schema[0].description.fr, /^Pas un système d'alerte/);
});

test('no mark of the OPW nor of the State in a displayed name', () => {
  const mark = /\bOPW\b|Office of Public Works|Oifig na nOibreacha|\bharp\b/i;
  assert.doesNotMatch(manifest.name, mark);
  assert.doesNotMatch(`${manifest.description.en} ${manifest.description.fr}`, mark);
  for (const [path, text] of texts(manifest)) {
    if (path.startsWith('.config_schema[0].description')) continue; // the attribution
    assert.doesNotMatch(`${text.en} ${text.fr}`, mark, path);
  }
  const gladys = createFakeGladys({ selector: 'irish-water-levels' });
  const device = deviceOf(
    gladys,
    { id: '01041', name: 'Testford', sensors: new Map() },
    new Set(FEATURE_DEFS.keys()),
  );
  assert.doesNotMatch(device.name, mark);
  for (const feature of device.features) assert.doesNotMatch(feature.name, mark);
  for (const text of [T.noStation, T.ok({ stations: 1, interval: 15, fresh: 1 })]) {
    assert.doesNotMatch(`${text.en} ${text.fr}`, mark);
  }
  assert.doesNotMatch(read('scripts/cover.mjs'), /logo\.(png|svg)/i);
});

test('the license and the notices ship with the image, without any name in LICENSE', () => {
  const license = read('LICENSE');
  assert.match(license, /Apache License/);
  assert.match(license, /Copyright \[yyyy\] \[name of copyright owner\]/);
  assert.doesNotMatch(license, /Louis|lmilcent|LM1LC3N7/i);
  assert.equal(pkg.license, 'Apache-2.0');
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /CC BY 4\.0/);
  assert.match(notices, /gladys-testkit/);
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY .*LICENSE/);
  assert.match(dockerfile, /COPY .*THIRD_PARTY_NOTICES\.md/);
});

test('every text is bilingual', () => {
  for (const [path, text] of texts(manifest)) {
    assert.ok(text.en?.trim() && text.fr?.trim(), `${path} needs en and fr`);
  }
});

test('the configuration matches the code; no secret, no gladys_ key', () => {
  const fields = Object.fromEntries(manifest.config_schema.map((f) => [f.key, f]));
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    assert.equal(fields[key]?.default, value, key);
  }
  for (const field of manifest.config_schema) {
    assert.ok(!field.key.startsWith('gladys_'), field.key);
    assert.notEqual(field.type, 'secret');
    if (field.default !== undefined) assert.equal(DEFAULT_CONFIG[field.key], field.default);
  }
  // waterlevel.ie: never more often than every 15 minutes.
  assert.equal(fields.poll_interval.min, 15);
  assert.equal(fields.poll_interval.default, 15);
});

test('the keys of the manifest are the keys of the code', () => {
  assert.deepEqual(manifest.actions.map((a) => a.key).sort(), Object.values(ACTIONS).sort());
  assert.ok(index.includes('onAction(ACTIONS.TEST'));
  assert.ok(index.includes('onAction(ACTIONS.SEARCH'));
  for (const action of manifest.actions) assert.ok(action.timeout_seconds <= 120);
  assert.equal(manifest.scene_triggers, undefined);
  assert.equal(manifest.scene_actions, undefined);
  assert.equal(manifest.widgets, undefined);
});

// DEVICE_FEATURE_UNITS_BY_CATEGORY of server/utils/constants.js (Gladys core),
// for the categories this integration uses; `text` has no unit.
const CORE_UNITS = {
  'level-sensor': ['mm', 'cm', 'm', 'km', 'inch', 'feet', 'mile', 'percent'],
  'temperature-sensor': ['celsius', 'fahrenheit', 'kelvin'],
  text: [],
};

test('every feature: a unit the core lists, read-only, never a switch, every NOT NULL field', () => {
  const gladys = createFakeGladys({ selector: 'irish-water-levels' });
  const device = deviceOf(
    gladys,
    { id: '01041', name: 'A', sensors: new Map() },
    new Set(FEATURE_DEFS.keys()),
  );
  assert.equal(device.features.length, FEATURE_DEFS.size);
  for (const feature of device.features) {
    const allowed = CORE_UNITS[feature.category];
    assert.ok(allowed, `${feature.category} is not checked`);
    if (allowed.length === 0) assert.equal(feature.unit, undefined);
    else assert.ok(allowed.includes(feature.unit), `${feature.external_id}: ${feature.unit}`);
    assert.ok(!['switch', 'binary'].includes(feature.category));
    assert.equal(feature.read_only, true);
    for (const key of ['name', 'min', 'max', 'read_only', 'has_feedback']) {
      assert.notEqual(feature[key], undefined, `${feature.external_id}.${key}`);
    }
    assert.equal(feature.supported_options, undefined);
  }
});

test('the core rules on supported_options (none published here)', () => {
  const require = createRequire(import.meta.url);
  let normalize = null;
  try {
    normalize = require(
      join(process.env.HOME ?? '', 'code/Gladys/server/utils/normalizeSupportedOptions.js'),
    );
  } catch {
    // The core clone is not there (CI).
  }
  const gladys = createFakeGladys({ selector: 'irish-water-levels' });
  const device = deviceOf(
    gladys,
    { id: '01041', name: 'A', sensors: new Map() },
    new Set(FEATURE_DEFS.keys()),
  );
  for (const feature of device.features) {
    const options = feature.supported_options;
    if (options === undefined) continue;
    for (const option of options) {
      assert.deepEqual(Object.keys(option).sort(), ['label', 'value']);
      assert.equal(typeof option.label, 'string');
      assert.equal(option.label, option.label.trim());
    }
    normalize?.normalizeSupportedOptions?.(options, feature);
  }
});
