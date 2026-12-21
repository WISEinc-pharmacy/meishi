import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildFacilityRequest } from './activity_payload.js';

const EMAIL = 'user@example.com';
const BASE = { name: 'つなぐ薬局 足立', phone: '03-1234-5678', area: '東葛', kubun: '病院' };

function build(overrides = {}) {
  return buildFacilityRequest({ ...BASE, ...overrides }, EMAIL);
}

function assertRejects(overrides, pattern) {
  assert.throws(() => build(overrides), pattern);
}

function testRequiredChecksRemainUnchanged() {
  for (const [key, label] of Object.entries({ name: '施設名', phone: '電話番号', area: 'エリア', kubun: '種別' })) {
    assertRejects({ [key]: '   ' }, new RegExp(label + 'を入力してください'));
  }
  assert.throws(() => buildFacilityRequest(BASE, '   '), /ログイン情報が取れません（createdBy は必須）/);
}

function testFormulaPrefixes() {
  const prefixes = ['=', '+', '-', '@', '＝', '＋', '－', '＠', '\t', '\r'];
  const labels = { name: '施設名', area: 'エリア', kubun: '種別' };
  for (const [key, label] of Object.entries(labels)) {
    for (const prefix of prefixes) {
      assertRejects({ [key]: prefix + '危険な値' }, new RegExp(label + 'の先頭'));
    }
  }
  assertRejects({ area: ' \t危険な値' }, /エリアの先頭/);
  assertRejects({ kubun: '　\r危険な値' }, /種別の先頭/);
}

function testNameCharacters() {
  for (const mark of ['<', '>', '"', "'", '`', '\\']) {
    assertRejects({ name: '病院' + mark + '本院' }, /施設名に/);
  }
  for (const control of ['\u0000', '\u0001', '\u001f', '\u007f']) {
    assertRejects({ name: '病院' + control + '本院' }, /施設名に制御文字/);
  }
  assertRejects({ name: '病院\n' }, /施設名に制御文字/);
}

function testPhoneValidationAndNormalization() {
  assertRejects({ phone: '03-1234-ABCD' }, /電話番号には/);
  assertRejects({ phone: '03.1234.5678' }, /電話番号には/);
  assertRejects({ phone: '03+1234-5678' }, /電話番号には/);
  assertRejects({ phone: '03-1234-5678\n' }, /電話番号には/);

  assert.equal(build({ phone: '０３－１２３４－５６７８' }).phone, '03-1234-5678');
  assert.equal(build({ phone: '＋８１　３　１２３４　５６７８' }).phone, '+81 3 1234 5678');
  assert.equal(build({ phone: '0312345678' }).phone, '0312345678');
  assert.equal(build({ phone: '+81 3 1234 5678' }).phone, '+81 3 1234 5678');
  assert.equal(build({ phone: '(03) 1234-5678' }).phone, '(03) 1234-5678');
}

function testLengthBoundaries() {
  const cases = [
    ['name', 'あ', 100, '施設名'],
    ['area', 'あ', 50, 'エリア'],
    ['kubun', 'あ', 50, '種別'],
    ['phone', '1', 20, '電話番号']
  ];
  for (const [key, char, limit, label] of cases) {
    assert.equal(build({ [key]: char.repeat(limit) })[key], char.repeat(limit));
    assertRejects({ [key]: char.repeat(limit + 1) }, new RegExp(label + 'は' + limit + '文字以内'));
  }
  assert.equal(Array.from(build({ name: '😀'.repeat(100) }).name).length, 100);
  assertRejects({ name: '😀'.repeat(101) }, /施設名は100文字以内/);
}

function testNormalValuesAndShape() {
  assert.deepEqual(build(), {
    name: 'つなぐ薬局 足立',
    phone: '03-1234-5678',
    area: '東葛',
    kubun: '病院',
    status: 'pending',
    createdBy: EMAIL
  });
  assert.equal(build({ name: '○○クリニック（本院）' }).name, '○○クリニック（本院）');
  assert.equal(build({ name: '  つなぐ薬局 足立  ' }).name, 'つなぐ薬局 足立');
}

function testIndexHtml() {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const dynamicInlineHandlers = html.match(/onclick="[^"]*\$\{/g) || [];
  assert.equal(dynamicInlineHandlers.length, 0, 'Firestore由来の値を埋め込む onclick が残っています');

  const moduleScripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => /\btype\s*=\s*["']module["']/i.test(attrs))
    .map(([, , source]) => source);
  assert.equal(moduleScripts.length, 1);
  const moduleChecked = spawnSync(process.execPath, ['--input-type=module', '--check', '-'], {
    input: moduleScripts[0], encoding: 'utf8'
  });
  assert.equal(moduleChecked.status, 0, moduleChecked.stderr || moduleChecked.stdout);

  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=|\btype\s*=\s*["']module["']/i.test(attrs))
    .map(([, , source]) => source);
  assert.equal(scripts.length, 1);
  const checked = spawnSync(process.execPath, ['--check', '-'], { input: scripts[0], encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
}

try {
  testRequiredChecksRemainUnchanged();
  testFormulaPrefixes();
  testNameCharacters();
  testPhoneValidationAndNormalization();
  testLengthBoundaries();
  testNormalValuesAndShape();
  testIndexHtml();
  console.log('ALL PASS');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}

