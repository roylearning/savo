import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClipDuration,
  estimateFileSizeMB,
  extractYouTubeVideoId,
  filterHistoryRecords,
  formatDuration,
  formatFileSize,
  parseDurationInput,
  parseMediaUrl,
  sanitizeFilename,
} from './mediaParser';
import type { DownloadRecord } from '../types/savo';

test('parseMediaUrl detects major video platforms and validates empty input', () => {
  const empty = parseMediaUrl('   ');
  assert.equal(empty.valid, false);
  assert.ok(empty.reason);

  const yt = parseMediaUrl('https://youtu.be/abc123');
  assert.equal(yt.valid, true);
  assert.equal(yt.platform, 'youtube');
  assert.equal(yt.platformName, 'YouTube');

  const vimeo = parseMediaUrl('vimeo.com/987654321');
  assert.equal(vimeo.valid, true);
  assert.equal(vimeo.platform, 'vimeo');
  assert.equal(vimeo.platformName, 'Vimeo');

  const bad = parseMediaUrl('not a url');
  assert.equal(bad.valid, false);
});

test('formatDuration handles seconds, minutes, and hours cleanly', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(3723), '1:02:03');
  assert.equal(formatDuration(-10), '00:00');
});

test('estimateFileSizeMB scales between video resolutions and audio formats', () => {
  const uhd = estimateFileSizeMB({
    durationSec: 120,
    mode: 'video',
    resolution: '4K',
    videoFormat: 'MP4',
    audioFormat: 'FLAC',
  });
  const hd = estimateFileSizeMB({
    durationSec: 120,
    mode: 'video',
    resolution: '1080p',
    videoFormat: 'MP4',
    audioFormat: 'FLAC',
  });
  const webm = estimateFileSizeMB({
    durationSec: 120,
    mode: 'video',
    resolution: '1080p',
    videoFormat: 'WebM',
    audioFormat: 'FLAC',
  });
  const mp3 = estimateFileSizeMB({
    durationSec: 120,
    mode: 'audio',
    resolution: '1080p',
    videoFormat: 'MP4',
    audioFormat: 'MP3',
  });
  assert.ok(uhd > hd);
  assert.ok(hd > webm);
  assert.ok(webm > mp3);
  assert.equal(formatFileSize(1536), '1.50 GB');
});

test('computeClipDuration clamps out-of-range inputs safely', () => {
  assert.equal(computeClipDuration(12, 45, 120), 33);
  assert.equal(computeClipDuration(80, 40, 120), 0);
  assert.equal(computeClipDuration(-5, 200, 120), 120);
});

test('filterHistoryRecords filters by kind and text query', () => {
  const sample: DownloadRecord[] = [
    {
      id: '1',
      videoId: 'v1',
      url: 'https://youtube.com/watch?v=1',
      title: 'Midnight Tokyo Expressway',
      platformName: 'YouTube',
      thumbnail: '/a.jpg',
      mode: 'video',
      qualityLabel: '4K',
      format: 'MP4',
      sizeMB: 620,
      durationSec: 258,
      kind: 'video',
      status: 'completed',
      downloadedAt: 'Today',
    },
    {
      id: '2',
      videoId: 'v2',
      url: 'https://vimeo.com/2',
      title: 'Analog Tape Mastering',
      platformName: 'Vimeo',
      thumbnail: '/b.jpg',
      mode: 'audio',
      qualityLabel: 'Lossless',
      format: 'FLAC',
      sizeMB: 42,
      durationSec: 310,
      kind: 'audio',
      status: 'synced',
      downloadedAt: 'Yesterday',
    },
  ];

  assert.equal(filterHistoryRecords(sample, '', 'all').length, 2);
  assert.equal(filterHistoryRecords(sample, '', 'audio').length, 1);
  assert.equal(filterHistoryRecords(sample, 'tokyo', 'all')[0].id, '1');
  assert.equal(filterHistoryRecords(sample, 'missing', 'all').length, 0);
});

test('extractYouTubeVideoId parses standard, short, embed, live, and shorts URLs', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=yfHDJWWm0LE&feature=share'), 'yfHDJWWm0LE');
  assert.equal(extractYouTubeVideoId('https://youtu.be/yfHDJWWm0LE?si=abc'), 'yfHDJWWm0LE');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/yfHDJWWm0LE'), 'yfHDJWWm0LE');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/live/DsT5ukdmwcs'), 'DsT5ukdmwcs');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/embed/aqz-KE-bpKQ'), 'aqz-KE-bpKQ');
  assert.equal(extractYouTubeVideoId('https://vimeo.com/884120947'), null);
  assert.equal(extractYouTubeVideoId('https://youtube.com/watch?v=bad'), null);
});

test('parseDurationInput parses SS, MM:SS, HH:MM:SS and rejects invalid values', () => {
  assert.equal(parseDurationInput('0'), 0);
  assert.equal(parseDurationInput('45'), 45);
  assert.equal(parseDurationInput('01:30'), 90);
  assert.equal(parseDurationInput('12:05'), 725);
  assert.equal(parseDurationInput('1:02:03'), 3723);
  assert.equal(parseDurationInput('01:15:30'), 4530);
  assert.equal(parseDurationInput('  02:15  '), 135);
  // Invalid inputs
  assert.equal(parseDurationInput(''), null);
  assert.equal(parseDurationInput('-10'), null);
  assert.equal(parseDurationInput('01:75'), null);
  assert.equal(parseDurationInput('1:65:00'), null);
  assert.equal(parseDurationInput('abc'), null);
  assert.equal(parseDurationInput('1:2:3:4'), null);
});

test('sanitizeFilename produces safe lowercase slugs', () => {
  assert.equal(sanitizeFilename('Midnight Tokyo: Rain & Light (4K)!', 'MP4'), 'midnight-tokyo-rain-light-4k.mp4');
});
