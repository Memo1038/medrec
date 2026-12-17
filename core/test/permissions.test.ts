import { describe, it, expect } from 'vitest';
import { canAppend, type EventType, type Role } from '../src/index';

const table: [Role, EventType, boolean][] = [
  ['doctor', 'med_add', true],
  ['doctor', 'med_stop', true],
  ['doctor', 'lab_add', true],
  ['doctor', 'note_correction', true],
  ['doctor', 'dose_log', false],
  ['patient', 'dose_log', true],
  ['patient', 'note_correction', true],
  ['patient', 'med_add', false],
  ['patient', 'med_stop', false],
  ['patient', 'lab_add', false],
];

describe('canAppend', () => {
  it.each(table)('%s + %s => %s', (role, type, expected) => {
    expect(canAppend(role, type)).toBe(expected);
  });
  it('rejects unknown role or type', () => {
    expect(canAppend('admin' as Role, 'med_add')).toBe(false);
    expect(canAppend('doctor', 'delete_all' as EventType)).toBe(false);
  });
});
