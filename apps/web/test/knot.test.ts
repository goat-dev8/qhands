import { describe, it, expect } from 'vitest';
import { knotCords, subsetCaseId, scenePhase, inferCustody, isReleased } from '../src/design/knotModel';

describe('knot state mapping', () => {
  it('custody v3 release: four cords, all tied, no grey cord (real signer set 0,1,2,3)', () => {
    const c = knotCords({ keyRoles: { 0: 'worker', 1: 'workerB', 2: 'verifierA', 3: 'verifierB' }, signerIdx: [0, 1, 2, 3] });
    expect(c.map(x => x.role)).toEqual(['worker', 'workerB', 'verifierA', 'verifierB']);
    expect(c.every(x => x.tied && !x.grey)).toBe(true);
    expect(isReleased(c, 'released')).toBe(true);
  });
  it('custody v2: five cords, the hirer cord is grey and never tied, signer set 1,2,3,4', () => {
    const c = knotCords({ keyRoles: { 0: 'agent', 1: 'worker', 2: 'verifierA', 3: 'verifierB', 4: 'workerB' }, signerIdx: [1, 2, 3, 4] });
    expect(c).toHaveLength(5);
    const h = c.find(x => x.role === 'hirer')!; expect(h.grey).toBe(true); expect(h.tied).toBe(false); expect(h.index).toBe(0);
    expect(c.filter(x => !x.grey).every(x => x.tied)).toBe(true);
    expect(isReleased(c, 'released')).toBe(true);
  });
  it('custody v1 inferred from signer set 1,2,3: hirer grey, worker and two verifiers tied', () => {
    expect(inferCustody([1, 2, 3])).toBe(1); expect(inferCustody([0, 1, 2, 3])).toBe(3); expect(inferCustody([1, 2, 3, 4])).toBe(2);
    const c = knotCords({ signerIdx: [1, 2, 3] });
    expect(c.map(x => x.role)).toEqual(['hirer', 'worker', 'verifierA', 'verifierB']);
    expect(c.filter(x => x.tied).map(x => x.role)).toEqual(['worker', 'verifierA', 'verifierB']);
  });
  it('a partial tie does not release', () => {
    const c = knotCords({ custody: 3, tied: ['worker', 'verifierA'] });
    expect(c.filter(x => x.tied).map(x => x.role)).toEqual(['worker', 'verifierA']);
    expect(isReleased(c, 'released')).toBe(false);
  });
  it('subset case ids match the API v3 attack cases, and all four is never dry-run', () => {
    expect(subsetCaseId(['verifierB', 'worker'])).toBe('v3-worker-verifierB');
    expect(subsetCaseId(['verifierA', 'workerB', 'worker'])).toBe('v3-worker-workerB-verifierA');
    expect(subsetCaseId([])).toBeNull(); expect(subsetCaseId(['worker', 'workerB', 'verifierA', 'verifierB'])).toBeNull();
  });
  it('the five hero scenes build up to the release', () => {
    const all = ['worker', 'workerB', 'verifierA', 'verifierB'] as const;
    expect(scenePhase(0, [...all])).toMatchObject({ pin: true, locked: false, tied: [], released: false });
    expect(scenePhase(1, [...all]).locked).toBe(true);
    expect(scenePhase(2, [...all])).toMatchObject({ handUp: true, tied: ['worker', 'workerB'] });
    expect(scenePhase(3, [...all]).photo).toBe('sealed');
    expect(scenePhase(4, [...all])).toMatchObject({ released: true, tied: ['worker', 'workerB', 'verifierA', 'verifierB'] });
  });
});
