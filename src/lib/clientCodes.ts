// How the client codes sound, as the owner says them. Used by the dog's voice and, on the server,
// to understand a dictated code. A new code that is not a normal word: add it here.
export const CODE_SOUNDS: Record<string, string> = {
  HELIX: 'хеликс', NUG: 'нуг', FAYZ: 'файз', C: 'си', A: 'а', ABU: 'абу', BOSS: 'босс', DONE: 'дан', GP: 'джи пи',
  JAKO: 'джако', KAYBEK: 'кайбек', LION: 'лайон', MAP: 'мап', 'P-SH': 'пи шэ', TAMANI: 'тамани', TARKIS: 'таркис',
  TJ: 'ти джей', YER: 'йер', FLY: 'флай', MUZ: 'муз', OMEGA: 'омега',
};

let plain = false;
/** The English voice reads the codes as they are written. */
export const asWritten = (on: boolean) => { plain = on; };
/** «TJ-181» → «ти джей 181». Codes not in the list stay as they are. */
export function sayCode(code: string): string {
  if (plain) return code.trim();
  const c = code.trim().toUpperCase().replace(/С/g, 'C'); // one code is typed with the Russian С
  if (CODE_SOUNDS[c]) return CODE_SOUNDS[c];
  const m = c.match(/^([A-Z]+)-?(\d+)$/);
  return m && CODE_SOUNDS[m[1]] ? `${CODE_SOUNDS[m[1]]} ${m[2]}` : code.trim();
}

/** The same inside a sentence: codes with a number and the known word codes. */
export const sayCodes = (text: string) => text.replace(/(?<![\p{L}\d-])(?:[A-ZС]+-?\d+|[A-Z]+(?:-[A-Z]+)?)(?![\p{L}\d-])/gu, w => sayCode(w));
