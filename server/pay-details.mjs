import { PAY_DETAIL_FIELDS } from './db.mjs';

const RULES = {
  bank_account: [/^\d{9,18}$/, 'Bank account number must be 9 to 18 digits.'],
  bank_ifsc: [/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC must be 11 characters, such as SBIN0001234.'],
  pan: [/^[A-Z]{5}\d{4}[A-Z]$/, 'PAN must be 10 characters, such as ABCDE1234F.'],
  uan: [/^\d{12}$/, 'UAN must be 12 digits.'],
  esi_number: [/^\d{10}$/, 'ESI number must be 10 digits.']
};

/** Bank and statutory numbers from a request, tidied. A field left out keeps its saved value. */
export function readPayDetails(body, existing = null) {
  return Object.fromEntries(
    PAY_DETAIL_FIELDS.map((field) => {
      if (body[field] === undefined) return [field, existing?.[field] ?? ''];
      const text = String(body[field] ?? '').trim();
      return [field, field === 'bank_name' ? text.slice(0, 80) : text.replace(/[\s-]/g, '').toUpperCase()];
    })
  );
}

export function checkPayDetails(data) {
  const errors = [];
  for (const [field, [pattern, message]] of Object.entries(RULES)) {
    if (data[field] && !pattern.test(data[field])) errors.push(message);
  }
  if (Boolean(data.bank_account) !== Boolean(data.bank_ifsc)) {
    errors.push('Enter the bank account number and its IFSC together.');
  }
  return errors;
}
