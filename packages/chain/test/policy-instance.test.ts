import { describe, it, expect } from 'vitest';
import { POLICY_INSTANCES, withPolicyInstance, policyAddress, parseInstance, currentPolicyInstance, buildPolicyCall } from '../src/policy.js';

describe('per-task policy instance (G4)', () => {
  it('knows exactly the two deployed instances', () => { expect(POLICY_INSTANCES).toEqual(['<13225,0>', '<13232,0>']); });
  it('points reads and calls at the task instance inside withPolicyInstance only', () => {
    const outside = currentPolicyInstance();
    expect(withPolicyInstance('<13232,0>', () => String(policyAddress().index))).toBe('13232');
    expect(withPolicyInstance('<13225,0>', () => String(policyAddress().index))).toBe('13225');
    expect(currentPolicyInstance()).toBe(outside);
  });
  it('refuses any other contract address', () => {
    expect(() => parseInstance('<12802,0>')).toThrow(/not one of/);
    expect(() => withPolicyInstance('<1,0>', () => 1)).toThrow();
    const p = { sender: '4oxgZoYZcjBmqJ5HBcUeZXE8A53zrNqRropQvbux5485RQWRRo', method: 'view_config', paramHex: '', nonce: '1', expirySec: 2_000_000_000, energy: '1000', sponsor: null, contract: '<9999,0>' };
    expect(() => buildPolicyCall(p)).toThrow(/not one of/);
    expect(() => buildPolicyCall({ ...p, contract: '<13232,0>' })).not.toThrow();
  });
});
