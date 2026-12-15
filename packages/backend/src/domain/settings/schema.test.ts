import { describe, it, expect } from 'vitest';
import { normalizeSettings, defaultSettings } from './schema.js';

describe('settings schema', () => {
  it('drops unknown keys', () => {
    const s = normalizeSettings({ nonsense_key: 'x', enabled: false });
    expect('nonsense_key' in s).toBe(false);
    expect(s.enabled).toBe(false);
  });

  it('clamps out-of-range integers', () => {
    expect(normalizeSettings({ max_message_length: 999999 }).max_message_length).toBe(8000);
    expect(normalizeSettings({ max_message_length: 1 }).max_message_length).toBe(100);
    expect(normalizeSettings({ panel_width: 100 }).panel_width).toBe(280);
  });

  it('falls back on bad enum', () => {
    expect(normalizeSettings({ theme: 'rainbow' }).theme).toBe('auto');
    expect(normalizeSettings({ launcher_position: 'middle' }).launcher_position).toBe(
      'bottom-right',
    );
  });

  it('rejects bad hex colours by falling back', () => {
    expect(normalizeSettings({ primary_color: 'notacolor' }).primary_color).toBe('#2563eb');
    expect(normalizeSettings({ primary_color: '#abc' }).primary_color).toBe('#abc');
  });

  it('strips </style> and @import from custom_css', () => {
    const s = normalizeSettings({
      custom_css: '.x{}</style><script>@import url(evil);',
    });
    expect(s.custom_css).not.toContain('</style>');
    expect(s.custom_css).not.toContain('@import');
  });

  it('caps quick_replies at 5', () => {
    const s = normalizeSettings({ quick_replies: ['1', '2', '3', '4', '5', '6', '7'] });
    expect(s.quick_replies).toHaveLength(5);
  });

  it('defaults to keyword-only (embeddings disabled)', () => {
    expect(defaultSettings().embeddings_enabled).toBe(false);
  });
});
