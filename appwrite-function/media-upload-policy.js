'use strict';

// FundB Media pilot preflight policy only.
// This module does not create upload URLs, reserve quota, or connect to storage.
// A future server handler must re-check and atomically reserve quota before upload.

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

const MEDIA_UPLOAD_LIMITS = Object.freeze({
  maxFileBytes: 500 * MiB,
  maxCreatorBytes: 1 * GiB,
  maxTotalBytes: 8 * GiB,
  allowedContentTypes: Object.freeze(['video/mp4'])
});

function invalid(code) {
  return Object.freeze({ allowed: false, code });
}

function validateMediaUpload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return invalid('INVALID_UPLOAD_REQUEST');
  }

  const fileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  const contentType = typeof input.contentType === 'string'
    ? input.contentType.trim().toLowerCase()
    : '';
  const sizeBytes = input.sizeBytes;

  if (!fileName || fileName.length > 180 || /[\\/\\u0000-\\u001f]/.test(fileName)) {
    return invalid('INVALID_FILE_NAME');
  }
  if (!/\\.mp4$/i.test(fileName)) {
    return invalid('UNSUPPORTED_FILE_EXTENSION');
  }
  if (!MEDIA_UPLOAD_LIMITS.allowedContentTypes.includes(contentType)) {
    return invalid('UNSUPPORTED_MEDIA_TYPE');
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return invalid('INVALID_FILE_SIZE');
  }
  if (sizeBytes > MEDIA_UPLOAD_LIMITS.maxFileBytes) {
    return invalid('FILE_TOO_LARGE');
  }

  return Object.freeze({
    allowed: true,
    code: 'PREFLIGHT_VALID',
    sizeBytes,
    contentType: 'video/mp4'
  });
}

function checkMediaStorageCapacity(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return invalid('INVALID_QUOTA_STATE');
  }

  const { currentTotalBytes, currentCreatorBytes, requestedBytes } = input;
  for (const value of [currentTotalBytes, currentCreatorBytes, requestedBytes]) {
    if (!Number.isSafeInteger(value) || value < 0) return invalid('INVALID_QUOTA_STATE');
  }
  if (requestedBytes === 0) return invalid('INVALID_RESERVATION_SIZE');
  if (requestedBytes > MEDIA_UPLOAD_LIMITS.maxFileBytes) return invalid('FILE_TOO_LARGE');

  const projectedTotalBytes = currentTotalBytes + requestedBytes;
  const projectedCreatorBytes = currentCreatorBytes + requestedBytes;
  if (!Number.isSafeInteger(projectedTotalBytes) || !Number.isSafeInteger(projectedCreatorBytes)) {
    return invalid('QUOTA_CALCULATION_OVERFLOW');
  }
  if (projectedCreatorBytes > MEDIA_UPLOAD_LIMITS.maxCreatorBytes) {
    return invalid('CREATOR_QUOTA_EXCEEDED');
  }
  if (projectedTotalBytes > MEDIA_UPLOAD_LIMITS.maxTotalBytes) {
    return invalid('GLOBAL_QUOTA_EXCEEDED');
  }

  return Object.freeze({
    allowed: true,
    code: 'CAPACITY_AVAILABLE',
    projectedTotalBytes,
    projectedCreatorBytes,
    remainingTotalBytes: MEDIA_UPLOAD_LIMITS.maxTotalBytes - projectedTotalBytes,
    remainingCreatorBytes: MEDIA_UPLOAD_LIMITS.maxCreatorBytes - projectedCreatorBytes
  });
}

module.exports = {
  MEDIA_UPLOAD_LIMITS,
  validateMediaUpload,
  checkMediaStorageCapacity
};
