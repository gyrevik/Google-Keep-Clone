// Prints a random sync key (about 138 bits), in groups so it can be typed on a phone.
import { randomInt } from 'node:crypto';

const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no i, l, o, 0, 1
const chars = Array.from({ length: 28 }, () => letters[randomInt(letters.length)]).join('');
console.log(chars.match(/.{4}/g).join('-'));
