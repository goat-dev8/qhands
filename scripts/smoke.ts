import { ROLE_CRED, IDENTITY, sponsorAccount, getAccountState, safeErr, addressForCredNumber, formatEUDemo } from '@qhands/chain';
try {
  const sp = await sponsorAccount();
  const st = await getAccountState(sp.address);
  console.log('sponsor', sp.address, 'CCD', Number(st.ccdMicro) / 1e6, 'EUDemo', formatEUDemo(st.eudemoMicro));
  const f3 = await addressForCredNumber(IDENTITY, ROLE_CRED.agent);
  const s3 = await getAccountState(f3.address);
  console.log('agent funder (agent role)', f3.address, 'CCD', Number(s3.ccdMicro) / 1e6, 'EUDemo', formatEUDemo(s3.eudemoMicro), 'listed', s3.allowListed);
  const w = await getAccountState((await addressForCredNumber(IDENTITY, ROLE_CRED.demoWorker1)).address);
  console.log('worker102 CCD', Number(w.ccdMicro) / 1e6, 'EUDemo', formatEUDemo(w.eudemoMicro), 'listed', w.allowListed);
  const nobody = await getAccountState('3Nobodyx'.padEnd(50, '1'));
  console.log('nonexistent', nobody.exists);
} catch (e) { console.log('FAILED', safeErr(e)); }
process.exit(0);
