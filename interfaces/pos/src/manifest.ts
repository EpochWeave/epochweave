import { defineManifest } from '@ew/ui/interface-kit';

export default defineManifest({
  key: 'epochweave.pos',
  name: 'Point of sale',
  version: '1.0.0',
  summary: 'Press or scan items, add up the order, take payment',
  one: 'item',
  needs: {
    name: { label: 'Name', type: 'text', like: ['name', 'product', 'description', 'item', 'title'] },
    price: { label: 'Price', type: 'money', like: ['selling', 'price', 'rate', 'fee'] },
    group: { label: 'Grouped by', type: 'choice', optional: true, like: ['category', 'kind', 'department', 'group', 'type'] },
    stock: { label: 'How many are left', type: 'number', optional: true, counts: true, like: ['stock', 'left', 'hand', 'quantity', 'qty'] },
    photos: { label: 'Photo', type: 'photos', optional: true, like: ['photo', 'picture', 'image'] },
    code: { label: 'Code to search or scan', type: 'text', optional: true, like: ['code', 'sku', 'barcode'] },
  },
  options: {
    layout: {
      label: 'Layout',
      kind: 'choice',
      choices: { pictures: 'Pictures', names: 'Names', rows: 'Rows' },
      drawn: { pictures: 'grid', names: 'names', rows: 'rows' },
      start: 'pictures',
    },
    side: { label: 'Order is on the', kind: 'choice', choices: { left: 'Left', right: 'Right' }, start: 'right' },
    groups: { label: 'Show groups', kind: 'switch', start: true },
    button: { label: 'Main button', kind: 'words', start: 'Take payment' },
    customers: { label: 'Kinds of customer', kind: 'list', start: 'Eat in, Take away' },
    pays: { label: 'Ways to pay', kind: 'list', start: 'M-Pesa, Cash, Card' },
  },
  sends: {
    label: 'A sale',
    order: { price: 'price' },
    fields: {
      total: { label: 'Total', type: 'total', like: ['total', 'amount'] },
      customer: { label: 'Kind of customer', type: 'choice', from: 'customers', like: ['customer', 'kind', 'type'] },
      paid: { label: 'Paid by', type: 'choice', from: 'pays', like: ['paid', 'payment', 'method'] },
      items: { label: 'Items, as text', type: 'items', like: ['items', 'summary', 'details'] },
    },
  },
  rules: {
    when: { added: 'an item is added', total: 'the total is worked out', sent: 'payment is taken' },
    start: [
      { on: 'added', if: { field: 'need:stock', op: 'less', value: '1' }, do: 'stop', with: 'None left' },
      { on: 'sent', do: 'reduce', field: 'need:stock' },
    ],
  },
});
