import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildFacilityRequest } from './activity_payload.js';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const rules = readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

function section(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `開始位置が見つかりません: ${start}`);
  assert.notEqual(to, -1, `終了位置が見つかりません: ${end}`);
  return html.slice(from, to);
}

function testBuildFacilityRequest() {
  const actual = buildFacilityRequest({
    name: '  テスト病院  ', phone: ' 03-1234-5678 ', area: ' 東葛 ', kubun: ' 病院 '
  }, ' editor@wise-jmco.com ');
  assert.deepEqual(actual, {
    name: 'テスト病院', phone: '03-1234-5678', area: '東葛', kubun: '病院',
    status: 'pending', createdBy: 'editor@wise-jmco.com'
  });
  assert.equal('createdAt' in actual, false);

  for (const missing of ['name', 'phone', 'area', 'kubun']) {
    const input = { name: '施設', phone: '03', area: '東葛', kubun: '病院', [missing]: '   ' };
    assert.throws(() => buildFacilityRequest(input, 'editor@wise-jmco.com'), Error, `${missing} が空なら停止する`);
  }
  assert.throws(() => buildFacilityRequest({ name: '施設', phone: '03', area: '東葛', kubun: '病院' }, '  '), /ログイン情報/);
}

function testMarkupAndPermissions() {
  assert.match(html, /id="facilityOnlyRegisterBtn"[^>]*>＋ 施設だけ登録<\/button>/);
  assert.match(html, /<button(?=[^>]*id="facilityOnlyRegisterBtn")(?=[^>]*class="[^"]*hidden)[^>]*>/);
  assert.match(html, /facilityOnlyRegisterBtn'\)\.classList\.toggle\('hidden', !editable\)/);
  assert.match(html, /<h2[^>]*>施設だけ登録<\/h2>/);
  assert.match(html, /id="facilityOnlyForm"/);
  assert.match(html, /#cardForm \[name="newFacilityArea"\]/);
  assert.match(html, /name="kubun" list="facilityKubunOptions"/);
  assert.match(html, /営業活動<\/b>」タブの「<b>＋ 施設だけ登録/);
}

function testSavePath() {
  const save = section('async function saveFacilityOnly', "$('#facilityOnlyRegisterBtn').onclick");
  assert.match(save, /const api=MA\(\);/);
  assert.match(save, /if\(!api \|\| typeof api\.buildFacilityRequest!==['"]function['"]\)/);
  assert.match(save, /api\.buildFacilityRequest\(/);
  assert.match(save, /db\.collection\('facility_requests'\)\.add\(/);
  assert.match(save, /createdAt:firebase\.firestore\.FieldValue\.serverTimestamp\(\)/);
  assert.doesNotMatch(save, /collection\('cards'\)/);

  const cardSave = section("$('#cardForm').onsubmit", '// ===== 一覧');
  assert.match(cardSave, /const api=MA\(\);/);
  assert.match(cardSave, /if\(!api \|\| typeof api\.buildFacilityRequest!==['"]function['"]\)/);
  assert.match(cardSave, /newFacility=api\.buildFacilityRequest\(/);

  const facilityRule = sectionFrom(rules, 'match /facility_requests/{id}', 'match /facility_field_updates/{id}');
  // 12/22 強化後: 検査は validFacilityRequest(d) 関数に集約し、create は canEdit() とその関数を要求する
  assert.match(facilityRule, /allow create: if canEdit\(\) && validFacilityRequest\(request\.resource\.data\)/);
  const validFn = sectionFrom(rules, 'function validFacilityRequest(d)', 'match /facility_requests/{id}');
  assert.match(validFn, /d\.status == 'pending'/);
  assert.match(validFn, /d\.createdBy == request\.auth\.token\.email/);
  assert.match(validFn, /d\.createdAt == request\.time/);
}

function sectionFrom(source, start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `開始位置が見つかりません: ${start}`);
  assert.notEqual(to, -1, `終了位置が見つかりません: ${end}`);
  return source.slice(from, to);
}

function testSafetyFixes() {
  assert.match(html, /if\(facilityOnlySaving\) return;/);
  assert.match(html, /e\.target===m && !facilityOnlySaving/);
  assert.match(html, /overlay\.querySelectorAll\('button'\)\.forEach\(b=>\{ b\.disabled=true; \}\)/);
  assert.match(html, /finally\{\s*facilityOnlySaving=false;/);

  assert.match(html, /const ready=facLoaded;/);
  assert.match(html, /if\(!facLoaded\)\{ showFacilityOnlyLoadError\(overlay\); return; \}/);
  assert.match(html, /id="facilityOnlySave"\$\{ready\?'':' disabled'\}/);
  assert.match(html, /重複チェックができません。読み込み完了後に開き直してください/);

  assert.match(html, /\.facility-only-action\{min-height:44px\}/);
  assert.match(html, /<button(?=[^>]*id="facilityOnlyRegisterBtn")(?=[^>]*class="[^"]*facility-only-action)[^>]*>/);
  assert.match(html, /class="btn sec facility-only-action facility-only-close">キャンセル/);
  assert.match(html, /class="btn facility-only-action" id="facilityOnlySave"/);
}

function testInlineScriptSyntax() {
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
  const moduleScripts = scripts
    .filter(([, attrs]) => /\btype\s*=\s*["']module["']/i.test(attrs))
    .map(([, , source]) => source);
  assert.equal(moduleScripts.length, 1);
  const moduleChecked = spawnSync(process.execPath, ['--input-type=module', '--check', '-'], {
    input: moduleScripts[0], encoding: 'utf8'
  });
  assert.equal(moduleChecked.status, 0, moduleChecked.stderr || moduleChecked.stdout);

  const classicScripts = scripts
    .filter(([, attrs]) => !/\bsrc\s*=|\btype\s*=\s*["']module["']/i.test(attrs))
    .map(([, , source]) => source);
  assert.equal(classicScripts.length, 1);
  const classicChecked = spawnSync(process.execPath, ['--check', '-'], {
    input: classicScripts[0], encoding: 'utf8'
  });
  assert.equal(classicChecked.status, 0, classicChecked.stderr || classicChecked.stdout);
}

try {
  testBuildFacilityRequest();
  testMarkupAndPermissions();
  testSavePath();
  testSafetyFixes();
  testInlineScriptSyntax();
  console.log('ALL PASS');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}

