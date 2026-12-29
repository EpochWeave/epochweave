import { describe, expect, it } from 'vitest';
import { interfaceManifestSchema, interfaceProblems, screenPropsSchema, type FieldProps, type InterfaceUse } from '../../src';

const manifest = interfaceManifestSchema.parse({
  key: 'acme.shelf',
  name: 'Shelf',
  version: '1.0.0',
  summary: 'Things on a shelf',
  one: 'thing',
  needs: {
    name: { label: 'Name', type: 'text' },
    price: { label: 'Price', type: 'money' },
    free: { label: 'On the shelf', type: 'state' },
    size: { label: 'Size', type: 'number', optional: true },
  },
  options: {
    ask: { label: 'Button', kind: 'words', start: 'Ask' },
    look: { label: 'Look', kind: 'choice', choices: { wide: 'Wide', tall: 'Tall' }, start: 'wide' },
  },
  sends: { label: 'A request', fields: { thing: { label: 'The thing', type: 'row' }, who: { label: 'Who', type: 'text' } } },
});
const f = (object: string, key: string, type: FieldProps['type']): FieldProps => ({ object, key, type, label: key });
const FIELDS = [
  f('shop.book', 'title', 'text'),
  f('shop.book', 'cost', 'money'),
  f('shop.book', 'lentTo', 'relation'),
  f('shop.loan', 'book', 'relation'),
  f('shop.loan', 'person', 'text'),
  f('shop.loan', 'due', 'date'),
];
const fieldsOf = (object: string): FieldProps[] => FIELDS.filter((x) => x.object === object);
const use: InterfaceUse = {
  key: 'acme.shelf',
  version: '1.0.0',
  object: 'shop.book',
  fields: { name: { field: 'title' }, price: { field: 'cost' }, free: { field: 'lentTo', is: '' } },
  options: { look: 'tall' },
  extra: [],
  rules: [],
  saves: { object: 'shop.loan', fields: { thing: 'book', who: 'person' } },
};

describe('interfaceProblems', () => {
  it('accepts a use whose needs are met by fields that fit', () => {
    expect(interfaceProblems(manifest, use, fieldsOf)).toEqual([]);
  });

  it('says what is missing, unknown or of the wrong kind', () => {
    const broken: InterfaceUse = {
      ...use,
      fields: { price: { field: 'title' }, free: { field: 'lentTo' }, size: { field: 'pages' }, colour: { field: 'title' } },
      options: { look: 'round', ask: true, sound: 'loud' },
      saves: { object: 'shop.loan', fields: { thing: 'due', who: 'nobody', when: 'due' } },
    };
    expect(interfaceProblems(manifest, broken, fieldsOf)).toEqual([
      '"Name" is not matched to a field',
      '"Price" needs a money; title is a text',
      'Say which value of lentTo means "On the shelf"',
      '"Size" is matched to "pages", which shop.book does not have',
      'Shelf does not ask for "colour"',
      '"Look" has no choice "round"',
      '"Button" has the wrong kind of value',
      'Shelf has no choice "sound"',
      '"The thing" cannot be kept in due',
      '"Who" is saved in "nobody", which shop.loan does not have',
      'Shelf does not send "when"',
    ]);
  });

  it('refuses rules that could not run', () => {
    const ruled = { ...manifest, rules: { when: { shown: 'one is shown' }, start: [] } };
    const rules = [
      { id: 'a', on: 'shown' as const, if: { field: 'pages', op: 'min' as const, value: 'many' }, do: 'hide' as const },
      { id: 'b', on: 'shown' as const, do: 'label' as const, with: ' ' },
      { id: 'c', on: 'total' as const, do: 'off' as const, with: '120' },
      { id: 'd', on: 'sent' as const, do: 'reduce' as const, field: 'title' },
    ];
    expect(interfaceProblems(ruled, { ...use, extra: ['colour'], rules }, fieldsOf)).toEqual([
      '"colour" is also shown, and shop.book does not have it',
      'A rule looks at "pages", which shop.book does not have',
      'A rule compares with something that is not a number',
      'A rule has nothing to say',
      'Shelf has no rule that does "off" there',
      'A rule takes off more than 100%',
      'Shelf has no rule that does "reduce" there',
      'A rule changes "title", which it cannot',
    ]);
  });
});

describe('screenPropsSchema', () => {
  const tiles = { id: 'things', kind: 'tiles', object: 'shop.book' };
  it('takes blocks or an interface, not both and not neither', () => {
    expect(screenPropsSchema.safeParse({ name: 'Shelf', elements: [], interface: use }).success).toBe(true);
    expect(screenPropsSchema.safeParse({ name: 'Till', elements: [tiles] }).success).toBe(true);
    expect(screenPropsSchema.safeParse({ name: 'Both', elements: [tiles], interface: use }).success).toBe(false);
    expect(screenPropsSchema.safeParse({ name: 'Neither', elements: [] }).success).toBe(false);
  });
});
