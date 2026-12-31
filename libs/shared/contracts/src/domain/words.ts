/** A noun with its article: "a visit", "an attendant", "a unit", "an hour". */
export function withArticle(noun: string): string {
  const an = /^(?!uni(?!n)|use|util|eu|one\b|once)[aeiou]|^(hour|honest|honou?r|heir)/i.test(noun);
  return `${an ? 'an' : 'a'} ${noun}`;
}
