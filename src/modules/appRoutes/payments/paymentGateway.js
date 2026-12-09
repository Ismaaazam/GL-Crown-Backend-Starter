// ─────────────────────────────────────────────────────────────────────────────
// Dummy card gateway: behaves like a real one so the whole flow (lock → pay → sold /
// declined / expired) works end to end. Replace charge() with a real provider later;
// nothing else has to change (it returns the same result shape).
//
//   - The card is checked like a real gateway does: number (Luhn), expiry, CVC, name.
//   - A short processing delay, like a real network call.
//   - Test cards decide the outcome (TEST_CARDS below). Not shown in the portal.
//     Any other valid card number succeeds.
//   - Only brand + last 4 digits ever leave this file. The number and CVC are never
//     stored or logged.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "crypto";
import { monthHasEnded } from "../../../utils/time.js";

export const PROVIDER = "dummy";
const PROCESSING_MS = 1200;

// Outcome per test card number
const TEST_CARDS = {
  "4242424242424242": { ok: true },
  "5555555555554444": { ok: true },
  "4000000000000002": { ok: false, code: "card_declined", message: "Your card was declined." },
  "4000000000009995": { ok: false, code: "insufficient_funds", message: "Your card has insufficient funds." },
  "4000000000000069": { ok: false, code: "expired_card", message: "Your card has expired." },
  "4000000000000127": { ok: false, code: "incorrect_cvc", message: "Your card's security code is incorrect." },
};

const BRANDS = [
  { brand: "Visa", pattern: /^4/, cvc: 3 },
  { brand: "Mastercard", pattern: /^(5[1-5]|2[2-7])/, cvc: 3 },
  { brand: "American Express", pattern: /^3[47]/, cvc: 4 },
  { brand: "Discover", pattern: /^6(011|5)/, cvc: 3 },
];

const luhnOk = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
};

// Checks the card like a gateway's form validation.
// Returns { card: { digits, brand, last4, holder } } or { fields: { cardNumber?, expiry?, cvc?, cardHolder? } }
export const checkCard = ({ cardNumber, expiry, cvc, cardHolder }) => {
  const fields = {};
  const digits = String(cardNumber ?? "").replace(/[\s-]/g, "");
  const brand = BRANDS.find((b) => b.pattern.test(digits));

  if (!/^\d{12,19}$/.test(digits) || !luhnOk(digits)) fields.cardNumber = "Enter a valid card number";
  else if (!brand) fields.cardNumber = "This card type isn't accepted. Use Visa, Mastercard, American Express or Discover";

  const match = /^(\d{2})\s*\/\s*(\d{2})$/.exec(String(expiry ?? "").trim());
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) fields.expiry = "Enter the expiry date as MM/YY";
  else if (monthHasEnded(2000 + Number(match[2]), Number(match[1]))) fields.expiry = "This card has expired";

  const cvcLength = brand?.cvc ?? 3;
  if (!new RegExp(`^\\d{${cvcLength}}$`).test(String(cvc ?? ""))) fields.cvc = `Enter the ${cvcLength}-digit security code`;

  const holder = String(cardHolder ?? "").trim();
  if (holder.length < 2) fields.cardHolder = "Enter the name on the card";

  if (Object.keys(fields).length) return { fields };
  return { card: { digits, brand: brand.brand, last4: digits.slice(-4), holder: holder.slice(0, 100) } };
};

// Charge a checked card. Always resolves (a decline is a result, not an error):
//   { ok: true,  paymentRef, brand, last4 }
//   { ok: false, paymentRef, brand, last4, code, message }
export const charge = async ({ card }) => {
  await new Promise((resolve) => setTimeout(resolve, PROCESSING_MS));
  const paymentRef = `pay_${crypto.randomBytes(12).toString("hex")}`;
  const outcome = TEST_CARDS[card.digits] ?? { ok: true };
  return { ...outcome, paymentRef, brand: card.brand, last4: card.last4 };
};
