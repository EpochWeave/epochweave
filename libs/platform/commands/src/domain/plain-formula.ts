/** A field, sum or count a formula may use, by its name in formulas and its label. */
export interface Named {
  readonly name: string;
  readonly label: string;
}

export interface FormulaProblem {
  readonly message: string;
  /** Where in the formula, as character positions. */
  readonly start?: number | undefined;
  readonly end?: number | undefined;
  /** What to write there instead, when that is clear. */
  readonly instead?: string | undefined;
}

const KINDS: Readonly<Record<string, string>> = {
  money: 'an amount of money',
  number: 'a number',
  text: 'text',
  bool: 'yes or no',
  date: 'a date',
};
const kind = (type: string | undefined): string => KINDS[type ?? ''] ?? type ?? '';
const VERBS: Readonly<Record<string, string>> = { '+': 'added to', '-': 'taken from', '*': 'multiplied with', '/': 'divided by' };

/** Signs from a phone or a spreadsheet, as formulas write them. */
const SIGNS: Readonly<Record<string, string>> = { '×': '*', '÷': '/', '–': '-', '−': '-' };

const simple = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The name that was probably meant: the same letters, a label, or one letter off. */
function nearest(word: string, names: readonly Named[]): Named | undefined {
  const w = simple(word);
  return (
    names.find((n) => simple(n.name) === w || simple(n.label) === w) ??
    names.find((n) => distanceIsOne(simple(n.name), w) || distanceIsOne(simple(n.label), w))
  );
}

/** Whether one letter added, dropped or changed makes one word the other. */
function distanceIsOne(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - short.length > 1 || long.length < 3) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i += 1;
  return short.slice(short.length === long.length ? i + 1 : i) === long.slice(i + 1);
}

const TELL: readonly {
  readonly when: RegExp;
  readonly say: (m: RegExpExecArray, names: readonly Named[]) => Omit<FormulaProblem, 'start' | 'end'>;
}[] = [
  {
    when: /^unknown name "(.*)"$/,
    say: ([, word = ''], names) => {
      if (/^(today|now)$/i.test(word))
        return { message: 'Today’s date cannot be used: the result is worked out when a record is saved, not every day' };
      const meant = nearest(word, names);
      return meant
        ? { message: `There is no field called “${word}”. Did you mean ${meant.name} (${meant.label})?`, instead: meant.name }
        : { message: `There is no field called “${word}”. Insert one from the list` };
    },
  },
  { when: /^unknown function "(.*)"$/, say: ([, f = '']) => ({ message: `There is no function called ${f}` }) },
  {
    when: /^cannot use ([-+]) between (?:date and number|number and date)$/,
    say: () => ({ message: 'To move a date by days, write ADDDAYS(date, 7)' }),
  },
  {
    when: /^cannot use (\S+) between (\w+) and (\w+)$/,
    say: ([, op = '', a, b]) => ({
      message:
        op in VERBS
          ? `${capital(kind(a))} cannot be ${VERBS[op] ?? ''} ${kind(b)}`
          : `${capital(kind(a))} cannot be compared with ${kind(b)}`,
    }),
  },
  { when: /^money times money/, say: () => ({ message: 'An amount can be multiplied with a number, not with another amount' }) },
  {
    when: /^IF gives (\w+) in one branch and (\w+) in the other$/,
    say: ([, a, b]) => ({ message: `IF must give the same kind both ways; here it gives ${kind(a)} or ${kind(b)}` }),
  },
  {
    when: /^COALESCE mixes (\w+) and (\w+)$/,
    say: () => ({ message: 'To count empty fields as 0, choose that below instead of COALESCE' }),
  },
  { when: /^the formula ends too early$/, say: () => ({ message: 'The formula is not finished' }) },
  { when: /^text is missing its closing quote$/, say: () => ({ message: 'A text needs a " at its end too' }) },
  { when: /^expected '\)'$/, say: () => ({ message: 'A closing bracket ) is missing' }) },
  {
    when: /^unexpected character '(.*)'$/,
    say: ([, c = '']) => {
      const instead = SIGNS[c];
      return { message: `“${c}” cannot be used here${instead !== undefined ? `; write ${instead}` : ''}`, instead };
    },
  },
  {
    when: /^unexpected text after the end of the formula$/,
    say: () => ({ message: 'Something is missing here, such as + or * between two values' }),
  },
  {
    when: /^(\w+) takes (.+) argument\(s\), (\d+) given$/,
    say: ([, f = '', n = '', given = '']) => ({
      message: `${f} needs ${n} values between its brackets, separated by commas; it has ${given}`,
    }),
  },
  { when: /depends on itself/, say: () => ({ message: 'A calculation cannot use its own result' }) },
  { when: /division by zero$/, say: () => ({ message: 'This record divides by zero' }) },
  {
    when: /cannot combine (\w+) with (\w+)$/,
    say: ([, a = '', b = '']) => ({ message: `This record mixes ${a} and ${b}, which cannot be added up` }),
  },
  { when: /an empty value/, say: () => ({ message: 'A field it uses is empty in this record' }) },
];

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What the engine says about a formula, for someone who does not program. */
export function plainProblem(message: string, names: readonly Named[]): Omit<FormulaProblem, 'start' | 'end'> {
  for (const { when, say } of TELL) {
    const m = when.exec(message);
    if (m) return say(m, names);
  }
  return { message: capital(message) };
}

/** Rounding to 2 as in a spreadsheet: here it rounds to a multiple of 2 and quietly spoils amounts. */
export function roundingMistakes(formula: string): FormulaProblem[] {
  return [...formula.matchAll(/\bROUND\s*\((?:[^()]|\([^()]*\))*,\s*(\d+)\s*\)/gi)].flatMap((m) => {
    const digits = m[1] ?? '';
    if (digits === '1' || Number(digits) > 6) return [];
    const at = m.index + m[0].lastIndexOf(digits);
    const instead = Number(digits) === 0 ? '1' : `0.${'0'.repeat(Number(digits) - 1)}1`;
    return [
      {
        message: `ROUND rounds to a multiple of its second value. For ${digits} decimals write ${instead}`,
        start: at,
        end: at + digits.length,
        instead,
      },
    ];
  });
}
