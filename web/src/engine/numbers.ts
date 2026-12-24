/**
 * A number someone typed or pasted: "60", "1,200", "1 200" or full-width digits.
 * "1,5" and "12,34" are left out, because dropping the comma would turn them into other numbers.
 */
export function readNumber(text: string, decimals = false) {
  const plain = text.normalize('NFKC').trim()
  const [, whole, part = ''] = /^([1-9]\d{0,2}(?:(?:,\d{3})+|(?: \d{3})+)|\d*)(\.\d*)?$/u.exec(plain) ?? []
  if (whole === undefined || !/\d/u.test(plain) || (!decimals && (!whole || /[1-9]/u.test(part)))) return undefined
  return Number(whole.replace(/[, ]/gu, '') + part)
}
