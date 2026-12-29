import { defineManifest } from '@ew/ui/interface-kit';

export default defineManifest({
  key: 'epochweave.building',
  name: 'Building',
  version: '1.0.0',
  summary: 'Look at the building, pick what is free, ask for it',
  one: 'place',
  needs: {
    name: { label: 'Name of the place', type: 'text', like: ['no', 'number', 'tag', 'name', 'code'] },
    level: { label: 'Floor', type: 'number', like: ['floor', 'storey', 'level'] },
    price: { label: 'Price', type: 'money', like: ['rent', 'fee', 'price', 'rate'] },
    size: { label: 'Size', type: 'number', optional: true, like: ['bed', 'room', 'size', 'area'], hint: 'Draws bigger places wider' },
    free: {
      label: 'Free to book',
      type: 'state',
      like: ['status', 'state', 'rented', 'taken', 'tenant'],
      yes: ['empty', 'vacant', 'free', 'available'],
    },
  },
  options: {
    drawn: { label: 'Drawn as', kind: 'choice', choices: { flats: 'Flats', lockers: 'Lockers' }, start: 'flats' },
    sizeWord: { label: 'Word for size', kind: 'words', start: 'bedroom' },
    per: { label: 'Price is for', kind: 'words', start: 'a month' },
    ask: { label: 'Button', kind: 'words', start: 'Book a viewing' },
    budget: { label: 'Let people set a budget', kind: 'switch', start: true },
  },
  sends: {
    label: 'A booking',
    fields: {
      place: { label: 'The place', type: 'row', like: ['place', 'house', 'unit', 'locker'] },
      person: { label: 'Who is asking', type: 'text', like: ['name', 'customer', 'visitor', 'person'] },
      phone: { label: 'Phone', type: 'phone', like: ['phone', 'mobile'] },
      day: { label: 'Day', type: 'date', like: ['day', 'date', 'from'] },
    },
  },
});
