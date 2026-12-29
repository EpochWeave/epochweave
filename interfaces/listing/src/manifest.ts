import { defineManifest } from '@ew/ui/interface-kit';

export default defineManifest({
  key: 'epochweave.listing',
  name: 'Listing and visits',
  version: '1.0.0',
  summary: 'Browse with photos and filters, open one, and book a day and a time',
  one: 'place',
  needs: {
    title: { label: 'Name', type: 'text', like: ['name', 'title', 'no', 'number', 'code'] },
    photos: { label: 'Photos', type: 'photos', optional: true, like: ['photo', 'picture', 'image'] },
    price: { label: 'Price', type: 'money', like: ['rent', 'price', 'rate', 'fee', 'cost'] },
    place: { label: 'Place', type: 'text', optional: true, like: ['estate', 'area', 'location', 'building', 'town', 'place'] },
    size: { label: 'Size', type: 'number', optional: true, like: ['bed', 'seat', 'size', 'capacity', 'room'] },
  },
  options: {
    layout: {
      label: 'Layout',
      kind: 'choice',
      choices: { gallery: 'Gallery', list: 'List', split: 'Split' },
      drawn: { gallery: 'grid', list: 'rows', split: 'split' },
      start: 'gallery',
    },
    pictures: { label: 'Show photos', kind: 'switch', start: true },
    filters: { label: 'Show filters', kind: 'switch', start: true },
    button: { label: 'Main button', kind: 'words', start: 'Book a visit' },
    per: { label: 'After the price', kind: 'words', start: 'a month' },
    times: { label: 'Times people can pick', kind: 'list', start: '9:00, 10:30, 12:00, 14:00, 15:30, 17:00' },
  },
  sends: {
    label: 'A booking',
    fields: {
      place: { label: 'What they booked', type: 'row', like: ['house', 'room', 'place', 'unit'] },
      person: { label: 'Name', type: 'text', like: ['name', 'visitor', 'customer', 'person', 'guest'] },
      phone: { label: 'Phone', type: 'phone', like: ['phone', 'mobile'] },
      day: { label: 'Day', type: 'date', like: ['day', 'date', 'on'] },
      time: { label: 'Time', type: 'time', from: 'times', like: ['time', 'hour', 'at'] },
    },
    once: ['place', 'day', 'time'],
  },
  rules: { when: { shown: 'one is shown', sent: 'someone books' } },
});
