/**
 * The person's profile, made during the welcome setup instead of an account.
 *
 * Kept on this phone only (in the keystore, like preferences). It is never sent to the backend
 * or to Gemini, and nothing in the health engine reads it: baselines come from the person's own
 * history, not from their age or size. Pure so the rules below run in Node.
 */
import type { SelfTestResult } from '@/health/intelligence/self-test';

export type Profile = {
  name: string;
  age: number;
  weightKg: number;
  heightCm: number;
  createdAt: string;
};

export type ProfileDraft = { name: string; age: string; weightKg: string; heightCm: string };
export type ProfileField = keyof ProfileDraft;

export const EMPTY_DRAFT: ProfileDraft = { name: '', age: '', weightKg: '', heightCm: '' };

/** Accepted ranges. Wide enough for anyone who would use the app, narrow enough to catch typos. */
export const LIMITS = {
  age: { min: 13, max: 100 },
  weightKg: { min: 25, max: 300 },
  heightCm: { min: 100, max: 250 },
} as const;

const NAME_MAX = 40;

/** "72,5" and "72.5" both read as 72.5; anything else that is not a plain number is refused. */
function num(raw: string): number | null {
  const t = raw.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function draftOf(p: Profile | null): ProfileDraft {
  if (!p) return EMPTY_DRAFT;
  return { name: p.name, age: String(p.age), weightKg: String(p.weightKg), heightCm: String(p.heightCm) };
}

/** A profile when every field is valid, else one short message per field that is not. */
export function validateProfile(
  d: ProfileDraft,
  now = new Date(),
): { ok: true; value: Profile } | { ok: false; errors: Partial<Record<ProfileField, string>> } {
  const errors: Partial<Record<ProfileField, string>> = {};
  const name = d.name.trim().replace(/\s+/g, ' ');
  if (!name) errors.name = 'Enter a name or nickname.';
  else if (name.length > NAME_MAX) errors.name = `Keep it under ${NAME_MAX} characters.`;

  const age = num(d.age);
  if (age === null || !Number.isInteger(age)) errors.age = 'Enter your age in whole years.';
  else if (age < LIMITS.age.min || age > LIMITS.age.max) errors.age = `Age must be ${LIMITS.age.min} to ${LIMITS.age.max}.`;

  const weight = num(d.weightKg);
  if (weight === null) errors.weightKg = 'Enter your weight in kg.';
  else if (weight < LIMITS.weightKg.min || weight > LIMITS.weightKg.max)
    errors.weightKg = `Weight must be ${LIMITS.weightKg.min} to ${LIMITS.weightKg.max} kg.`;

  const height = num(d.heightCm);
  if (height === null) errors.heightCm = 'Enter your height in cm.';
  else if (height < LIMITS.heightCm.min || height > LIMITS.heightCm.max)
    errors.heightCm = `Height must be ${LIMITS.heightCm.min} to ${LIMITS.heightCm.max} cm.`;

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      age: age as number,
      weightKg: Math.round((weight as number) * 10) / 10,
      heightCm: Math.round((height as number) * 10) / 10,
      createdAt: now.toISOString(),
    },
  };
}

/** A stored blob is used only if it is still a complete, valid profile. */
export function parseStoredProfile(raw: unknown): Profile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Profile>;
  if (typeof r.name !== 'string' || typeof r.age !== 'number' || typeof r.weightKg !== 'number' || typeof r.heightCm !== 'number')
    return null;
  const v = validateProfile({ name: r.name, age: String(r.age), weightKg: String(r.weightKg), heightCm: String(r.heightCm) });
  return v.ok ? { ...v.value, createdAt: typeof r.createdAt === 'string' ? r.createdAt : v.value.createdAt } : null;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase() || '--';
}

export function runProfileSelfTests(): SelfTestResult[] {
  const ok = (d: Partial<ProfileDraft>) => validateProfile({ ...EMPTY_DRAFT, name: 'Sam', age: '21', weightKg: '62', heightCm: '170', ...d });
  const cases: [string, () => boolean][] = [
    ['valid profile passes and tidies the name', () => {
      const r = ok({ name: '  Sam   Cruz ' });
      return r.ok && r.value.name === 'Sam Cruz' && r.value.age === 21;
    }],
    ['comma decimals are accepted', () => {
      const r = ok({ weightKg: '62,5' });
      return r.ok && r.value.weightKg === 62.5;
    }],
    ['empty name is refused', () => !ok({ name: '  ' }).ok],
    ['age must be whole and in range', () => !ok({ age: '20.5' }).ok && !ok({ age: '9' }).ok && !ok({ age: '101' }).ok],
    ['weight and height out of range are refused', () => !ok({ weightKg: '10' }).ok && !ok({ heightCm: '300' }).ok],
    ['text and negatives are refused', () => !ok({ weightKg: 'abc' }).ok && !ok({ heightCm: '-170' }).ok],
    ['stored blob with a bad field is ignored', () => parseStoredProfile({ name: 'Sam', age: 21, weightKg: 62, heightCm: 900 }) === null],
    ['initials from one or two names', () => initialsOf('sam') === 'S' && initialsOf('Sam de la Cruz') === 'SC'],
  ];
  return cases.map(([name, run]) => {
    let passed = false;
    try {
      passed = run();
    } catch {
      passed = false;
    }
    return { name: `profile · ${name}`, passed, detail: passed ? 'ok' : 'unexpected result' };
  });
}
