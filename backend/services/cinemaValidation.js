'use strict';

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;

const TEXT_RULES = Object.freeze({
  name: { min: 3, max: 100 },
  address: { min: 1, max: 300 },
  district: { min: 1, max: 100 },
  city: { min: 1, max: 100 },
  phone: { min: 0, max: 16 },
  email: { min: 0, max: 254 },
  openingTime: { min: 0, max: 5 },
  closingTime: { min: 0, max: 5 },
  description: { min: 0, max: 1000 },
});

const EDITABLE_FIELDS = Object.freeze([
  ...Object.keys(TEXT_RULES),
  'latitude',
  'longitude',
]);

const allowedFields = new Set(EDITABLE_FIELDS);

class CinemaValidationError extends Error {
  constructor(errors) {
    super('Invalid cinema information.');
    this.name = 'CinemaValidationError';
    this.statusCode = 400;
    this.code = 'INVALID_CINEMA_INFORMATION';
    this.errors = errors;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return (
    prototype === Object.prototype ||
    prototype === null
  );
}

function validateCinemaInformation(body) {
  if (!isPlainObject(body)) {
    throw new CinemaValidationError([
      {
        field: 'body',
        message: 'Request body must be an object.',
      },
    ]);
  }

  const errors = [];
  const data = {};

  function addError(field, message) {
    errors.push({ field, message });
  }

  for (const field of Object.keys(body)) {
    if (!allowedFields.has(field)) {
      addError(field, 'Field is not editable.');
    }
  }

  for (const [field, rules] of Object.entries(TEXT_RULES)) {
    if (!Object.hasOwn(body, field)) {
      addError(field, 'Field is required.');
      continue;
    }

    const rawValue = body[field];

    if (typeof rawValue !== 'string') {
      addError(field, 'Value must be a string.');
      continue;
    }

    const value = rawValue.trim();

    if (value.length < rules.min) {
      addError(
        field,
        `Minimum length is ${rules.min}.`
      );
      continue;
    }

    if (value.length > rules.max) {
      addError(
        field,
        `Maximum length is ${rules.max}.`
      );
      continue;
    }

    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) {
      addError(field, 'Invalid control characters.');
      continue;
    }

    if (
      field !== 'description' &&
      /[\r\n\t]/u.test(value)
    ) {
      addError(field, 'Value must be a single line.');
      continue;
    }

    data[field] = field === 'email'
      ? value.toLowerCase()
      : value;
  }

  const coordinateRules = {
    latitude: { min: -90, max: 90 },
    longitude: { min: -180, max: 180 },
  };

  for (const [field, rules] of Object.entries(coordinateRules)) {
    if (!Object.hasOwn(body, field)) {
      addError(field, 'Field is required.');
      continue;
    }

    const value = body[field];

    if (value === null) {
      data[field] = null;
      continue;
    }

    if (
      typeof value !== 'number' ||
      !Number.isFinite(value)
    ) {
      addError(
        field,
        'Value must be a finite number or null.'
      );
      continue;
    }

    if (value < rules.min || value > rules.max) {
      addError(
        field,
        `Value must be between ${rules.min} and ${rules.max}.`
      );
      continue;
    }

    data[field] = value;
  }

  if (
    data.phone &&
    !PHONE_PATTERN.test(data.phone)
  ) {
    addError('phone', 'Invalid phone number.');
  }

  if (
    data.email &&
    !EMAIL_PATTERN.test(data.email)
  ) {
    addError('email', 'Invalid email address.');
  }

  for (const field of ['openingTime', 'closingTime']) {
    if (data[field] && !TIME_PATTERN.test(data[field])) {
      addError(field, 'Time must use HH:mm format.');
    }
  }

  if (
    Object.hasOwn(data, 'latitude') &&
    Object.hasOwn(data, 'longitude') &&
    (data.latitude === null) !==
      (data.longitude === null)
  ) {
    addError(
      'latitude',
      'Latitude and longitude must be provided together.'
    );
  }

  if (
    Object.hasOwn(data, 'openingTime') &&
    Object.hasOwn(data, 'closingTime')
  ) {
    const hasOpening = data.openingTime !== '';
    const hasClosing = data.closingTime !== '';

    if (hasOpening !== hasClosing) {
      addError(
        'openingTime',
        'Opening and closing times must be provided together.'
      );
    }

    if (
      hasOpening &&
      hasClosing &&
      data.openingTime === data.closingTime
    ) {
      addError(
        'closingTime',
        'Opening and closing times must be different.'
      );
    }
  }

  if (errors.length > 0) {
    throw new CinemaValidationError(errors);
  }

  return data;
}

module.exports = {
  EDITABLE_FIELDS,
  CinemaValidationError,
  validateCinemaInformation,
};