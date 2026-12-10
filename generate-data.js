// Usage: node generate-data.js [form.json] [data.json]
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import RandExp from 'randexp';

const SKIP = ['html', 'expression', 'image', 'genericquestion', 'httplookup', 'checkbox', 'radiobutton'];
const num = v => (v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
const pick = (fn, list) => { const l = list.filter(v => v !== undefined); return l.length ? fn(...l) : undefined; };
const label = c => (typeof c === 'object' ? c.text?.default ?? c.text ?? c.value : c);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };

// All the rules on one element, in one place (the scenario loop can reuse this)
export function rules(el) {
  const v = el.validators ?? [];
  const of = type => v.filter(x => x.type === type);
  const nums = of('numericvalidator'), texts = of('textvalidator'), counts = of('answercountvalidator');
  return {
    min: pick(Math.max, [num(el.min), ...nums.map(x => num(x.minValue))]),
    max: pick(Math.min, [num(el.max), ...nums.map(x => num(x.maxValue))]),
    minLength: pick(Math.max, [num(el.minLength), ...texts.map(x => num(x.minLength))].map(n => (n > 0 ? n : undefined))),
    maxLength: pick(Math.min, [num(el.maxLength), ...texts.map(x => num(x.maxLength))].map(n => (n > 0 ? n : undefined))),
    minCount: num(el.minSelectedChoices) || num(counts[0]?.minCount),
    maxCount: num(el.maxSelectedChoices) || num(counts[0]?.maxCount),
    regex: [el.regex, ...of('regexvalidator').map(x => x.regex)].filter(Boolean),
    email: el.inputType === 'email' || of('emailvalidator').length > 0,
    numeric: el.inputType === 'number' || nums.length > 0,
  };
}

function textValue(el, r) {
  const fits = s => r.regex.every(x => new RegExp(x).test(s))
    && s.length >= (r.minLength ?? 0) && s.length <= (r.maxLength ?? Infinity);

  if (r.regex.length) {
    for (const source of r.regex) {
      const gen = new RandExp(source);
      gen.max = 10; // cap for open-ended + and *
      for (let i = 0; i < 500; i++) {
        const s = gen.gen();
        if (fits(s)) return s;
      }
    }
    throw new Error(`could not satisfy regex ${r.regex.join(' & ')}`);
  }
  if (r.email) return 'test@example.com';
  if (el.inputType === 'tel') return '0712345678';
  if (el.inputType === 'url') return 'https://example.com';

  let s = 'Test value';
  if (r.minLength) s = s.padEnd(r.minLength, 'a');
  return s.slice(0, r.maxLength ?? s.length);
}

function dateValue(el) {
  let d = addDays(el.blockPastDates ? 1 : el.blockFutureDates ? -1 : 0);
  if (typeof el.min === 'string' && d < el.min) d = el.min;
  if (typeof el.max === 'string' && d > el.max) d = el.max;
  return d;
}

export function generateValue(el) {
  const r = rules(el);
  if (el.type === 'bsdatepicker' || el.inputType === 'date') return dateValue(el);

  switch (el.type) {
    case 'text':
    case 'comment': {
      if (!r.numeric) return textValue(el, r);
      const value = r.min ?? Math.min(1, r.max ?? 1);
      if (value > (r.max ?? Infinity)) throw new Error(`min ${r.min} is above max ${r.max}`);
      return value;
    }
    case 'rating': {
      const values = el.rateValues?.map(label);
      return values ? values[0] : el.rateMin ?? 1;
    }
    case 'boolean':
      return true;
    case 'radiogroup':
    case 'dropdown':
      return el.choices?.length ? label(el.choices[0]) : undefined; // else run.js picks one
    case 'checkbox':
    case 'tagbox': {
      if (!el.choices?.length) return undefined;
      const count = Math.min(r.minCount || 1, r.maxCount || Infinity);
      return el.choices.slice(0, count).map(label);
    }
    default:
      throw new Error(`type "${el.type}" needs a manual value`);
  }
}

// Page order, going into panels
const walk = (elements = []) => elements.flatMap(e => (e.type === 'panel' ? walk(e.elements) : [e]));

function main(formFile = 'form.json', dataFile = 'data.json') {
  const form = JSON.parse(fs.readFileSync(formFile, 'utf8'));
  const overridesFile = 'data.overrides.json';
  const overrides = fs.existsSync(overridesFile) ? JSON.parse(fs.readFileSync(overridesFile, 'utf8')) : {};
  const data = {};

  for (const page of form.pages) {
    for (const el of walk(page.elements)) {
      if (SKIP.includes(el.type) || el.readOnly) continue;
      if (el.name in overrides) { data[el.name] = overrides[el.name]; continue; }
      try {
        const value = generateValue(el);
        if (value !== undefined) data[el.name] = value;
        if (el.validators?.some(v => v.type === 'expressionvalidator')) {
          console.warn(`CHECK ${el.name}: expression validator not applied`);
        }
      } catch (err) {
        console.warn(`TODO  ${el.name}: ${err.message}`);
      }
    }
  }
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2));
  console.log(`Wrote ${Object.keys(data).length} values to ${dataFile}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(...process.argv.slice(2));
}
