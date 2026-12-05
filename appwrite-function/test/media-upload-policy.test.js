'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MEDIA_UPLOAD_LIMITS,
  validateMediaUpload,
  checkMediaStorageCapacity
} = require('../media-upload-policy');

test('accepts a supported MP4 within the pilot file limit', () => {
  const result = validateMediaUpload({
    fileName: 'community-video.mp4',
    contentType: 'video/mp4',
    sizeBytes: 20 * 1024 * 1024
  });
  assert.equal(result.allowed, true);
  assert.equal(result.code, 'PREFLIGHT_VALID');
});

test('rejects non-MP4 formats and unsafe file names', () => {
  assert.equal(validateMediaUpload({
    fileName: 'movie.mov', contentType: 'video/quicktime', sizeBytes: 100
  }).code, 'UNSUPPORTED_FILE_EXTENSION');

  assert.equal(validateMediaUpload({
    fileName: '../movie.mp4', contentType: 'video/mp4', sizeBytes: 100
  }).code, 'INVALID_FILE_NAME');
});

test('rejects invalid and oversized file lengths', () => {
  assert.equal(validateMediaUpload({
    fileName: 'movie.mp4', contentType: 'video/mp4', sizeBytes: 0
  }).code, 'INVALID_FILE_SIZE');

  assert.equal(validateMediaUpload({
    fileName: 'movie.mp4',
    contentType: 'video/mp4',
    sizeBytes: MEDIA_UPLOAD_LIMITS.maxFileBytes + 1
  }).code, 'FILE_TOO_LARGE');
});

test('allows storage reservations that stay below creator and global caps', () => {
  const result = checkMediaStorageCapacity({
    currentTotalBytes: 2 * 1024 ** 3,
    currentCreatorBytes: 100 * 1024 ** 2,
    requestedBytes: 50 * 1024 ** 2
  });
  assert.equal(result.allowed, true);
  assert.equal(result.remainingTotalBytes, MEDIA_UPLOAD_LIMITS.maxTotalBytes - 2 * 1024 ** 3 - 50 * 1024 ** 2);
});

test('fails closed when creator or global storage caps would be exceeded', () => {
  assert.equal(checkMediaStorageCapacity({
    currentTotalBytes: 0,
    currentCreatorBytes: MEDIA_UPLOAD_LIMITS.maxCreatorBytes,
    requestedBytes: 1
  }).code, 'CREATOR_QUOTA_EXCEEDED');

  assert.equal(checkMediaStorageCapacity({
    currentTotalBytes: MEDIA_UPLOAD_LIMITS.maxTotalBytes,
    currentCreatorBytes: 0,
    requestedBytes: 1
  }).code, 'GLOBAL_QUOTA_EXCEEDED');
});

test('rejects malformed quota state instead of assuming capacity', () => {
  assert.equal(checkMediaStorageCapacity({
    currentTotalBytes: -1,
    currentCreatorBytes: 0,
    requestedBytes: 1
  }).code, 'INVALID_QUOTA_STATE');
});
