'use strict';

const ERROR_CODES = Object.freeze({
  AUTH_EXPIRED: 'auth_expired',
  AUTH_INVALID: 'auth_invalid',
  UPSTREAM_5XX: 'upstream_5xx',
  BAD_REQUEST: 'bad_request',
  INTERNAL_ERROR: 'internal_error',
});

function wrapData(data, meta = {}) {
  return {
    data,
    meta: {
      total: Array.isArray(data) ? data.length : undefined,
      source: 'grafana',
      ...meta,
    },
  };
}

function wrapError(code, message, hint) {
  const error = { code, message };
  if (hint) error.hint = hint;
  return { error };
}

module.exports = { ERROR_CODES, wrapData, wrapError };
