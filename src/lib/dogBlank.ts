import type { DogAction, DogLine } from './dogActions';

/** An action with nothing in it: the AI and the site fill only what they need. */
export const BLANK: DogAction = {
  type: 'open_order', id: '', article: '', brand: '', description: '', origin: '', uom: 'PCS', price: 0, currency: 'AED', client: '', text: '', date: '', name: '', phones: '', country: '',
  confirmed: false, status: '', on: true, supplier: '', percent: 0, zone: '', order_type: '', lines: [],
};
export const BLANK_LINE: DogLine = { article: '', brand: '', description: '', quantity: 0, supplier: '', buy: 0, sale: 0 };
