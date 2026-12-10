"use strict";

// Supported ISO 4217 currency codes for this MVP. This is an explicit subset,
// not a claim to contain every currency or every historical code.
const SUPPORTED_CURRENCIES = new Set([
  "AED", "AMD", "AUD", "AZN", "BDT", "BGN", "BHD", "BRL", "BYN", "CAD",
  "CHF", "CNY", "CZK", "DKK", "EGP", "EUR", "GBP", "GEL", "HKD", "HUF",
  "IDR", "ILS", "INR", "ISK", "JPY", "KGS", "KRW", "KWD", "KZT", "LKR",
  "MAD", "MXN", "MYR", "NOK", "NPR", "NZD", "OMR", "PHP", "PKR", "PLN",
  "QAR", "RON", "RSD", "RUB", "SAR", "SEK", "SGD", "THB", "TJS", "TRY",
  "UAH", "USD", "UZS", "VND", "ZAR"
]);

function normalizeSupportedCurrency(value) {
  const currency = String(value || "").trim().toUpperCase();
  if (!SUPPORTED_CURRENCIES.has(currency)) {
    const error = new Error("currency must be a supported ISO 4217 code");
    error.code = "INVALID_CURRENCY";
    error.statusCode = 400;
    throw error;
  }
  return currency;
}

module.exports = { SUPPORTED_CURRENCIES, normalizeSupportedCurrency };
