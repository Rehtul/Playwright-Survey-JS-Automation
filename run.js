import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

const config = (await import(pathToFileURL(path.resolve(process.argv[2] ?? 'config.js')))).default;
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const form = readJson(config.formFile);
const data = readJson(config.dataFile);
const AUTH = 'auth.json';
const DISPLAY_ONLY = ['html', 'expression', 'image', 'genericquestion'];

const ask = async q => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(q);
  rl.close();
  return answer.trim();
};

const appears = (loc, timeout = 5000) =>
  loc.waitFor({ state: 'visible', timeout }).then(() => true, () => false);

async function login(page, context) {
  const l = config.login;
  await page.goto(config.url);
  if (await appears(l.loggedIn(page))) return console.log('Reusing saved session');

  // config.url may already be the "Choose login option" page
  if (!(await appears(l.chooseOtp(page), 3000))) await l.open(page).click();
  await l.chooseOtp(page).click();
  await l.email(page).fill(config.email);
  await l.sendOtp(page).click();
  await l.otp(page).waitFor();
  const otp = await ask('Enter OTP: ');
  await l.otp(page).click();
  await page.keyboard.type(otp, { delay: 50 }); // also works for split OTP boxes
  const verify = l.verify(page);
  if (await appears(verify, 2000)) await verify.click(); // some sites auto-submit
  await l.loggedIn(page).waitFor({ timeout: 30000 });
  await context.storageState({ path: AUTH });
}

// This renderer (SurveyJS Vue, bootstrap theme): <div class="sv_qstn" name="...">
function question(page, el) {
  const title = typeof el.title === 'string' ? el.title : el.title?.default;
  let loc = page.locator(`.sv_qstn[name="${el.name}"]`);
  if (title) {
    loc = loc.or(page.locator('.sv_qstn').filter({ has: page.getByText(title, { exact: true }) }));
  }
  return loc.first();
}

// Flatten panels into a list of fields, in JSON order
const fields = (elements = []) =>
  elements.flatMap(e => (e.type === 'panel' ? fields(e.elements) : [e]));

const exact = v => new RegExp(`^\\s*${String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);

async function fill(page, el, q) {
  const value = data[el.name];
  const label = v => q.locator('label').filter({ hasText: exact(v) }).first();

  switch (el.type) {
    case 'bsdatepicker':
    case 'text':
    case 'comment': {
      const fallback = el.inputType === 'number' ? el.min ?? 1
        : el.inputType === 'date' ? '2026-01-15'
        : el.inputType === 'email' ? config.email
        : 'Test';
      const input = q.locator('input, textarea').first();
      await input.fill(String(value ?? fallback));
      await input.press('Tab'); // SurveyJS commits the value on blur
      break;
    }
    case 'rating':
      await label(value ?? 3).click();
      break;
    case 'radiogroup':
      await (value ? label(value) : q.locator('label').first()).click();
      break;
    case 'checkbox':
      if (value) for (const v of [value].flat()) await label(v).click();
      else await q.locator('label').first().click();
      break;
    case 'boolean':
      await q.getByText(value === false ? el.labelFalse ?? 'No' : el.labelTrue ?? 'Yes', { exact: true }).click();
      break;
    case 'dropdown':
    case 'tagbox': {
      const select2 = q.locator('.select2-selection');
      const isSelect2 = (await select2.count()) > 0;
      const native = q.locator('select');
      if (!isSelect2 && (await native.count())) {
        await native.first().selectOption(value ? { label: String(value) } : { index: 1 });
        break;
      }
      await (isSelect2 ? select2 : q.getByRole('combobox')).first().click();
      const options = page.locator(isSelect2 ? '.select2-results__option' : '.sv-list__item:visible, [role="option"]:visible');
      await (value ? options.filter({ hasText: exact(value) }) : options).first().click();
      break;
    }
    case 'file':
      if (!value) throw new Error('add a file path for this field in data.json');
      await q.locator('input[type="file"]').setInputFiles(value);
      break;
    default:
      throw new Error(`no handler for type "${el.type}"`);
  }
}

async function fillPage(page, pageDef) {
  let pending = fields(pageDef.elements).filter(e => !DISPLAY_ONLY.includes(e.type));
  // Second pass catches fields revealed by visibleIf after later answers
  for (let pass = 0; pass < 2; pass++) {
    const hidden = [];
    for (const el of pending) {
      const q = question(page, el);
      if (!(await q.isVisible())) { hidden.push(el); continue; }
      try {
        await fill(page, el, q);
        console.log(`  ok    ${el.name}`);
      } catch (err) {
        console.log(`  FAIL  ${el.name}: ${err.message.split('\n')[0]}`);
      }
    }
    pending = hidden;
    await page.waitForTimeout(300);
  }
  pending.forEach(el => console.log(`  skip  ${el.name} (not visible)`));
}

// A field that should always be on the page, used to detect load/unload
const stable = (elements = []) => elements
  .filter(e => e.visible !== false && !e.visibleIf)
  .flatMap(e => (e.type === 'panel' ? stable(e.elements) : DISPLAY_ONLY.includes(e.type) ? [] : [e]));
const anchor = (page, p) => question(page, stable(p.elements)[0] ?? fields(p.elements)[0]);

async function fillForm(page) {
  let previous;
  for (const [i, p] of form.pages.entries()) {
    const conditional = p.visible === false || p.visibleIf;
    if (previous) {
      const gone = await previous.waitFor({ state: 'hidden', timeout: 20000 }).then(() => true, () => false);
      if (!gone) {
        const errors = await page.locator('.sv_qstn_error_top:visible').allInnerTexts();
        throw new Error(`Page did not advance. ${errors.join('; ')}`);
      }
    }
    const current = anchor(page, p);
    if (!(await appears(current, conditional ? 5000 : 30000))) {
      if (conditional) { previous = undefined; continue; }
      throw new Error(`Page "${p.name}" never loaded`);
    }
    console.log(`\nPage: ${p.title ?? p.name}`);
    await fillPage(page, p);

    const last = i === form.pages.length - 1;
    if (last && !config.submit) return console.log('\nFilled. Not submitting (submit: false).');
    previous = current;
    await page.locator(last ? '.sv_complete_btn' : '.sv_next_btn').click();
  }
  await previous?.waitFor({ state: 'hidden' });
  console.log('\nSubmitted.');
}

const browser = await chromium.launch({ headless: false });
const context = await browser.newContext(fs.existsSync(AUTH) ? { storageState: AUTH } : {});
const page = await context.newPage();

try {
  await login(page, context);
  if (config.applyUrl) await page.goto(config.applyUrl);
  else await config.newApplication(page).click();
  await fillForm(page);
} catch (err) {
  console.error('\nStopped:', err.message);
  await page.screenshot({ path: 'error.png', fullPage: true });
  process.exitCode = 1;
} finally {
  await ask('Press Enter to close the browser...');
  await browser.close();
}
