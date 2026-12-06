/** Read the decision of the qhands_policy contract for one task, from a Concordium node. Usage: npx tsx scripts/view-task.ts <13232|13225> <policy task id> */
import { viewTask, withPolicyInstance, safeErr } from '@qhands/chain';
const [inst = '13232', id = '7'] = process.argv.slice(2);
try { console.log(JSON.stringify(await withPolicyInstance(`<${inst},0>`, () => viewTask(id)), null, 1)); } catch (e) { console.error(safeErr(e)); process.exit(1); }
