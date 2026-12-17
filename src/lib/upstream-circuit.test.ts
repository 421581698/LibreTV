import { describe, expect, it } from 'vitest';
import { UpstreamCircuit } from './upstream-circuit';

const make = () => new UpstreamCircuit('test-upstream', { threshold: 3, baseCooldownMs: 1000, maxCooldownMs: 8000 });

describe('UpstreamCircuit', () => {
  it('stays closed while failures are below the threshold', () => {
    const circuit = make();
    circuit.recordFailure(0);
    circuit.recordFailure(0);
    expect(circuit.phase(0)).toBe('closed');
    expect(circuit.allow(0)).toBe(true);
  });

  it('opens after the threshold and fails fast for the cooldown window', () => {
    const circuit = make();
    circuit.recordFailure(0);
    circuit.recordFailure(0);
    circuit.recordFailure(0);
    expect(circuit.phase(0)).toBe('open');
    expect(circuit.allow(0)).toBe(false);
    expect(circuit.allow(999)).toBe(false);
    expect(circuit.retryAfterSeconds(0)).toBe(1);
  });

  it('moves to half-open after the cooldown and lets exactly one probe through', () => {
    const circuit = make();
    for (let i = 0; i < 3; i++) circuit.recordFailure(0);
    expect(circuit.phase(1000)).toBe('half-open');
    expect(circuit.allow(1000)).toBe(true);
    expect(circuit.allow(1000)).toBe(false);
  });

  it('closes again after a successful probe', () => {
    const circuit = make();
    for (let i = 0; i < 3; i++) circuit.recordFailure(0);
    expect(circuit.allow(1000)).toBe(true);
    circuit.recordSuccess();
    expect(circuit.phase(1000)).toBe('closed');
    expect(circuit.allow(1000)).toBe(true);
  });

  it('doubles the cooldown on a failed probe up to the ceiling', () => {
    const circuit = make();
    for (let i = 0; i < 3; i++) circuit.recordFailure(0);
    // First window: baseCooldownMs.
    expect(circuit.allow(1000)).toBe(true);
    circuit.recordFailure(1000);
    // Failed probe: 2x base = 2000ms, measured from the probe's failure time.
    expect(circuit.phase(2999)).toBe('open');
    expect(circuit.phase(3000)).toBe('half-open');
    expect(circuit.allow(3000)).toBe(true);
    circuit.recordFailure(3000);
    expect(circuit.phase(6999)).toBe('open');
    expect(circuit.phase(7000)).toBe('half-open');
  });

  it('caps the cooldown at the configured ceiling', () => {
    const circuit = make();
    let now = 0;
    for (let i = 0; i < 3; i++) circuit.recordFailure(now);
    for (let round = 4; round <= 10; round++) {
      now += 8000;
      if (!circuit.allow(now)) now += 8000;
      circuit.recordFailure(now);
      expect(circuit.phase(now + 8000)).not.toBe('open');
    }
    expect(circuit.allow(now + 8000)).toBe(true);
  });
});
